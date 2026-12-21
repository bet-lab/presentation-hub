/** 웹페이지 제작 허브의 목록과 board v1에서 가져오기에 쓰는 칸만 읽는다. */
import * as v from 'valibot';

const string = v.pipe(v.string(), v.check((value) => value.isWellFormed()));
const name = v.pipe(string, v.check((value) => !!value.trim()));
const project = v.pipe(name, v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/));
const section = v.optional(name);
const notes = v.record(name, string);
const media = v.object({
	dir: name, poster: name, clip: v.optional(name), clipCaption: v.optional(string),
	stills: v.optional(v.array(v.object({ file: name, thumb: v.optional(name), caption: v.optional(string) })))
});
const common = {
	slug: v.pipe(name, v.regex(/^[a-z0-9][a-z0-9-]*$/)), name,
	url: v.pipe(name, v.check((input) => {
		const url = URL.parse(input);
		return !!url && /^https?:\/\//i.test(input) && !url.username && !url.password && !/[\s\\]/u.test(input);
	})),
	source: name, media,
	tags: v.object({ projects: v.pipe(v.array(project), v.nonEmpty()), set: name, section }),
	also: v.optional(v.array(v.object({
		project, set: name, section, notes, aside: v.optional(string), media: v.optional(media)
	})))
};
const item = v.variant('kind', [
	v.object({
		...common, kind: v.literal('site'), notes, aside: v.optional(string), code: v.optional(name),
		fonts: v.optional(v.array(name)), palette: v.optional(v.array(v.pipe(string, v.hexColor())))
	}),
	v.object({ ...common, kind: v.literal('effect'), title: name, what: name, use: name }),
	// 자체 페이지는 경로·매체·판정·다른 프로젝트의 배치까지 모두 제외한다.
	v.object({ kind: v.literal('idea') })
]);
const set = v.object({
	id: name, kind: v.picklist(['site', 'effect', 'idea']), name,
	about: v.optional(v.array(v.strictTuple([name, string]))),
	sections: v.optional(v.array(v.object({ id: name, name, note: v.optional(string) })))
});
const source = v.object({ id: name, date: v.pipe(string, v.isoDate()), session: name, what: name });
const catalog = v.object({ items: v.array(item), sets: v.array(set), sources: v.array(source) });

/** 소속 프로젝트에서 보여 주는 하나의 항목이다. 다른 프로젝트의 배치는 그쪽의 사이트가 된다. */
type Entry = Exclude<v.InferOutput<typeof item>, {kind:'idea'}>;
/** 항목의 원래 출처와 현재 프로젝트의 묶음, 판정 키를 함께 유지한다. */
export type ImportedRow = {
	entry: Entry; project: string; markKey: string; source: v.InferOutput<typeof source>;
	set: v.InferOutput<typeof set>; heading: number; original?: string;
};

/** 한 표의 같은 키를 덮어쓰지 않고, 한 번이라도 겹치면 파일 전체를 거절한다. */
function byId<T extends {id:string}>(entries: T[]) {
	const map = new Map(entries.map((entry) => [entry.id, entry]));
	if (map.size !== entries.length) throw new Error('참고 목록에 같은 id가 두 번 있습니다.');
	return map;
}

/** 사이트와 효과는 같은 프로젝트에서 같은 slug를 쓸 수 있다. */
function keyOf(entry: Entry) {
	return (entry.kind === 'site' ? 'ref-' : 'fx-') + entry.slug;
}

/** 원본의 shownIn, itemsOf와 같이 본래 항목을 먼저 놓고, 배치를 이어 붙인 뒤 제목 차례로 묶는다. */
export function importRows(raw: unknown): ImportedRow[] {
	const input = v.safeParse(catalog, raw);
	if (!input.success) {
		const paths = input.issues.slice(0, 5).map((issue) => issue.path?.slice(0, 3).map((part) => part.key).join('.'));
		throw new Error('참고 목록의 입력 형식을 확인하세요. ' + paths.join(', '));
	}
	const { items, sets, sources } = input.output;
	const groups = byId(sets);
	const origins = byId(sources);
	const entries = items.filter((i) => i.kind !== 'idea');
	const seen = new Set<string>();
	const rows: ImportedRow[] = [];
	/** 판정 키는 프로젝트 안에서 유일하다. section이 있으면 그 묶음에 실재해야 한다. */
	function add(entry: Entry, project: string, original?: string) {
		const set = groups.get(entry.tags.set);
		const source = origins.get(entry.source);
		if (!source || !set || set.kind !== entry.kind) throw new Error('참고의 출처와 묶음 종류를 확인하세요.');
		const heading = set.sections?.findIndex((s) => s.id === entry.tags.section) ?? 0;
		if (heading < 0 || (!set.sections && entry.tags.section)) throw new Error('묶음 안의 제목을 확인하세요.');
		const markKey = keyOf(entry);
		const key = project + '/' + markKey;
		if (seen.has(key)) throw new Error('한 프로젝트에 같은 판정 키의 참고가 여럿입니다.');
		seen.add(key);
		rows.push({ entry, project, markKey, source, set, heading, original });
	}
	for (const entry of entries) for (const project of entry.tags.projects) add(entry, project);
	for (const entry of entries) for (const p of entry.also ?? []) {
		add({
			kind: 'site', slug: entry.slug, name: entry.name, url: entry.url, source: entry.source,
			tags: { projects: [p.project], set: p.set, section: p.section },
			notes: p.notes, aside: p.aside, media: p.media ?? entry.media
		}, p.project, entry.tags.projects.map((id) => id + '/' + keyOf(entry)).join(', '));
	}
	// setsOf는 sets 파일 순서다. 같은 제목 안의 순서는 원래 배열의 순서다.
	const order = new Map(sets.map((group, index) => [group, index]));
	return rows.sort((a, b) => (order.get(a.set) ?? 0) - (order.get(b.set) ?? 0) || a.heading - b.heading);
}

/** --item과 --set은 교집합이다. 동명이인은 프로젝트/판정 키로 한정할 수 있다. */
export function selectImports(rows: ImportedRow[], options: {set?:string; item?:string}) {
	const selection = rows.filter(({ project, entry, markKey, set }) => {
		const matches = (key: string | undefined, ...names: string[]) =>
			key === undefined || names.some((name) => key === name || key === project + '/' + name);
		return matches(options.set, set.id) && matches(options.item, entry.slug, markKey, entry.name);
	});
	if (!selection.length) throw new Error('선택한 사이트나 효과가 없습니다.');
	if (options.item !== undefined && selection.length > 1) {
		const exact = selection.find((r) => options.item === r.project + '/' + r.markKey);
		if (exact) return [exact];
		throw new Error('이름이 겹칩니다. --item에 프로젝트/ref-이름 또는 프로젝트/fx-이름을 지정하세요.');
	}
	return selection;
}

const mark = v.object({
	like: v.optional(v.picklist([-1, 0, 1])), reasons: v.optional(v.array(string)), note: v.optional(string)
});
const board = v.object({
	v: v.literal(1), rev: v.pipe(v.number(), v.safeInteger(), v.minValue(0)), items: v.optional(v.record(string, mark), {})
});
const marker = v.object({ moved: v.literal('revs/'), began: v.optional(v.literal('empty')) });
/** 브라우저 로컬 상태나 요청·취향 진술은 옮기지 않는다. */
export type BoardMarks = v.InferOutput<typeof board>['items'];

/** board.json의 이동 표시는 실제 판정이 아니다. */
export function boardValue(raw: unknown) {
	const input = v.safeParse(v.union([marker, board]), raw);
	if (input.success) return input.output;
	throw new Error('원본 판정 파일의 형식과 판을 확인하세요.');
}

/** 같은 방향의 등록된 까닭만 선택하고, 나머지는 기존 메모에 이어 쓴다. */
export function firstMarks(input: BoardMarks[string] | undefined, reasons: {like: string[]; dislike: string[]}) {
	if (!input) return undefined;
	const like = input.like === 1 ? true : input.like === -1 ? false : null;
	const allowed = new Set(like === null ? [] : like ? reasons.like : reasons.dislike);
	const words = [...new Set(input.reasons ?? [])];
	const chosen = words.filter((word) => allowed.has(word));
	const rest = words.filter((word) => !allowed.has(word));
	const note = [input.note, ...rest].filter(Boolean).join('\n');
	if (like === null && !note) return undefined;
	return { like, ...(chosen.length && { reasons: chosen }), ...(note && { note }) };
}

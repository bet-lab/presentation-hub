// 경계. 덱 목록 JSON(/decks.json)의 꼴과, 덱 목록 화면이 받는 값(목록, 빌드 알림, 보기 상태)을 읽는다.
// 목록은 서버의 listDecks 가 짓고, 화면은 브라우저가 받은 것을 여기서 다시 읽는다(받은 값을 믿지 않는다).
import * as v from 'valibot';
import type { DeckQuery, DeckSort, SortColumn } from './list-view.values.ts';

/** 덱에서 찾은 것 하나. deck.values.ts 의 DeckIssueJson 과 같은 꼴이다 */
type ListedIssueJson = { rule: string; path: string; message: string };

/** 쓰지 않는 버전의 경고에는 장 번호를 매기지 않는다. 덱 원문의 구간 순서로 0부터 센다. */
export function missingIndex({ rule, path }: ListedIssueJson): number | null {
	const match = rule === 'unknown-scene' && /^\/segments\/(\d+)\/scene$/.exec(path);
	return match ? Number(match[1]) : null;
}

/** 실제로 쓰는 구간의 누락만 싣는다. 구간 id로 옮긴 장을 식별하고 번호는 현재 덱에서 1부터 센다. */
export const missingSlide = v.object({
	segment: v.pipe(v.string(), v.nonEmpty()), number: v.pipe(v.number(), v.safeInteger(), v.minValue(1)), scene: v.pipe(v.string(), v.nonEmpty())
});

/** PDF로 만들 덱의 누락이 목록과 달랐을 때만 오는 답이다. */
export function readPdfMissing(raw: unknown) {
	const parsed = v.safeParse(v.object({ missing: v.pipe(v.array(missingSlide), v.nonEmpty()) }), raw);
	return parsed.success ? parsed.output.missing : null;
}

/** 굽기 판정. 실험에서도 이전 판 때문에 내보낼 수 없는 장을 알린다. 차이와 촬영 실패 번호는 1부터 센다. */
export type DeckBakeJson = {
	input: string;
	state: 'checking' | 'ready' | 'failed' | 'placeholder' | 'empty';
	html?: 'too-large';
	different: number[];
	unchecked?: number[];
	places?: v.InferOutput<typeof BakePlace>[];
};

/** 발표자 보기가 노트를 저장한 뒤 두 창의 판을 대조하는 값. 노트 원문은 목록에 싣지 않는다. */
type NoteInputsJson = { tag: string; screen: string; comparison: string };

/** 목록에 글로 적는 판정 */
export type ShownBake = DeckBakeJson & { state: Exclude<DeckBakeJson['state'], 'empty'> };

/** 빈 덱은 그림 자리나 구간 수가 이미 말하므로 판정을 적지 않는다 */
export const shownBake = ({ bake }: { bake?: DeckBakeJson }): ShownBake | undefined =>
	bake === undefined || bake.state === 'empty' ? undefined : { ...bake, state: bake.state };

/**
 * 덱 목록. 읽지 못한 덱은 제목이나 캔버스를 지어내지 않고 unreadable 에 싣는다. segmentCount 는 발표할 구간 수다.
 * warnings 와 errors 의 항목은 deck.values.ts 의 DeckIssueJson 이다. tag 는 목록이 읽은 덱 파일의 태그이고 저장 주소의 ETag 와 같다.
 * edited 는 덱을 마지막으로 고친 때(1970년부터의 ms)다. 모르면 없다.
 * scenes 는 그 덱이 쓰는 장면의 id 다. 덱 목록 화면은 쓰지 않고, 장면 화면이 요청을 담을 덱을 고를 때 읽는다
 */
export type DeckListJson = {
	generation?: string | null;
	revision?: string;
	decks: {
		id: string; tag?: string; title: string; canvas: { w: 1280; h: 720 | 800 }; theme: string;
		segmentCount: number; excluded?: number; edited?: number; scenes?: string[]; missing?: v.InferOutput<typeof missingSlide>[];
		warnings: ListedIssueJson[]; bake?: DeckBakeJson; notes?: NoteInputsJson;
	}[];
	unreadable: { id: string; errors: ListedIssueJson[] }[];
};

const IssueShape = v.object({ rule: v.string(), path: v.string(), message: v.string() });
const TagShape = v.pipe(v.string(), v.regex(/^"[0-9a-f]{64}"$/));
const HashShape = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));
const NoteInputsShape = v.object({ tag: TagShape, screen: HashShape, comparison: HashShape });
const StopNumbers = v.pipe(
	v.array(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
	v.check((numbers) => numbers.every((n, i) => n > (numbers[i - 1] ?? 0)))
);
const BakePlace = v.object({
	reason: v.picklist(['different', 'unchecked', 'migration']), segment: v.pipe(v.string(), v.nonEmpty()),
	beat: v.pipe(v.number(), v.safeInteger(), v.minValue(0)), label: v.pipe(v.string(), v.nonEmpty())
});
const BakeShape = v.pipe(v.object({
	input: v.string(),
	state: v.picklist(['checking', 'ready', 'failed', 'placeholder', 'empty']),
	html: v.optional(v.literal('too-large')),
	different: StopNumbers,
	unchecked: v.optional(StopNumbers),
	places: v.optional(v.array(BakePlace))
}), v.check(({ state, different, unchecked }) => {
	if (!unchecked?.length) return true;
	const known = new Set(different);
	return state === 'failed' && unchecked.every((n) => !known.has(n));
}));
const ListShape = v.object({
	generation: v.optional(v.nullable(v.string())),
	revision: v.optional(v.string()),
	decks: v.array(
		v.object({
			id: v.string(),
			// 틀린 태그나 노트 대조 값 하나 때문에 목록을 버리지 않는다
			tag: v.fallback(v.optional(TagShape), undefined),
			notes: v.fallback(v.optional(NoteInputsShape), undefined),
			title: v.string(),
			canvas: v.object({ w: v.literal(1280), h: v.picklist([720, 800]) }),
			theme: v.string(),
			excluded: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
			segmentCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
			// 차례와 「3일 전」에만 쓴다. 날짜로 적을 수 없는 값은 그 덱에서만 버린다
			edited: v.fallback(v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(8.64e15))), undefined),
			scenes: v.optional(v.array(v.string())),
			missing: v.optional(v.array(missingSlide)),
			warnings: v.array(IssueShape),
			bake: v.optional(BakeShape)
		})
	),
	unreadable: v.array(v.object({ id: v.string(), errors: v.array(IssueShape) }))
});

/** 받은 덱 목록을 읽는다. 꼴이 틀리면 null 이다. 모르는 열쇠는 버린다 */
export function readDeckList(raw: unknown): DeckListJson | null {
	const parsed = v.safeParse(ListShape, raw);
	if (!parsed.success) return null;
	// 읽은 값은 목록의 꼴에 맞는다. 둘이 어긋나면 여기서 타입 검사가 실패한다
	const list: DeckListJson = parsed.output;
	for (const deck of list.decks) {
		if (deck.notes && deck.notes.tag !== deck.tag) delete deck.notes;
	}
	return list;
}

/** 재접속 때의 인사도 같은 꼴이다. 이미 알린 파일을 커밋했다는 알림(saved)은 목록이 새로 읽을 것이 없어 null 이다. */
export function readDeckRevision(text: string): string | null {
	try {
		const data: unknown = JSON.parse(text);
		if (typeof data !== 'object' || data === null || 'saved' in data) return null;
		return 'revision' in data && typeof data.revision === 'string' ? data.revision : null;
	} catch {
		return null;
	}
}

const BuiltShape = v.object({ ok: v.literal(true), generation: v.string() });

/** 빌드 알림(SSE 의 build 이벤트 글)에서 새 세대의 id 를 읽는다. 실패한 빌드이거나 꼴이 틀리면 null 이다 */
export function readBuildGeneration(text: string): string | null {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		return null;
	}
	const parsed = v.safeParse(BuiltShape, data);
	return parsed.success ? parsed.output.generation : null;
}

/**
 * 덱 목록 화면이 받는 보기 상태(주소의 ? 뒤). 읽기는 반응형이라 화면이 읽으면 주소가 바뀔 때 다시 그린다.
 * 바꿀 때 shallow 를 켜면 load 를 다시 돌리지 않는다. 배선이 지어 넘긴다
 */
export type DeckView = {
	get(name: string): string | null;
	set(name: string, value: string | null, o?: { shallow?: boolean }): Promise<void>;
};

/** 지우는 덱을 뺀 목록. 서버가 덱 파일을 먼저 지우고 폴더를 지우는 사이에는 그 덱이 읽지 못한 덱으로 실려 온다 */
export function withoutHidden(list: DeckListJson, hidden: (id: string) => boolean): DeckListJson {
	const shown = ({ id }: { id: string }): boolean => !hidden(id);
	return { ...list, decks: list.decks.filter(shown), unreadable: list.unreadable.filter(shown) };
}

/** 거르개에 맞는 덱. 읽은 덱은 제목과 id 로, 읽지 못한 덱은 id 로 거른다 */
export function filterList(list: DeckListJson, query: DeckQuery): DeckListJson {
	if (!query.active) return list;
	return {
		...list,
		decks: list.decks.filter((deck) => query.hits(deck.id, deck.title)),
		unreadable: list.unreadable.filter((deck) => query.hits(deck.id))
	};
}

type ListedDeck = DeckListJson['decks'][number];
// 「2월 보고」가 「10월 보고」 앞에 온다
const words = new Intl.Collator('ko', { numeric: true });
const COMPARE: readonly [SortColumn, (a: ListedDeck, b: ListedDeck) => number][] = [
	['title', (a, b) => words.compare(deckName(a), deckName(b))],
	['id', (a, b) => words.compare(a.id, b.id)],
	['canvas', (a, b) => a.canvas.h - b.canvas.h],
	['edited', (a, b) => (a.edited ?? 0) - (b.edited ?? 0)],
	['segments', (a, b) => a.segmentCount - b.segmentCount],
	['warnings', (a, b) => a.warnings.length - b.warnings.length]
];

/** 차례대로 놓은 목록. 테마는 화면에 적는 이름으로 견준다. 값이 같으면 받은 차례(id 차례)이고, 고친 때를 모르는 덱은 고친 차례의 맨 뒤다. 읽지 못한 덱은 목록이 따로 맨 뒤에 둔다 */
export function sortList(list: DeckListJson, sort: DeckSort, themeName: (id: string) => string): DeckListJson {
	const compare = sort.by('theme') ? (a: ListedDeck, b: ListedDeck) => words.compare(themeName(a.theme), themeName(b.theme))
		: COMPARE.find(([column]) => sort.by(column))?.[1] ?? (() => 0);
	const side = sort.descending ? -1 : 1;
	const unknown = (deck: ListedDeck) => Number(sort.by('edited') && deck.edited === undefined);
	return {
		...list,
		decks: list.decks.toSorted((a, b) => unknown(a) - unknown(b) || side * compare(a, b))
	};
}

/**
 * 덱 목록 화면이 보이는 덱의 이름. 제목에 공백 아닌 글자가 있으면 제목이고, 없으면 덱 id 다.
 * 덱 검사는 비었거나 공백뿐인 제목을 거절하지만, 목록은 따로 받아 읽는 값이다. 빈 제목이 실려 와도
 * 링크의 높이가 0 이 되거나 이름이 없어지지 않게 한다
 */
export function deckName(deck: { id: string; title: string }): string {
	return deck.title.trim() === '' ? deck.id : deck.title;
}

const sizeOf = (list: DeckListJson): number => list.decks.length + list.unreadable.length;

/** 덱 수의 문장. 거르지 않을 때는 「덱 N개」, 거를 때는 「N개 가운데 M개」다. 읽지 못한 덱도 센다 */
export function countText(all: DeckListJson, shown: DeckListJson, query: DeckQuery): string {
	return query.active ? `${sizeOf(all)}개 가운데 ${sizeOf(shown)}개` : `덱 ${sizeOf(all)}개`;
}

/** 덱의 화면 비율. 편집기의 덱 설정과 같은 말로 적는다 */
export function canvasText(canvas: { w: 1280; h: 720 | 800 }): string {
	return canvas.h === 720 ? '16:9' : '16:10';
}

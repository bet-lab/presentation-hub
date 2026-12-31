import * as v from 'valibot';
import {
	AbsorbedOrigin, AdoptedTheme, CandidateTheme, Change, Direct, Drop, HandmadeOrigin, RetiredTheme, Take, Via,
	type Decision, type Theme
} from './theme.model.ts';
import { DeckId, ItemId, RuleText, SetId, ThemeId, issue, type ThemeIssue, type ThemeReasons } from './theme.values.ts';
import { usage } from './usage.decide.ts';

const text = v.pipe(v.string(), v.check((s) => s.isWellFormed()));
const nonBlank = v.pipe(text, v.check((s) => s.trim().length > 0, '비어 있지 않은 글을 적는다'));
const id = v.pipe(text, v.check((s) => ThemeId.parse(s) !== null, '테마 id를 확인한다'));
const state = v.picklist(['candidate', 'adopted', 'retired'], '후보·채택·은퇴 중 하나를 적는다');
const source = v.strictObject({
	item: v.pipe(text, v.check((s) => ItemId.parse(s) !== null, '항목 id를 확인한다')),
	piece: v.exactOptional(v.pipe(text, v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '조각 id를 확인한다'))),
	took: nonBlank
});
const decision = v.pipe(
	v.strictObject({ from: nonBlank, how: v.picklist(['take', 'change', 'drop']), ours: text, why: nonBlank }),
	v.forward(v.check(({ how, ours }) => how === 'drop' ? ours === '' : ours.trim().length > 0,
		'버릴 때만 우리 쪽 값을 빈 글로 적는다'), ['ours'])
);
const origin = { sources: v.array(source), reinterpret: v.array(decision) };
const hubTokens = v.strictObject({ v: v.exactOptional(v.literal(1)), ...origin });
const marks = v.pipe(v.unknown(), v.check((value) => !Array.isArray(value)), v.strictObject({
	like: v.exactOptional(v.nullable(v.boolean())),
	reasons: v.exactOptional(v.pipe(v.array(nonBlank), v.check((words) => new Set(words).size === words.length, '같은 까닭을 두 번 고를 수 없다'))),
	note: v.exactOptional(text)
}));
const languages = v.pipe(
	v.array(v.picklist(['ko', 'en'], '테마 언어는 ko 또는 en이다')),
	v.minLength(1, '언어를 하나 이상 적는다'),
	v.check((values) => new Set(values).size === values.length, '같은 언어를 두 번 적지 않는다')
);
const metadata = v.strictObject({
	v: v.literal(1, '테마 파일의 판은 1이다'),
	id, name: nonBlank, status: state,
	set: v.exactOptional(v.pipe(text, v.check((s) => SetId.parse(s) !== null, '묶음 id를 확인한다'))),
	derivedFrom: v.exactOptional(id),
	languages: v.exactOptional(languages),
	...origin,
	marks: v.exactOptional(marks)
});
const patch = v.pipe(v.strictObject({
	status: v.exactOptional(state), languages: v.exactOptional(languages), marks: v.exactOptional(v.pipe(marks, v.minEntries(1)))
}), v.minEntries(1));

export type ThemeMeta = v.InferOutput<typeof metadata>;
export type ThemePatch = v.InferOutput<typeof patch>;
type Marks = NonNullable<ThemeMeta['marks']>;
type Result<T> = { ok: true; value: T } | { ok: false; issues: ThemeIssue[] };

/** 13.1절의 파일과 허브 토큰에 같은 출처·재해석 규칙을 쓴다. */
function parse<S extends v.GenericSchema>(file: string, schema: S, raw: unknown, unknownKey = '허용하지 않는 칸이다'): Result<v.InferOutput<S>> {
	const result = v.safeParse(schema, raw, { abortPipeEarly: true, message: '이 칸의 형식을 확인한다' });
	if (result.success) return { ok: true, value: result.output };
	const issues = result.issues.map((error) => {
		const path = error.path?.map(({ key }) => '/' + String(key).replaceAll('~', '~0').replaceAll('/', '~1')).join('') ?? '';
		const unknown = error.type === 'strict_object' && error.expected === 'never';
		return issue(file, path, 'theme-format', unknown ? unknownKey : error.message);
	});
	return { ok: false, issues };
}

export function themePath(id: string): string | null {
	return ThemeId.parse(id)?.path() ?? null;
}

export function readHubTokens(file: string, raw: unknown) {
	return parse(file, hubTokens, raw);
}

const target = v.object({ item: source.entries.item, piece: source.entries.piece });

/** 미완성 메타에서도 읽을 수 있는 출처는 원래 번호로 대조한다. 이 결과로 테마를 열거나 저장하지 않는다. */
export function readableSources(raw: unknown) {
	const list = v.safeParse(v.object({ sources: v.array(v.unknown()) }), raw);
	if (!list.success) return [];
	return list.output.sources.map((entry) => {
		const parsed = v.safeParse(target, entry);
		return parsed.success ? parsed.output : null;
	});
}

/** 기본 테마와 메타가 없던 내용 테마는 읽을 때 파일을 만들지 않는다. */
export function legacyTheme(id: string): ThemeMeta {
	return { v: 1, id, name: id, status: 'adopted', sources: [], reinterpret: [] };
}

/** 기본 테마는 허브에 들어 있어 메타 파일이 없다. 싣는 Pretendard 세 굵기에 한글과 라틴 글자, 숫자가 모두 들어 있다. */
export function builtInTheme(): ThemeMeta {
	return { ...legacyTheme('default'), languages: ['ko', 'en'] };
}

const languageFields = v.object({
	id: v.string(), name: nonBlank, status: v.exactOptional(state), languages: v.fallback(v.optional(languages), undefined)
});

/** 언어를 견줄 때 쓰는 칸만 읽는다. 다른 칸이 틀려도 읽고, 이름이나 주소가 맞지 않으면 null이다. */
export function readThemeLanguages(path: string, text: string) {
	try {
		const read = v.safeParse(languageFields, JSON.parse(text));
		return read.success && themePath(read.output.id) === path ? read.output : null;
	} catch {
		return null;
	}
}

function choices(reasons: ThemeReasons, like: Marks['like']) {
	return like === true ? reasons.like : like === false ? reasons.dislike : [];
}

/** 방향을 바꿀 때 따라온 이전 까닭은 받을 수 있지만, 목록에 없는 낱말은 거절한다. */
function checkReasons(file: string, reasons: ThemeReasons, value?: Marks, previous?: Marks): ThemeIssue[] {
	const allowed = new Set([...choices(reasons, value?.like), ...choices(reasons, previous?.like)]);
	return value?.reasons?.flatMap((word, i) => allowed.has(word) ? [] : [
		issue(file, '/marks/reasons/' + i, 'unknown-reason', '해당 판정의 까닭 목록에서 고른다')
	]) ?? [];
}

export function readMeta(file: string, raw: unknown, reasons: ThemeReasons): Result<ThemeMeta> {
	const result = parse(file, metadata, raw, '지원하지 않는 항목입니다. 허브를 업데이트한 뒤 다시 여세요.');
	if (!result.ok) return result;
	const meta = result.value;
	const issues = checkReasons(file, reasons, meta.marks);
	if (themePath(meta.id) !== file) issues.push(issue(file, '/id', 'theme-id', '테마 폴더 이름과 id가 다르다'));
	if (meta.set && !meta.sources.length) issues.push(issue(file, '/sources', 'missing-sources', '묶음에서 받은 출처를 적는다'));
	if (meta.set && !meta.reinterpret.length) issues.push(issue(file, '/reinterpret', 'missing-reinterpret', '묶음을 재해석한 근거를 적는다'));
	return issues.length ? { ok: false, issues } : result;
}

/** 지정한 판정 칸만 바꾼다. 첫 판정과 달리 판정을 뒤집거나 지울 때는 까닭을 비운다. */
export function editMeta(file: string, meta: ThemeMeta, raw: unknown, reasons: ThemeReasons): Result<ThemePatch> {
	const result = parse(file, patch, raw);
	if (!result.ok || !result.value.marks) return result;
	const updated = { ...meta.marks, ...result.value.marks };
	const issues = checkReasons(file, reasons, updated, meta.marks);
	if (issues.length) return { ok: false, issues };
	const before = meta.marks?.like;
	if (typeof before === 'boolean' && before !== updated.like) updated.reasons = [];
	return { ok: true, value: { ...result.value, marks: updated } };
}

function decisionOf(row: ThemeMeta['reinterpret'][number]): Decision {
	const from = RuleText.parse(row.from);
	const why = RuleText.parse(row.why);
	if (!from || !why) throw new Error('검사한 재해석 근거가 필요하다');
	if (row.how === 'drop') return new Drop(from, why);
	const ours = RuleText.parse(row.ours);
	if (!ours) throw new Error('받거나 바꾼 값을 확인한다');
	if (row.how === 'take') return new Take(from, ours, why);
	if (row.how === 'change') return new Change(from, ours, why);
	const unreachable: never = row.how;
	return unreachable;
}

/** 목록에서 검사한 테마를 역참조에 필요한 값으로 좁힌다. */
function model(meta: ThemeMeta): Theme {
	const id = ThemeId.parse(meta.id);
	const sources = meta.sources.map(({ item }) => {
		const parsed = ItemId.parse(item);
		if (!parsed) throw new Error('검사한 출처가 필요하다');
		return parsed;
	});
	const set = meta.set === undefined ? null : SetId.parse(meta.set);
	if (!id || (meta.set !== undefined && (!set || !sources.length || !meta.reinterpret.length))) {
		throw new Error('검사한 테마가 필요하다');
	}
	const table = meta.reinterpret.map(decisionOf);
	const origin = set
		? new AbsorbedOrigin(set, [sources[0], ...sources.slice(1)], [table[0], ...table.slice(1)])
		: new HandmadeOrigin(sources, table);
	switch (meta.status) {
		case 'candidate': return new CandidateTheme(id, origin);
		case 'adopted': return new AdoptedTheme(id, origin);
		case 'retired': return new RetiredTheme(id, origin);
		default: {
			const unreachable: never = meta.status;
			return unreachable;
		}
	}
}

/** 목록에 없는 항목은 추측하지 않는다. 직접 쓴 경로와 거친 항목을 한 테마 안에서 구별한다. */
export function themeUsage(
	themes: readonly ThemeMeta[], items: readonly { id: string; from?: string }[], decks: readonly { id: string; theme: string }[]
) {
	const references = items.flatMap((item) => {
		const id = ItemId.parse(item.id);
		const from = item.from && ItemId.parse(item.from);
		return id ? [{ id, ...(from && { from }) }] : [];
	});
	const links = decks.flatMap((deck) => {
		const id = DeckId.parse(deck.id);
		const theme = ThemeId.parse(deck.theme);
		return id && theme ? [{ id, theme }] : [];
	});
	return usage(themes.map(model), references, links).map((entry) => ({
		item: entry.item.text,
		themes: entry.themes.map(({ id, paths }) => ({
			id: id.text, direct: paths.some((path) => path instanceof Direct),
			via: paths.flatMap((path) => path instanceof Via ? [path.item.text] : [])
		})),
		decks: entry.decks.map((deck) => deck.text)
	}));
}

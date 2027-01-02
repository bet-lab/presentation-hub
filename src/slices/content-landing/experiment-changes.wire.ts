/** 실험을 합치면 라이브에서 달라지는 것을 덱과 구간으로 가른다. Git과 파일은 서버가 읽고, 여기서는 읽은 덱만 견준다. */
import * as v from 'valibot';
import { canonical, same } from './json.values.ts';

type Json = string | number | boolean | null | readonly Json[] | { [key: string]: Json };
/** 편집 슬라이스의 덱을 그대로 받는다. 견주는 데 이름으로 읽는 칸만 적는다. */
type Take = { id: string; name: string; use?: true };
type Segment = {
	id: string; scene: string; pageFrame?: boolean; skip?: boolean; props: { [key: string]: Json }; beats: readonly { at: number; dur?: number }[]; part?: string; takes?: readonly Take[];
};
/** 구간이 커밋에 묶어 쓴 장면(`<장면>@<커밋>`)도 원래 장면의 이름으로 센다. */
export const sourceScene = (scene: string): string => scene.split('@', 1)[0] ?? scene;
type Canvas = { w: number; h: number };
type Deck = { pageFrame?: boolean; firstPage?: number; footer?: { text?: string; date?: string }; title: string; canvas: Canvas; theme: string; segments: readonly Segment[] };

/** takes는 「버전」이다. 까닭이 takes 하나뿐이면 쓰지 않는 버전만 달라졌고 보이는 모습은 그대로다. */
export type ChangeCause =
	| 'props' | 'scene' | 'code' | 'theme' | 'adjust' | 'canvas' | 'beats' | 'enter' | 'source' | 'pageFrame' | 'notes' | 'takes' | 'skip' | 'section' | 'links' | 'marks';
/** number는 그 덱에서의 구간 번호이고, first는 덱 전체에서 센 첫 정지 자리, count는 도착까지 센 정지 자리의 수다. */
export type ChangeSide = { number: number; first: number; count: number; segment: Segment; picture?: string };
export type SegmentChange = {
	id: string;
	kind: 'changed' | 'added' | 'removed' | 'moved';
	moved: boolean;
	causes: ChangeCause[];
	/** 합치면 화면에 보인 것과 다른 결과가 나올 수 있다. 어느 쪽을 쓸지 정하기 전에는 합칠 수 없다. */
	both: boolean;
	/** 실험의 그림에 라이브에서 고친 내용이 없다. 합치면 그 내용이 남아 그림이 next와 달라진다. */
	behind: boolean;
	now: ChangeSide | null;
	next: ChangeSide | null;
};
export type DeckChange = {
	id: string;
	title: string;
	kind: 'changed' | 'added' | 'removed';
	/** 지우지 않은 덱의 next가 null이면 실험의 덱 파일을 읽을 수 없다는 뜻이다. */
	canvas: { now: Canvas | null; next: Canvas | null };
	settings: string[];
	theme: boolean;
	/** 같은 덱 설정을 라이브에서도 다르게 고쳤다. */
	both: boolean;
	segments: SegmentChange[];
};
/** waiting은 사람이 고치지 않아도 빌드가 끝나면 풀리는 까닭이다. */
export type ChangeBlock = { code: 'dirty' | 'catchup' | 'build' | 'both' | 'conflict' | 'finals' | 'readonly'; message: string; waiting?: true };
export type ChangesJson = {
	live: string;
	head: string;
	base: string;
	tag: string;
	owner: 'hub' | 'files';
	/** 멈춘 그림을 그릴 라이브와 실험의 세대다. 커밋이 그대로여도 장면이 새로 빌드되면 달라지고, 열지 못한 쪽은 비어 있다. */
	built: { now: string; next: string };
	blocks: ChangeBlock[];
	decks: DeckChange[];
	outside: string[];
	/** 덱에 연결된 파일까지 합한 전체 경로와, 그중 실험을 만들 때 보충한 설정만 남은 경로다. */
	files: string[];
	setup: string[];
};

/** 무엇을 하면 풀리는지는 실험을 누가 맡았는지에 따라 다르다. 명령이나 실험 관리의 단추 이름을 그대로 적는다. */
export const blockMessages = {
	live: '라이브에 허브 밖에서 고친 파일이 있습니다. 라이브의 덱 목록에서 그 변경을 받아들이거나 버리세요.',
	media: '그림·영상을 넣던 작업이 끝나지 않았습니다. 실험 폴더에서 같은 hub media add를 다시 실행하세요.',
	unknown: '실험의 저장 상태를 확인하지 못했습니다. 실험 폴더에서 hub status로 확인하세요.',
	readonly: '이 허브에서는 합칠 수 없는 실험입니다. 쓰기가 켜진 허브에서 hub land로 합치세요.',
	dirty: {
		files: '아직 저장하지 않은 파일 변경이 있습니다. 자동 저장을 기다리거나 실험 폴더에서 hub save를 실행하세요.',
		hub: '실험 폴더에 허브 밖에서 고친 파일이 있습니다. 그 파일을 되돌린 뒤 다시 확인하세요.'
	},
	catchup: {
		files: '라이브 변경을 가져오는 중입니다. hub resolve로 충돌을 확정하고 hub save를 실행하거나, hub catchup --abort로 중단하세요.',
		hub: '라이브 변경을 가져오는 중입니다. 실험 관리에서 충돌을 풀고 「해결 내용 저장」을 누르거나 「가져오기 중단」을 누르세요.'
	},
	build: {
		files: '실험의 마지막 빌드가 실패했습니다. hub status로 오류를 확인하고 고친 뒤 hub save를 실행하세요.',
		hub: '실험의 마지막 빌드가 실패했습니다. 실험 관리에서 「파일로 편집하기」를 눌러 컴포넌트나 테마를 고치게 하세요.'
	},
	unopened: '실험의 컴포넌트를 아직 읽지 못해 어느 슬라이드가 바뀌는지 확인하지 못했습니다. 잠시 뒤 다시 확인하세요.',
	both: {
		files: '실험 폴더에서 hub catchup으로 라이브를 받아 어느 쪽을 쓸지 정하세요.',
		hub: '실험 관리에서 「라이브 변경 가져오기」를 눌러 어느 쪽을 쓸지 정하세요.'
	}
};

/**
 * 조상·라이브·실험과 합친 결과의 같은 덱이다. 파일이 없거나 읽을 수 없으면 null이고, 있는지는 files로 따로 받는다.
 * 합친 결과를 모르면 merged가 undefined다.
 */
export type DeckSides = {
	id: string;
	files: { base: boolean; now: boolean; next: boolean };
	base: Deck | null;
	now: Deck | null;
	next: Deck | null;
	merged?: Deck | null | undefined;
};
/** now는 합치면 라이브와 파일이 달라지는 장면이나 테마이고, next는 실험과 달라지는 것이다. 둘 다에 있으면 두 수정이 섞인다. */
type Reach = { now: ReadonlySet<string>; next: ReadonlySet<string> };
export type Touched = { scenes: Reach; themes: Reach };
type Difference = (before: Deck | null, after: Deck) => { moved: string[]; settings: string[] };

const FIELDS: [ChangeCause, string[]][] = [
	['props', ['props']], ['scene', ['scene', 'sceneVersion', 'seed']], ['adjust', ['adjust']], ['canvas', ['canvas']],
	['beats', ['range', 'beats']], ['enter', ['enter', 'part']], ['source', ['source']], ['pageFrame', ['pageFrame']],
	['notes', ['notes', 'beatNotes']], ['takes', ['take', 'takes']], ['skip', ['skip']], ['section', ['section']], ['links', ['links']], ['marks', ['marks']]
];
/** 멈춤점에 적은 노트는 화면을 바꾸지 않으므로 멈춤점의 변경과 가른다. placed면 어느 멈춤점의 노트인지도 견준다. */
function field(segment: Segment, key: string, placed = false): unknown {
	if (key === 'beats') return segment.beats.map((beat) => ({ ...beat, notes: undefined }));
	if (key !== 'beatNotes') return Reflect.get(segment, key);
	const notes = segment.beats.map((beat): unknown => Reflect.get(beat, 'notes') ?? null);
	return placed ? notes : notes.filter((note) => note !== null);
}
function causesOf(a: Segment, b: Segment) {
	// 멈춤점이 달라졌으면 따라 움직인 노트까지 고친 것으로 세지 않는다.
	const placed = same(field(a, 'beats'), field(b, 'beats'));
	return FIELDS.filter(([, keys]) => keys.some((key) => !same(field(a, key, placed), field(b, key, placed)))).map(([cause]) => cause);
}

function sidesOf(deck: Deck | null): ChangeSide[] {
	let first = 0;
	return (deck?.segments ?? []).map((segment, at) => {
		const count = 1 + segment.beats.length;
		first += count;
		return { number: at + 1, first: first - count, count, segment };
	});
}

const labelOf = ({ id, name, use }: Take): Take => use ? { id, name, use } : { id, name };
/** 버전은 이름만 싣는다. 쓰지 않는 버전의 글과 노트는 견주는 데만 쓴다. */
const named = (side: ChangeSide | null): ChangeSide | null =>
	side?.segment.takes ? { ...side, segment: { ...side.segment, takes: side.segment.takes.map(labelOf) } } : side;

const read = (deck: Deck | null | undefined, key: string): unknown => deck ? Reflect.get(deck, key) : undefined;
/** 실험이 조상에서 바꿨으면 실험의 것이, 아니면 라이브의 것이 남아야 한다. */
const expected = <T>(from: T, now: T, next: T) => same(from, next) ? now : next;
/** 구간의 그림에 닿는 덱 설정이다. */
const DRAWN = ['canvas', 'theme', 'type', 'pageFrame'];

/**
 * 줄 단위로 합친 덱이 기대와 다르게 나온 구간이다. 실험이 바꾼 구간은 실험의 것이, 나머지는 라이브의 것이 한 번만 있어야 한다.
 * 한쪽이 옮긴 구간을 다른 쪽이 지우거나 옮기면 줄이 겹치지 않아 구간이 되살아나거나 두 번 들어갈 수 있다.
 * 실험에 같은 id가 여럿이면 조상과 다른 것이 실험이 바꾼 것이다.
 * 실험이 고친 것이 라이브에 이미 들어 있어 라이브의 구간이 그대로 남으면 어긋난 것이 아니다.
 */
export function mismatched({ base, now, next }: Pick<DeckSides, 'base' | 'now' | 'next'>, merged: Deck | null): Set<string> {
	const all = [base, now, next, merged].flatMap((deck) => deck?.segments.map(({ id }) => id) ?? []);
	const pick = (deck: Deck | null, id: string) => deck?.segments.filter((segment) => segment.id === id) ?? [];
	return new Set(all.filter((id) => {
		const [[from], [live], trials, [found, ...more]] = [base, now, next, merged].map((deck) => pick(deck, id));
		const wanted = (trials.length ? trials : [undefined]).filter((trial) => !same(from, trial));
		if (!wanted.length || (trials.length && live)) wanted.push(live);
		return more.length > 0 || !wanted.some((segment) => same(segment, found));
	}));
}

/**
 * 합친 결과를 알면 라이브와 합친 결과를 견줘, 승인하면 달라지는 것만 고른다. 모르면 조상에서 실험으로 바뀐 것을 고른다.
 * stray는 합친 덱에서 어긋난 구간(mismatched)이다. 늘 싣고, 합친 결과를 알아도 조상과 견준 꼴로 적는다.
 * 달라지는 것이 없는 덱은 null이다.
 */
export function deckChange(
	{ id, files, base, now, next, merged }: DeckSides, touched: Touched, difference: Difference, stray: ReadonlySet<string> = new Set()
): DeckChange | null {
	const known = merged !== undefined;
	const after = known ? merged : next;
	const kind = !files.next ? 'removed' : (merged ? files.now : files.base || (now && same(now, next))) ? 'changed' : 'added';
	const deck = {
		id, kind, title: (after ?? next ?? now ?? base)?.title ?? id,
		canvas: { now: now && now.canvas, next: next && next.canvas }
	} as const;
	if (files.next && !next) return { ...deck, settings: [], theme: false, both: false, segments: [] };

	const before = known ? now : base;
	const own = before && after ? difference(before, after) : { moved: [], settings: [] };
	const apart = known ? own : now && next ? difference(now, next) : null;
	const settings = own.settings.filter((key) => !apart || apart.settings.includes(key));
	const strayed = stray.size && base && next ? difference(base, next).moved : [];
	const [recolored, lacking] = [touched.themes.now, touched.themes.next].map((themes) => !!next && !!after && themes.has(after.theme));
	const settled = (key: string) => known || !now ? read(after, key) : expected(read(base, key), read(now, key), read(next, key));
	const trialDeck = next;
	const frameChanged = (side: ChangeSide, kept: Segment) => {
		if (!trialDeck || !trialDeck.pageFrame || kept.pageFrame === false) return false;
		// 바닥글도 첫 쪽 번호도 없는 덱은 라이브에서 장 수가 달라져 번호만 밀린 것을 뒤처졌다고 하지 않는다
		if (merged && ![trialDeck, merged].some((deck) => deck.footer || deck.firstPage)) return false;
		if (merged) return !same(frameOf(trialDeck, side.number - 1), frameOf(merged, merged.segments.indexOf(kept)));
		return !same(trialDeck.footer, settled('footer')) ||
			(!kept.skip && (trialDeck.firstPage ?? 1) !== (settled('firstPage') ?? 1));
	};
	const redrawn = lacking || DRAWN.some((key) => !same(read(next, key), settled(key)));

	const [old, live, trial, result] = [base, now, next, merged ?? null].map(sidesOf);
	const segments = [...new Set([...trial, ...old, ...live].map(({ segment }) => segment.id).concat(...stray))].flatMap((key): SegmentChange[] => {
		const pick = (sides: readonly ChangeSide[]) => sides.filter(({ segment }) => segment.id === key);
		const crossed = stray.has(key);
		const sure = known && !crossed;
		const [origin, made] = [old, result].map((sides) => pick(sides)[0]?.segment);
		const now = pick(live)[0] ?? null;
		const trials = pick(trial);
		const next = (sure && trials.find(({ segment }) => same(segment, made))) ||
			(trials.find(({ segment }) => !same(segment, origin)) ?? trials[0] ?? null);
		const from = sure ? now?.segment : origin;
		const to = sure ? made : next?.segment;
		if (!next || !to) {
			// 라이브에만 있는 구간은 합쳐도 남는다.
			const removed = !to && from && now;
			if (!removed && !crossed) return [];
			const both = crossed || !same(from, now?.segment);
			return [{ id: key, kind: removed ? 'removed' : 'changed', moved: false, causes: [], both, behind: false, now, next }];
		}
		const edited = !(now && same(now.segment, to)) && !same(from, to);
		// 실험이 손대지 않은 구간을 라이브에서 지웠으면 합친 뒤에도 없다.
		if (!edited && !now && !crossed) return [];
		const texts = edited && from ? causesOf(from, to) : [];
		const left = now ? texts.filter((cause) => causesOf(now.segment, to).includes(cause)) : texts;
		// 커밋에 묶은 장면은 지금 코드를 고쳐도 그림이 그대로다. 묶은 이름은 바뀐 장면의 목록에 없다
		const [recoded, stale] = [touched.scenes.now, touched.scenes.next].map((scenes) => scenes.has(to.scene));
		const added = edited && !from;
		const causes: ChangeCause[] = added ? [] : [
			...(left.length ? left : texts), ...(recoded ? ['code' as const] : []), ...(recolored ? ['theme' as const] : [])
		];
		const moved = crossed ? strayed.includes(key) : own.moved.includes(key) && apart?.moved.length !== 0;
		if (!edited && !causes.length && !moved && !crossed) return [];
		// 두 수정이 섞인 장면이나 테마는 어느 쪽 화면에도 없던 그림이다.
		const both = crossed || (recoded && stale) || (recolored && lacking) || (edited && !same(from, now?.segment));
		const kept = sure || edited || !now ? to : now.segment;
		return [{
			id: key, kind: added ? 'added' : causes.length || !moved ? 'changed' : 'moved', moved, causes, both,
			behind: !both && (redrawn || stale || !same(next.segment, kept) || frameChanged(next, kept)), now, next
		}];
	});
	// 지운 구간은 라이브에서 있던 자리 바로 앞에 둔다.
	const place = ({ now, next }: SegmentChange) => next?.number ?? (now ? now.number - 0.5 : 0);
	// 덱 전체 글자처럼 여러 줄인 설정은 고친 줄이 떨어져 있으면 충돌 없이 섞인다.
	const both = !!now && !!next && (merged
		? Object.keys({ ...base, ...now, ...next, ...merged }).some((key) => key !== 'segments' && !same(read(merged, key), read(now, key)) &&
			!same(read(merged, key), expected(read(base, key), read(now, key), read(next, key))))
		: !!base && settings.some((key) => !same(read(base, key), read(now, key))));
	const whole = kind === 'added' || (kind === 'removed' && !merged);
	if (!whole && !segments.length && !settings.length && !recolored && !both) return null;
	const shown = segments.sort((a, b) => place(a) - place(b)).map((row) => ({ ...row, now: named(row.now), next: named(row.next) }));
	return { ...deck, settings, theme: recolored, both, segments: shown };
}

/** 표시의 꼴만 읽고, 덱에 있는 대상인지는 각 판을 연 뒤 요청 판독기가 확인한다. */
const positive = v.pipe(v.number(), v.finite(), v.gtValue(0));
const origin = v.pipe(v.number(), v.finite(), v.minValue(0));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const line = { file: v.pipe(v.string(), v.nonEmpty()), line: count };
const object = v.strictObject({
	name: v.pipe(v.string(), v.nonEmpty()), id: v.exactOptional(v.string()), data: v.exactOptional(v.record(v.string(), v.string())),
	from: v.exactOptional(v.pipe(v.string(), v.startsWith('/'))),
	code: v.exactOptional(v.strictObject({ ...line, nth: v.exactOptional(count), of: v.exactOptional(count), by: v.exactOptional(v.array(v.strictObject(line))) }))
});
const marks = v.pipe(v.array(v.strictObject({
	n: v.pipe(count, v.maxValue(20)), region: v.strictObject({ x: origin, y: origin, w: positive, h: positive }), object: v.exactOptional(object)
})), v.minLength(1), v.maxLength(20), v.check((rows) => rows.every(({ n }, i) => !i || n > rows[i - 1].n)));
const progress = v.pipe(positive, v.maxValue(1));
const revision = v.pipe(v.string(), v.regex(/^[a-f0-9]{40}$/));
const generation = v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/));
const reference = v.strictObject({
	segment: v.string(), beat: v.exactOptional(progress), revision, generation, canvas: v.strictObject({ w: positive, h: positive }), marks
});
const note = v.pipe(v.strictObject({
	deck: v.pipe(v.string(), v.maxLength(128), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)),
	segment: v.pipe(v.string(), v.minLength(1)),
	/** 멈춤점의 진행도이고 도착이면 null이다. */
	beat: v.nullable(progress),
	marks: v.exactOptional(marks), revision: v.exactOptional(revision), generation: v.exactOptional(generation), reference: v.exactOptional(reference),
	text: v.pipe(v.string(), v.check((text) => text.isWellFormed() && text.trim() !== ''))
}), v.check(({ marks, reference, revision, generation, text, segment }) => {
	if (!marks) return !reference && !revision && !generation;
	if (!revision || !generation || (reference && reference.segment !== segment)) return false;
	const numbers = [...marks, ...reference?.marks ?? []].map(({ n }) => n);
	return new Set(numbers).size === numbers.length && numbers.every((n) => text.includes(String.fromCodePoint(0x245f + n)));
}));
const returned = v.strictObject({ notes: v.pipe(v.array(note), v.minLength(1), v.maxLength(50)) });
export type ReturnNote = v.InferOutput<typeof note>;

/** 화면이 고른 구간, 표시와 글만 받는다. 파일 이름과 요청 id는 서버가 정한다. */
export function returnedNotes(raw: unknown): ReturnNote[] | null {
	const result = v.safeParse(returned, raw);
	return result.success ? result.output.notes : null;
}

// 들어오는 전환은 움직일 때만 보인다. 같은 part의 앞 구간이 정하는 기준 시각은 따로 견준다.
const visible = FIELDS.flatMap(([cause, keys]) => cause === 'notes' || cause === 'takes' || cause === 'enter' ? [] : keys);

/** timeline처럼 앞 멈춤점의 이동 시간만 더한다. 길이를 생략하면 그 세대의 장면이 정하므로 장면마다 쓴 횟수를 센다. */
export function elapsedBefore(deck: Deck, index: number) {
	const part = deck.segments[index]?.part;
	if (part === undefined) return;
	let duration = 0;
	const defaults = new Map<string, number>();
	for (let i = 0; i < index; i++) {
		const earlier = deck.segments[i];
		if (earlier.part !== part) continue;
		for (const { dur } of earlier.beats) {
			if (dur !== undefined) duration += dur;
			else defaults.set(earlier.scene, (defaults.get(earlier.scene) ?? 0) + 1);
		}
	}
	if (duration || defaults.size) return { duration, defaults: Object.fromEntries(defaults) };
}

/** 새 설정이 없으면 저장된 요청과 같은 바이트를 낸다. 제외한 장은 미리보기에 번호를 그리지 않는다. */
function frameOf(deck: Deck, index: number) {
	const row = deck.segments[index];
	if (!deck.pageFrame || !row || row.pageFrame === false) return {};
	if (!deck.firstPage && !deck.footer) return { page: index + 1 };
	const page = (deck.firstPage ?? 1) + deck.segments.slice(0, index).filter(item => !item.skip).length;
	return { page: row.skip ? undefined : page, footer: deck.footer };
}

/** 그림의 비교와 화면용 식별자에 같은 원문을 쓴다. */
export function reviewPicture(deck: Deck, index: number): string | null {
	const segment = deck.segments[index];
	if (!segment) return null;
	return canonical({
		id: segment.id, ...frameOf(deck, index), elapsed: elapsedBefore(deck, index),
		settings: Object.fromEntries(DRAWN.map((key) => [key, read(deck, key)])),
		content: Object.fromEntries(visible.map((key) => [key, field(segment, key)]))
	});
}

/** 다른 저장이 끼어도 양쪽에서 같은 구간을 찾아 그림이 같을 때만 받는다. */
export function sameReviewPicture(segment: string, first: Deck, next: Deck): boolean {
	const picture = (deck: Deck) => reviewPicture(deck, deck.segments.findIndex(({ id }) => id === segment));
	const before = picture(first);
	return before !== null && before === picture(next);
}

/** lost는 글만 남긴 구간이 실험에 없어 이웃을 가리킨다는 뜻이다. 표시는 이웃으로 옮길 수 없다. */
export type ReturnTarget = {
	target: { segment: string; beat?: number; marks?: v.InferOutput<typeof marks>; reference?: Omit<v.InferOutput<typeof reference>, 'generation'> };
	lost: Segment | null; arrival: boolean;
};

/** 표시한 구간이나 멈춤점이 없으면 null이다. 글만 남길 때에는 이전처럼 앞뒤 구간이나 도착을 가리킬 수 있다. */
export function returnTarget({ segment, beat, marks, reference }: ReturnNote, next: Deck, before: readonly (Deck | null)[]): ReturnTarget | null {
	const kept = next.segments.find(({ id }) => id === segment);
	if (kept) {
		const arrival = beat !== null && !kept.beats.some(({ at }) => at === beat);
		if (marks && arrival) return null;
		const target: ReturnTarget['target'] = { segment, ...(beat !== null && !arrival && { beat }), ...(marks && { marks }) };
		if (reference) {
			const { revision, canvas, beat, marks } = reference;
			target.reference = { segment, revision, canvas, ...(beat !== undefined && { beat }), marks };
		}
		return { target, lost: null, arrival };
	}
	if (marks) return null;
	const known = before.find((deck) => deck?.segments.some(({ id }) => id === segment));
	if (!known) return null;
	const at = known.segments.findIndex(({ id }) => id === segment);
	const left = new Set(next.segments.map(({ id }) => id));
	const near = [...known.segments.slice(0, at).reverse(), ...known.segments.slice(at + 1)].find(({ id }) => left.has(id));
	return near ? { target: { segment: near.id }, lost: known.segments[at], arrival: false } : null;
}

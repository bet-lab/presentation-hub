// 경계. 지금 판(v: 1)의 덱 파일 꼴과, 그 꼴을 안정된 글로 쓰는 일. 들여쓰기 2칸, 설계 6.2절의 키 차례, 끝 줄바꿈 하나다.
// 편집기와 에이전트가 같은 덱을 다시 써도 git diff 에 바뀐 칸만 드러나게 한다.
import { isJsonObject, MAX_NESTING, scanValue, type JsonObject, type JsonValue } from './props.values.ts';

export type { JsonObject, JsonValue };

/** 멈춤점. at 은 진행도, dur·auto 는 ms 다 */
export type BeatJson = { at: number; dur?: number; ease?: string; auto?: number; notes?: string };

/**
 * 들어오는 전환. 알려진 종류(cut, fade, crossfade, push, zoom, morph, continue)는 아래 열쇠만 갖는다.
 * 이 허브가 모르는 종류는 적힌 열쇠를 모두 그대로 둔다.
 */
export type TransitionJson = {
	kind: string;
	dur?: number;
	ease?: string;
	params?: JsonObject;
	[key: string]: JsonValue | undefined;
};

/** 글꼴과 굵기. font 는 역할(heading, sans, mono)이거나 덱의 테마가 싣는 가족 이름(테마 id 없이)이다 */
export type FontChoiceJson = { font?: string; weight?: number };

/** 덱 전체 글자. scale 은 테마의 글자 크기 단계에 곱하고, title·body 는 제목과 본문의 글꼴·굵기를 바꾼다 */
export type DeckTypeJson = { scale?: number; title?: FontChoiceJson; body?: FontChoiceJson };

/** 구간을 만든 비율. 덱과 다르면 만든 모양을 줄여 가운데에 놓고, fit 이 redraw 면 덱의 비율로 다시 그린다 */
export type SegmentCanvasJson = { w: 1280; h: 720 | 800; fit?: 'redraw' };

/**
 * 요소 하나에 덧씌운 값. at 은 props 에서 시작하는 JSON 포인터(칸의 자리)나 장면 안의 자식 차례(1/2/3)이고, text·tag·of 는 그 요소를
 * 다시 찾을 때 견주는 값이다. size·move·width 는 장면이 받는 캔버스의 px 이다
 */
export type AdjustJson = {
	at: string;
	text?: string;
	tag?: string;
	of?: number;
	font?: string;
	size?: number;
	weight?: number;
	align?: 'left' | 'center' | 'right';
	move?: [number, number];
	width?: number;
	cols?: [number, number];
	swap?: true;
};

/** 구간의 모습. 버전마다 다른 것이고, 구간의 id·part·section·skip은 버전이 함께 쓴다 */
export type LookJson = {
	/** 장면 id. `<장면>@<커밋>` 은 그 커밋의 장면 코드로 그린다는 뜻이다 */
	scene: string;
	sceneVersion: number;
	seed: number;
	props: JsonObject;
	range?: [number, number];
	beats: BeatJson[];
	enter?: TransitionJson;
	notes?: string;
	/** 출처 줄. 쪽 틀이 이 구간의 화면 아래에 적는다 */
	source?: string;
	/** 이 구간에서 쪽 틀을 끈다. 켜는 것은 덱의 pageFrame 이라 false 만 적는다 */
	pageFrame?: false;
	canvas?: SegmentCanvasJson;
	adjust?: AdjustJson[];
	links?: (Pick<AdjustJson, 'at' | 'text' | 'tag' | 'of'> & { to?: { segment: string } | { url: string } })[];
	marks?: { at: string; text: string; nth?: number; bold?: true; accent?: true }[];
};

/** 버전의 이름표. made 는 만든 날(YYYY-MM-DD), pair 가 같은 다른 구간의 버전은 함께 쓴다 */
export type TakeLabelJson = { id: string; name: string; made?: string; why?: string; pair?: string };
/** 쓰는 버전. 모습은 구간 자신이 갖고 여기에는 자리만 둔다 */
export type UsedTakeJson = TakeLabelJson & { use: true };
/** 쓰지 않는 버전. at 은 이 모습을 남길 때 장면 코드가 있던 커밋이고, 장면 이름이 커밋에 묶이지 않았을 때만 적는다 */
export type KeptTakeJson = TakeLabelJson & LookJson & { at?: string; use?: never };
/** 화면에서는 「버전」이라고 부른다 */
export type TakeJson = UsedTakeJson | KeptTakeJson;

/**
 * takes 는 둘 이상이고 그 가운데 하나만 쓴다. part 가 있는 구간에는 두지 않는다.
 * take 는 takes 가 없는 구간이 쓰는 버전의 id 다. 적지 않으면 구간의 id 가 곧 그 id 다
 */
export type SegmentJson = LookJson & { id: string; part?: string; section?: string; skip?: true; take?: string; takes?: TakeJson[] };

/** 덱 파일 하나(decks/<id>/deck.json). 지금 판이다 */
export type DeckJson = {
	v: 1;
	id: string;
	title: string;
	canvas: { w: 1280; h: 720 | 800 };
	theme: string;
	derivedFrom?: string;
	/** 쪽 틀. true 면 구간마다 쪽 번호(구간 차례)와 출처 줄을 그린다. 적지 않으면 그리지 않는다 */
	pageFrame?: boolean;
	type?: DeckTypeJson;
	language?: 'ko' | 'en' | 'mixed';
	sections?: { id: string; name: string }[];
	runs?: { id: string; name: string; segments: string[] }[];
	footer?: { text?: string; date?: string };
	firstPage?: number;
	segments: SegmentJson[];
};

// 적힌 차례대로 열쇠를 두고, 적지 않은(undefined) 선택 열쇠는 뺀다. fromEntries 는 __proto__ 열쇠도 제 칸으로 만든다
const ordered = (entries: [string, unknown][]): Record<string, unknown> =>
	Object.fromEntries(entries.filter(([, value]) => value !== undefined));

const TRANSITION_KEYS = ['kind', 'dur', 'ease', 'params'];

const beatOut = (beat: BeatJson) =>
	ordered([
		['at', beat.at],
		['dur', beat.dur],
		['ease', beat.ease],
		['auto', beat.auto],
		['notes', beat.notes]
	]);

// 알려진 열쇠를 앞에 두고, 나머지(모르는 종류의 열쇠)는 적힌 차례대로 뒤에 둔다
const transitionOut = (enter: TransitionJson | undefined) =>
	enter === undefined
		? undefined
		: ordered([
				...TRANSITION_KEYS.map((key): [string, unknown] => [key, enter[key]]),
				...Object.entries(enter).filter(([key]) => !TRANSITION_KEYS.includes(key))
			]);

const fontOut = (choice: FontChoiceJson | undefined) => choice && ordered([['font', choice.font], ['weight', choice.weight]]);

const ADJUST_KEYS = ['at', 'text', 'tag', 'of', 'font', 'size', 'weight', 'align', 'move', 'width', 'cols', 'swap'] as const;
const adjustOut = (item: AdjustJson) => ordered(ADJUST_KEYS.map((key): [string, unknown] => [key, item[key]]));

/** 모습의 열쇠. at 은 장면 이름 바로 뒤에, 구간만 갖는 part 는 전환 뒤에 적는다 */
const lookOut = (look: LookJson, { at, part }: { at?: string | undefined; part?: string | undefined }): [string, unknown][] => [
	['scene', look.scene],
	['at', at],
	['sceneVersion', look.sceneVersion],
	['seed', look.seed],
	['props', look.props],
	['range', look.range],
	['beats', look.beats.map(beatOut)],
	['enter', transitionOut(look.enter)],
	['part', part],
	['notes', look.notes],
	['source', look.source],
	['pageFrame', look.pageFrame],
	['canvas', look.canvas && ordered([['w', look.canvas.w], ['h', look.canvas.h], ['fit', look.canvas.fit]])],
	['adjust', look.adjust?.map(adjustOut)],
	['links', look.links?.map(({ at, text, tag, of, to }) => ({ at, text, tag, of, to }))],
	['marks', look.marks?.map(({ at, text, nth, bold, accent }) => ({ at, text, nth, bold, accent }))]
];

const takeOut = (take: TakeJson) =>
	ordered([
		['id', take.id],
		['name', take.name],
		['made', take.made],
		['why', take.why],
		['pair', take.pair],
		...(take.use ? [['use', true] satisfies [string, unknown]] : lookOut(take, { at: take.at }))
	]);

const segmentOut = (segment: SegmentJson) =>
	ordered([['id', segment.id], ...lookOut(segment, { part: segment.part }), ['section', segment.section], ['skip', segment.skip], ['take', segment.take], ['takes', segment.takes?.map(takeOut)]]);

/**
 * 덱을 파일에 쓸 글로 바꾼다. props 와 params 안의 열쇠 차례는 받은 그대로 둔다.
 * 읽기가 받은 덱은 깊이 때문에 쓰지 못하는 일이 없다(값이 겹치는 깊이는 읽을 때 MAX_NESTING 으로 막는다).
 * 크기의 상한은 없다. 쓴 글이 엔진의 문자열 길이 한도를 넘으면 JSON.stringify 가 RangeError 를 던진다
 */
export function formatDeck(deck: DeckJson): string {
	const out = ordered([
		['v', deck.v],
		['id', deck.id],
		['title', deck.title],
		['canvas', ordered([['w', deck.canvas.w], ['h', deck.canvas.h]])],
		['theme', deck.theme],
		['derivedFrom', deck.derivedFrom],
		['pageFrame', deck.pageFrame],
		['type', deck.type && ordered([['scale', deck.type.scale], ['title', fontOut(deck.type.title)], ['body', fontOut(deck.type.body)]])],
		['language', deck.language],
		['sections', deck.sections?.map(({ id, name }) => ({ id, name }))],
		['runs', deck.runs?.map(({ id, name, segments }) => ({ id, name, segments }))],
		['footer', deck.footer && { text: deck.footer.text, date: deck.footer.date }],
		['firstPage', deck.firstPage],
		['segments', deck.segments.map(segmentOut)]
	]);
	return `${JSON.stringify(out, null, 2)}\n`;
}

/**
 * 구간 하나의 props 와 sceneVersion 만 바꾼 새 덱. 받은 덱은 그대로 두고 열쇠 자리도 바꾸지 않는다.
 * 장면 판을 옮긴 결과(stage)나 편집을 파일에 쓸 때 쓴다. 없는 구간 번호, 객체가 아닌 props, 유한하지 않은 수가 든
 * props(JSON 으로 쓰면 null 이 된다), 읽기가 받지 않을 만큼 깊이 겹친 값이 든 props, 1 보다 작은 판은 부르는 쪽의 결함이라 던진다.
 */
export function replaceSegmentProps(deck: DeckJson, segment: number, next: { props: JsonValue; sceneVersion: number }): DeckJson {
	if (!Number.isInteger(segment) || segment < 0 || segment >= deck.segments.length) {
		throw new RangeError(`구간 번호가 덱 밖이다: ${segment}`);
	}
	return { ...deck, segments: deck.segments.map((s, i) => i === segment ? withSegmentProps(s, next) : s) };
}

/** 여러 장을 옮길 때 구간마다 덱 전체를 복사하지 않는다. */
export function withSegmentProps(segment: SegmentJson, next: { props: JsonValue; sceneVersion: number }): SegmentJson {
	const props = next.props;
	if (!isJsonObject(props)) throw new TypeError('props 는 JSON 객체다');
	// 덱을 읽는 경계와 같게 칸마다 본다
	for (const [key, value] of Object.entries(props)) {
		const seen = scanValue(value);
		const [nonFinite] = seen.nonFinite;
		if (nonFinite !== undefined) throw new RangeError(`props 에 유한하지 않은 수가 있다: /${[key, ...nonFinite].join('/')}`);
		if (seen.tooDeep.length > 0) throw new RangeError(`props 의 값이 ${MAX_NESTING} 겹보다 깊이 겹쳐 있다: /${key}`);
	}
	if (!Number.isSafeInteger(next.sceneVersion) || next.sceneVersion < 1) {
		throw new RangeError(`sceneVersion 은 1 이상의 정수다: ${next.sceneVersion}`);
	}
	return { ...segment, sceneVersion: next.sceneVersion, props };
}

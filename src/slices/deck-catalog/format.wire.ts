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

export type SegmentJson = {
	id: string;
	scene: string;
	sceneVersion: number;
	seed: number;
	props: JsonObject;
	range?: [number, number];
	beats: BeatJson[];
	enter?: TransitionJson;
	part?: string;
	notes?: string;
	/** 출처 줄. 쪽 틀이 이 구간의 화면 아래에 적는다 */
	source?: string;
	/** 이 구간에서 쪽 틀을 끈다. 켜는 것은 덱의 pageFrame 이라 false 만 적는다 */
	pageFrame?: false;
};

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

const segmentOut = (segment: SegmentJson) =>
	ordered([
		['id', segment.id],
		['scene', segment.scene],
		['sceneVersion', segment.sceneVersion],
		['seed', segment.seed],
		['props', segment.props],
		['range', segment.range],
		['beats', segment.beats.map(beatOut)],
		['enter', transitionOut(segment.enter)],
		['part', segment.part],
		['notes', segment.notes],
		['source', segment.source],
		['pageFrame', segment.pageFrame]
	]);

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
	return {
		...deck,
		segments: deck.segments.map((s, i) => (i === segment ? { ...s, sceneVersion: next.sceneVersion, props } : s))
	};
}

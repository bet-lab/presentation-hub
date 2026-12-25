// 경계. 지금 판(v: 1)의 덱을 안정된 글로 쓰는 일. 들여쓰기 2칸, 설계 6.2절의 키 차례, 끝 줄바꿈 하나다.
// 편집기와 에이전트가 같은 덱을 다시 써도 git diff 에 바뀐 칸만 드러나게 한다.
import type { AdjustJson, BeatJson, DeckJson, FontChoiceJson, LookJson, SegmentJson, TakeJson, TransitionJson } from './deck-file.values.ts';
import { isJsonObject, MAX_NESTING, scanValue, type JsonObject, type JsonValue } from './props.values.ts';

export type { JsonObject, JsonValue };
export type {
	AdjustJson, BeatJson, DeckJson, DeckTypeJson, FontChoiceJson, KeptTakeJson, LookJson, SegmentCanvasJson, SegmentJson, TakeJson, TransitionJson, UsedTakeJson
} from './deck-file.values.ts';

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
	['adjust', look.adjust?.map(adjustOut)]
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
	ordered([['id', segment.id], ...lookOut(segment, { part: segment.part }), ['takes', segment.takes?.map(takeOut)]]);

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

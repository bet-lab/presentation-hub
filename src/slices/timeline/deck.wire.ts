// 경계. 지금 판(v: 1)의 덱 JSON 을 펴기의 도메인 값으로 읽는다. 판 옮기기와 장면 칸의 검사는 덱을 여는 쪽(서버)의 몫이고,
// 여기서는 그 결과를 다시 읽는다. 펴지 못하는 덱은 덱을 여는 쪽과 같은 규칙 이름(deck-shape, deck-version-newer,
// beat-order, beat-out-of-range, beat-at-range-start), 파일 안의 자리(JSON 포인터), 고치는 법을 적은 글로 거절한다.
// 모르는 전환 종류는 거절하지 않고 그 이름으로 편다.
import * as v from 'valibot';
import {
	AutoBeat,
	ContinueEnter,
	CutEnter,
	Deck,
	FollowsDeckFrame,
	FrameOff,
	FrameOn,
	HidesFrame,
	ManualBeat,
	MorphEnter,
	OtherEnter,
	PartSegment,
	SegmentBody,
	StandaloneSegment,
	Unset,
	WrittenMove,
	type Beat,
	type Enter,
	type Segment
} from './plan.model.ts';
import { InvalidValue, Millis, Progress, ProgressRange } from './progress.values.ts';
import {
	Canvas,
	DeckId,
	DeckTitle,
	EaseName,
	PartName,
	Props,
	SceneId,
	SceneVersion,
	Seed,
	SegmentId,
	SourceLine,
	ThemeId,
	TransitionName,
	TransitionParams,
	MAX_NESTING,
	scanValue,
	type JsonObject,
	type JsonValue
} from './segment.values.ts';

/** 펴지 못한 덱. 찾은 것마다 규칙 이름, 파일 안의 자리(JSON 포인터, 문서 전체는 ""), 한국어 글이다 */
export type TimelineRejectedJson = { errors: { rule: string; path: string; message: string }[] };
type Issue = TimelineRejectedJson['errors'][number];

// RFC 6901: ~ 는 ~0, / 는 ~1
const pointer = (steps: readonly (string | number)[]): string =>
	steps.map((step) => `/${String(step).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');

const issue = (rule: string, steps: readonly (string | number)[], message: string): Issue => ({ rule, path: pointer(steps), message });

// ---------- 지금 판의 꼴 ----------

const isObject = (raw: unknown): raw is JsonObject => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

/** 값 클래스의 parse 를 받는 꼴인지 본다. 불변식은 값 클래스 한 곳에 둔다 */
const accepts =
	(parse: (raw: unknown) => unknown) =>
	(raw: unknown): boolean =>
		!(parse(raw) instanceof InvalidValue);

const Text = (message: string) => v.string(message);
const Named = (parse: (raw: unknown) => unknown, message: string) =>
	v.pipe(v.string(message), v.check<string, string>(accepts(parse), message));
const Num = (parse: (raw: unknown) => unknown, message: string) =>
	v.pipe(v.number(message), v.check<number, string>(accepts(parse), message));

// 덱 값(props, params, 모르는 전환의 열쇠) 안의 수는 유한해야 하고, 값 하나는 MAX_NESTING 겹까지만 겹친다.
// 꼴이 정해진 칸의 수는 그 칸의 값 클래스가 본다
const NOT_FINITE = '유한하지 않은 수다. 덱의 수는 배정밀도의 범위(약 ±1.8e308) 안에 적는다. 그보다 큰 수는 무한대로 읽힌다';
const TOO_DEEP = `너무 깊이 겹친 값이다. 덱 값 하나는 배열과 객체를 ${MAX_NESTING} 겹까지 겹친다`;
const stepItem = (key: string | number): v.UnknownPathItem => ({ type: 'unknown', origin: 'value', input: undefined, key, value: undefined });

type ValueIssue = { message: string; input: unknown; path: [v.UnknownPathItem, ...v.UnknownPathItem[]] };

/**
 * 객체의 열쇠(skip 은 빼고)마다 그 값을 훑어 낸 꼴 오류. 유한하지 않은 수는 그 자리를, 너무 깊이 겹친 값은 그 열쇠를 가리킨다.
 * 자리는 이 객체에서 센다
 */
const valueIssues = (value: JsonObject, skip: readonly string[] = []): ValueIssue[] =>
	Object.entries(value)
		.filter(([key]) => !skip.includes(key))
		.flatMap(([key, item]): ValueIssue[] => {
			const seen = scanValue(item);
			const notFinite = seen.nonFinite.map((steps): ValueIssue => ({ message: NOT_FINITE, input: item, path: [stepItem(key), ...steps.map(stepItem)] }));
			const deep = seen.tooDeep.slice(0, 1).map((): ValueIssue => ({ message: TOO_DEEP, input: item, path: [stepItem(key)] }));
			return [...notFinite, ...deep];
		});

/** JSON 객체이고 그 안의 수가 모두 유한하며 값이 너무 깊이 겹치지 않았다 */
const FiniteObject = (message: string) =>
	v.pipe(
		v.custom<JsonObject>(isObject, message),
		v.rawCheck<JsonObject>(({ dataset, addIssue }) => {
			if (!isObject(dataset.value)) return;
			for (const found of valueIssues(dataset.value)) addIssue(found);
		})
	);

const EaseShape = Named(EaseName.parse, '이징 이름(ease)은 비지 않은 글이다');
const DurShape = Num(Millis.parse, '길이(ms)는 0 이상 9007199254740991(Number.MAX_SAFE_INTEGER) 이하의 수다');
const ParamsShape = FiniteObject('전환의 params 는 JSON 객체다');

const TRANSITION_OBJECT = '전환(enter)은 kind 를 가진 객체다. 그 밖의 열쇠는 dur·ease·params 뿐이다';
const KNOWN_MOVING = ['fade', 'crossfade', 'push', 'zoom', 'morph', 'continue'] as const;
const CutShape = v.strictObject({ kind: v.literal('cut') }, '자르기(cut)에는 dur·ease·params 를 적지 않는다');
const MovingShape = v.strictObject(
	{
		kind: v.picklist(KNOWN_MOVING),
		dur: v.optional(DurShape),
		ease: v.optional(EaseShape),
		params: v.optional(ParamsShape)
	},
	TRANSITION_OBJECT
);
// 모르는 종류는 거절하지 않고 그 밖의 열쇠도 받는다. 모든 전환이 함께 쓰는 dur·ease·params 는 같은 꼴로 본다
type UnknownTransitionJson = { kind: string; dur?: number; ease?: string; params?: JsonObject; [key: string]: JsonValue | undefined };
const UnknownCommon = v.looseObject(
	{
		kind: Named(TransitionName.parse, '전환 종류(kind)는 비지 않은 글이다'),
		dur: v.optional(DurShape),
		ease: v.optional(EaseShape),
		params: v.optional(ParamsShape)
	},
	TRANSITION_OBJECT
);
const COMMON_KEYS = ['kind', 'dur', 'ease', 'params'];
// valibot 의 객체 꼴은 __proto__·constructor·prototype 열쇠를 버린다. deck-catalog 와 같게 객체인지만 보고 함께 쓰는 넷은
// 따로 본 뒤 받은 객체를 그대로 넘긴다. 그 밖의 열쇠는 안의 수가 유한한지와 값이 너무 깊이 겹쳤는지만 본다
const UnknownShape = v.pipe(
	v.custom<UnknownTransitionJson>(isObject, TRANSITION_OBJECT),
	v.rawCheck(({ dataset, addIssue }) => {
		// 객체가 아니면 앞의 꼴 검사가 그 자리를 이미 적었다
		if (!isObject(dataset.value)) return;
		const common = v.safeParse(UnknownCommon, dataset.value);
		for (const found of common.success ? [] : common.issues) {
			// input 이 없으면 shapeIssue 가 "꼭 적는 열쇠가 없다"로 적는다
			addIssue({ message: found.message, input: found.input, path: found.path });
		}
		for (const found of valueIssues(dataset.value, COMMON_KEYS)) addIssue(found);
	})
);

// kind 를 먼저 보고 그 종류의 꼴을 고른다
const TransitionShape = v.lazy((input: unknown) => {
	const kind = isObject(input) ? input['kind'] : undefined;
	if (kind === 'cut') return CutShape;
	return KNOWN_MOVING.some((k) => k === kind) ? MovingShape : UnknownShape;
});

const ProgressShape = Num(Progress.parse, '진행도는 0 이상 1 이하의 수다');

const BeatShape = v.strictObject(
	{
		at: ProgressShape,
		dur: v.optional(DurShape),
		ease: v.optional(EaseShape),
		auto: v.optional(Num(Millis.parse, '자동 넘김(auto)은 0 이상 9007199254740991(Number.MAX_SAFE_INTEGER) 이하의 ms 다')),
		notes: v.optional(Text('멈춤점 노트(notes)는 글이다'))
	},
	'멈춤점은 at 을 가진 객체다. 그 밖의 열쇠는 dur·ease·auto·notes 뿐이다'
);

const RANGE = 'range 는 [시작, 끝] 이고 0 ≤ 시작 ≤ 끝 ≤ 1 이다';
const RangeShape = v.pipe(
	v.strictTuple([v.number(RANGE), v.number(RANGE)], RANGE),
	v.check(([start, end]) => !(ProgressRange.parse(start, end) instanceof InvalidValue), RANGE)
);

const SegmentShape = v.strictObject(
	{
		id: Named(SegmentId.parse, '구간 id 는 비지 않은 글이다'),
		scene: Named(SceneId.parse, '장면 id 는 소문자·숫자 덩어리를 하이픈으로 잇는다(변형은 <원본>--<변형>)'),
		sceneVersion: Num(SceneVersion.parse, 'sceneVersion 은 1 이상의 정수다'),
		seed: Num(Seed.parse, 'seed 는 0 이상 4294967295(2³²−1) 이하의 정수다'),
		props: FiniteObject('props 는 칸 이름을 열쇠로 둔 JSON 객체다'),
		range: v.optional(RangeShape),
		beats: v.array(BeatShape, 'beats 는 멈춤점의 배열이다. 멈춤점이 없으면 [] 로 둔다'),
		enter: v.optional(TransitionShape),
		part: v.optional(Named(PartName.parse, 'part 는 비지 않은 글이다')),
		notes: v.optional(Text('발표자 노트(notes)는 글이다')),
		source: v.optional(Named(SourceLine.parse, '출처 줄(source)은 비지 않은 글이다. 출처가 없으면 열쇠를 지운다')),
		// 구간은 쪽 틀을 끄기만 한다. 덱이 켜지 않은 쪽 틀을 구간 하나가 켜는 길은 없다
		pageFrame: v.optional(
			v.literal(false, '구간의 pageFrame 에는 false 만 적는다(이 구간에서 쪽 틀을 끈다). 쪽 틀을 켜는 것은 덱의 pageFrame 이다')
		)
	},
	'구간은 객체다. 열쇠는 id·scene·sceneVersion·seed·props·range·beats·enter·part·notes·source·pageFrame 이다'
);

const DECK_ID = '덱 id 는 소문자·숫자 덩어리를 하이픈으로 잇는다';
const DeckShape = v.strictObject(
	{
		v: v.literal(1),
		id: Named(DeckId.parse, DECK_ID),
		title: Named(DeckTitle.parse, '제목(title)은 비지 않은 글이다. 공백만 적지 않는다'),
		canvas: v.strictObject(
			{ w: v.literal(1280, '캔버스 폭(w)은 1280 이다'), h: v.picklist([720, 800], '캔버스 높이(h)는 720 이나 800 이다') },
			'canvas 는 { "w": 1280, "h": 720 또는 800 } 이다'
		),
		theme: Named(ThemeId.parse, '테마 id 는 소문자·숫자 덩어리를 하이픈으로 잇는다(변형은 <원본>--<변형>)'),
		derivedFrom: v.optional(Named(DeckId.parse, `derivedFrom 은 원본 덱의 id 다. ${DECK_ID}`)),
		pageFrame: v.optional(v.boolean('쪽 틀(pageFrame)은 true 나 false 다. true 면 구간마다 쪽 번호와 출처 줄을 그린다')),
		segments: v.array(SegmentShape, 'segments 는 구간의 배열이다. 구간이 없으면 [] 로 둔다')
	},
	'덱은 객체다. 열쇠는 v·id·title·canvas·theme·derivedFrom·pageFrame·segments 다'
);

type ReadDeckJson = v.InferOutput<typeof DeckShape>;
type ReadSegmentJson = ReadDeckJson['segments'][number];

/** valibot 이 찾은 것을 deck-shape 로 옮긴다. 없는 열쇠와 모르는 열쇠는 그 자리를 가리켜 따로 말한다 */
const shapeIssue = (found: v.BaseIssue<unknown>): Issue => {
	const steps = (found.path ?? []).map((item) => (typeof item.key === 'string' || typeof item.key === 'number' ? item.key : String(item.key)));
	const last = steps[steps.length - 1];
	if (found.expected === 'never') return issue('deck-shape', steps, `모르는 열쇠다: ${String(last)}. ${found.message}`);
	if (found.input === undefined && last !== undefined) return issue('deck-shape', steps, `꼭 적는 열쇠가 없다: ${String(last)}`);
	return issue('deck-shape', steps, found.message);
};

// ---------- 멈춤점의 차례와 range ----------

/** 멈춤점은 range[0] 보다 크고 range[1] 이하이며, 앞 멈춤점보다 크다. 정지 자리가 겹치거나 거꾸로 가지 않게 한다 */
const beatIssues = (segment: ReadSegmentJson, index: number): Issue[] => {
	const [start, end] = segment.range ?? [0, 1];
	return segment.beats.flatMap((beat, b): Issue[] => {
		const at = ['segments', index, 'beats', b];
		const previous = segment.beats[b - 1];
		const found: Issue[] = [];
		if (previous !== undefined && beat.at <= previous.at) {
			found.push(issue('beat-order', at, '멈춤점은 앞 멈춤점보다 큰 진행도로 오름차순으로 적는다'));
		}
		if (beat.at === start) {
			found.push(issue('beat-at-range-start', at, 'range[0] 과 같은 멈춤점은 도착 화면과 겹친다. 지우거나 range[0] 보다 큰 진행도로 옮긴다'));
		} else if (beat.at < start || beat.at > end) {
			found.push(issue('beat-out-of-range', at, `멈춤점이 구간의 range [${start}, ${end}] 밖이다. ${start} 보다 크고 ${end} 이하로 둔다`));
		}
		return found;
	});
};

// ---------- 도메인 값으로 ----------

// schema 가 값 클래스의 parse 로 이미 본 값이다. 그래도 맞지 않으면 이 파일의 결함이다
const must = <T>(value: T | InvalidValue): T => {
	if (value instanceof InvalidValue) throw new Error('꼴을 본 값을 도메인 값으로 바꾸지 못했다');
	return value;
};

const optional = <T>(raw: unknown, parse: (raw: unknown) => T | InvalidValue): T | Unset =>
	raw === undefined ? new Unset() : must(parse(raw));

const enterOf = (raw: ReadSegmentJson['enter']): Enter => {
	// enter 를 적지 않은 구간은 자르기로 들어온다
	if (raw === undefined || raw.kind === 'cut') return new CutEnter();
	// 종류마다 꼴은 schema 가 보았다. 열쇠를 이름으로 꺼내려고 표로 읽는다
	const entries: Record<string, unknown> = raw;
	const move = new WrittenMove(optional(entries['dur'], Millis.parse), optional(entries['ease'], EaseName.parse));
	const params = optional(entries['params'], TransitionParams.parse);
	if (raw.kind === 'continue') return new ContinueEnter(move, params);
	if (raw.kind === 'morph') return new MorphEnter(move, params);
	return new OtherEnter(must(TransitionName.parse(raw.kind)), move, params);
};

const beatOf = (raw: ReadSegmentJson['beats'][number]): Beat => {
	const at = must(Progress.parse(raw.at));
	const move = new WrittenMove(optional(raw.dur, Millis.parse), optional(raw.ease, EaseName.parse));
	return raw.auto === undefined ? new ManualBeat(at, move) : new AutoBeat(at, move, must(Millis.parse(raw.auto)));
};

const segmentOf = (raw: ReadSegmentJson): Segment => {
	const range = raw.range === undefined ? ProgressRange.full() : must(ProgressRange.parse(raw.range[0], raw.range[1]));
	const body = new SegmentBody(
		must(SegmentId.parse(raw.id)),
		must(SceneId.parse(raw.scene)),
		must(SceneVersion.parse(raw.sceneVersion)),
		must(Seed.parse(raw.seed)),
		must(Props.parse(raw.props)),
		range,
		raw.beats.map(beatOf),
		enterOf(raw.enter),
		// 꼴이 false 만 받으므로 pageFrame 을 적은 구간은 쪽 틀을 끈 구간이다
		raw.pageFrame === undefined ? new FollowsDeckFrame(optional(raw.source, SourceLine.parse)) : new HidesFrame()
	);
	return raw.part === undefined ? new StandaloneSegment(body) : new PartSegment(body, must(PartName.parse(raw.part)));
};

// ---------- 읽기 ----------

// 결함이 아주 많을 수 있어 인자로 펼치지 않고 배열로 받는다
const rejected = (errors: Issue[]): TimelineRejectedJson => ({ errors });

/** 지금 판의 덱 JSON 을 읽는다. 펴지 못하면 찾은 것을 모두 돌려준다. 받은 값은 바꾸지 않는다 */
export function readDeck(raw: unknown): Deck | TimelineRejectedJson {
	if (!isObject(raw)) return rejected([issue('deck-shape', [], '덱은 JSON 객체 하나다')]);
	const version = raw['v'];
	if (typeof version === 'number' && Number.isSafeInteger(version) && version > 1) {
		return rejected([issue('deck-version-newer', ['v'], `덱 판 ${version} 은 이 허브가 읽는 판(1)보다 새것이다. 허브를 올린 뒤 연다`)]);
	}
	if (version !== 1) {
		return rejected([issue('deck-shape', ['v'], '판(v)이 1 인 덱만 편다. 옛 판의 덱은 덱을 여는 쪽이 지금 판으로 옮긴 뒤 넘긴다')]);
	}
	const parsed = v.safeParse(DeckShape, raw);
	if (!parsed.success) return rejected(parsed.issues.map(shapeIssue));
	const beatErrors = parsed.output.segments.flatMap(beatIssues);
	if (beatErrors.length > 0) return rejected(beatErrors);
	const deck = parsed.output;
	return new Deck(
		must(Canvas.parse(deck.canvas.w, deck.canvas.h)),
		must(ThemeId.parse(deck.theme)),
		// 적지 않은 pageFrame 은 false 와 같다
		deck.pageFrame === true ? new FrameOn() : new FrameOff(),
		deck.segments.map(segmentOf)
	);
}

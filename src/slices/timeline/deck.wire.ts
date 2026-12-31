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
	SourceOnly,
	StandaloneSegment,
	Unset,
	WrittenMove,
	type Beat,
	type Enter,
	type Segment
} from './plan.model.ts';
import { InvalidValue, Millis, PageNumber, Progress, ProgressRange } from './progress.values.ts';
import {
	Canvas,
	DeckId,
	DeckTitle,
	EaseName,
	Overlaid,
	PartName,
	Props,
	SceneId,
	SceneVersion,
	Seed,
	SegmentId,
	SourceLine,
	TextMark,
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

// ---------- 덧씌운 값의 꼴 ----------

// 테마 위에 덧씌운 값: 덱 전체 글자(type), 구간을 만든 비율(canvas), 요소마다의 값(adjust). deck-editing 의 deck.wire.ts도 같은 꼴을 적는다.
// 두 판독기가 같은 덱을 같은 자리에서 거절하는지는 계약 시험의 덱 모음이 본다

// 덧씌울 값. 파일에 적는 차례다
const LOOKS = ['font', 'size', 'weight', 'align', 'move', 'width', 'cols', 'swap'] as const;
const MAX_ITEMS = 100;

const between = (min: number, max: number, message: string) => v.pipe(v.number(message), v.minValue(min, message), v.maxValue(max, message));

const FONT = '글꼴(font)은 heading·sans·mono 이거나 덱의 테마가 싣는 가족 이름이다. 가족 이름은 테마 id 없이 소문자·숫자 덩어리를 하이픈으로 잇는다';
const FontShape = v.pipe(v.string(FONT), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, FONT));
const WEIGHT = '굵기(weight)는 100 이상 900 이하의 정수다';
const WeightShape = v.pipe(between(100, 900, WEIGHT), v.integer(WEIGHT));

const filled = <T extends object>(message: string) => v.check<T, string>((value) => Object.keys(value).length > 0, message);

const ChoiceShape = (key: 'title' | 'body') => {
	const message = `type 의 ${key} 는 font·weight 가운데 하나 이상을 적은 객체다. 바꿀 것이 없으면 열쇠를 지운다`;
	return v.pipe(v.strictObject({ font: v.optional(FontShape), weight: v.optional(WeightShape) }, message), filled(message));
};

const TYPE = '덱 전체 글자(type)는 scale·title·body 가운데 하나 이상을 적은 객체다. 바꿀 것이 없으면 열쇠를 지운다';
/** 덱의 type */
const TypeShape = v.pipe(
	v.strictObject(
		{
			scale: v.optional(between(0.5, 2, '글자 크기 배율(scale)은 0.5 이상 2 이하의 수다')),
			title: v.optional(ChoiceShape('title')),
			body: v.optional(ChoiceShape('body'))
		},
		TYPE
	),
	filled(TYPE)
);

/** 구간의 canvas */
const SegmentCanvasShape = v.strictObject(
	{
		w: v.literal(1280, '캔버스 폭(w)은 1280 이다'),
		h: v.picklist([720, 800], '캔버스 높이(h)는 720 이나 800 이다'),
		fit: v.optional(v.literal('redraw', 'fit 에는 redraw 만 적는다(덱의 비율로 다시 그린다). 만든 모양을 그대로 두려면 열쇠를 지운다'))
	},
	'구간의 canvas 는 { "w": 1280, "h": 720 또는 800 } 이고, 덱의 비율로 다시 그리면 "fit": "redraw" 를 더한다'
);

const AT = 'at 은 칸의 자리(/ 로 시작하는 JSON 포인터, 예: /points/1)나 장면 안의 자식 차례(1부터, 예: 1/2/3)다';
const POINTER = /^(?:\/(?:[^~/]|~[01])*)+$/;
const CHILD_ORDER = /^[1-9]\d*(?:\/[1-9]\d*)*$/;
const TEXT = 'text 는 그 요소가 보이는 글의 앞 80자다. 1자 이상 80자 이하로 적고, 비우지 않는다';
const TAG = 'tag 는 요소의 이름이다(예: p, img)';
const MOVE = 'move 는 [가로, 세로] 이고 저마다 -2560 이상 2560 이하의 px 이다';
const COLS = 'cols 는 두 단의 비율 [왼쪽, 오른쪽] 이고 저마다 1 이상 99 이하의 수다';
const Shift = between(-2560, 2560, MOVE);
const Share = between(1, 99, COLS);

const PlaceEntries = {
	at: v.pipe(v.string(AT), v.check((at) => POINTER.test(at) || CHILD_ORDER.test(at), AT)),
	text: v.optional(v.pipe(v.string(TEXT), v.check((text) => text.trim() !== '' && [...text].length <= 80, TEXT))),
	tag: v.optional(v.pipe(v.string(TAG), v.regex(/^[a-z][a-z0-9-]*$/i, TAG))),
	of: v.optional(v.pipe(v.number('of 는 같은 부모 안에서 태그가 같은 요소의 수다'), v.safeInteger('of 는 0 이상의 정수다'), v.minValue(0, 'of 는 0 이상의 정수다')))
};

// 링크와 요소 조정은 같은 단서로 요소를 찾는다.
function placeIssues(item: { at: string; tag?: string; of?: number }): ValueIssue[] {
	const issues: ValueIssue[] = [];
	const at = (key: 'tag' | 'of', input: unknown, message: string): void => {
		issues.push({ message, input, path: [{ type: 'unknown', origin: 'value', input: item, key, value: input }] });
	};
	if (POINTER.test(item.at)) {
		for (const key of ['tag', 'of'] as const) {
			if (item[key] !== undefined) at(key, item[key], `칸의 자리로 적은 항목에는 ${key} 를 적지 않는다`);
		}
	} else if (CHILD_ORDER.test(item.at) && item.tag === undefined) at('tag', undefined, TAG);
	return issues;
}

const ItemShape = v.pipe(
	v.strictObject(
		{
			...PlaceEntries,
			font: v.optional(FontShape),
			size: v.optional(between(4, 400, '글자 크기(size)는 4 이상 400 이하의 px 이다')),
			weight: v.optional(WeightShape),
			align: v.optional(v.picklist(['left', 'center', 'right'], '정렬(align)은 left·center·right 가운데 하나다')),
			move: v.optional(v.strictTuple([Shift, Shift], MOVE)),
			width: v.optional(between(1, 2560, '폭(width)은 1 이상 2560 이하의 px 이다')),
			cols: v.optional(v.strictTuple([Share, Share], COLS)),
			swap: v.optional(v.literal(true, 'swap 에는 true 만 적는다(좌우를 바꾼다). 바꾸지 않으면 열쇠를 지운다'))
		},
		`adjust 의 항목은 at 을 가진 객체다. 그 밖의 열쇠는 text·tag·of·${LOOKS.join('·')} 뿐이다`
	),
	v.rawCheck(({ dataset, addIssue }) => {
		if (!dataset.typed) return;
		const item = dataset.value;
		for (const found of placeIssues(item)) addIssue(found);
		if (LOOKS.every((key) => item[key] === undefined)) addIssue({ message: `덧씌울 값이 없다. ${LOOKS.join('·')} 가운데 하나 이상을 적거나 항목을 지운다` });
	})
);

const LIST = `adjust 는 요소마다 덧씌운 값의 배열이고 ${MAX_ITEMS}개까지 적는다. 덧씌운 값이 없으면 열쇠를 지운다`;
/** 구간의 adjust */
const AdjustShape = v.pipe(
	v.array(ItemShape, LIST),
	v.minLength(1, LIST),
	v.maxLength(MAX_ITEMS, LIST),
	v.rawCheck(({ dataset, addIssue }) => {
		if (!dataset.typed) return;
		const seen = new Set<string>();
		dataset.value.forEach((item, index) => {
			const place = JSON.stringify([item.at, item.text ?? null]);
			if (seen.has(place)) {
				addIssue({
					message: '앞 항목과 at·text 가 모두 같다. 두 항목을 하나로 합친다',
					path: [{ type: 'array', origin: 'value', input: dataset.value, key: index, value: item }]
				});
			}
			seen.add(place);
		});
	})
);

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
const CutShape = v.strictObject({ kind: v.literal('cut') }, '바로 바꾸기(cut)에는 dur·ease·params 를 적지 않는다');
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

// ---------- 먼저 읽고 보존하는 선택 열쇠 ----------

const nonBlank = (message: string) => v.pipe(v.string(message), v.check((text) => text.trim() !== '', message));
const nonEmptyList = <T extends v.GenericSchema>(item: T, name: string) => {
	const message = `${name} 는 비지 않은 배열이다. 항목이 없으면 열쇠를 지운다`;
	return v.pipe(v.array(item, message), v.minLength(1, message));
};
const distinctIds = (rows: { id: string }[]) => new Set(rows.map(({ id }) => id)).size === rows.length;
const Names = { id: nonBlank('id 는 비지 않은 글이다'), name: nonBlank('name 은 비지 않은 글이다') };
const Sections = v.pipe(
	nonEmptyList(v.strictObject(Names, '구역에는 id와 name을 적는다'), 'sections'),
	v.check((rows) => distinctIds(rows), '같은 구역 id를 두 번 적지 않는다')
);
const SegmentRef = nonBlank('구간 id는 비지 않은 글이다');
const Runs = v.pipe(
	nonEmptyList(v.strictObject({
		...Names,
		segments: v.pipe(nonEmptyList(SegmentRef, 'segments'), v.check((ids) => new Set(ids).size === ids.length, '같은 구간을 두 번 적지 않는다'))
	}, '발표 구성에는 id와 name, segments를 적는다'), 'runs'),
	v.check((rows) => distinctIds(rows), '같은 발표 구성 id를 두 번 적지 않는다')
);
const FOOTER = '바닥글에는 text와 date 가운데 하나 이상을 비지 않은 글로 적는다';
const Footer = v.pipe(v.strictObject({ text: v.optional(nonBlank(FOOTER)), date: v.optional(nonBlank(FOOTER)) }, FOOTER), filled(FOOTER));
const PAGE = '첫 쪽 번호는 1 이상의 정수다';
const Address = v.pipe(v.string('url은 글이다'), v.check((url) => {
	const parsed = URL.parse(url);
	return url.trim() === url && parsed !== null && ['http:', 'https:'].includes(parsed.protocol);
}, '앞뒤 공백 없이 http, https 주소만 쓸 수 있다'));
const TARGET = '링크 대상에는 구간 id(segment)나 주소(url) 하나만 적는다';
const SegmentTarget = v.strictObject({ segment: SegmentRef }, TARGET);
const AddressTarget = v.strictObject({ url: Address }, TARGET);
// union으로 한꺼번에 검사하면 새 열쇠가 있는 자리와 잘못 적은 주소를 구분할 수 없다.
const Destination = v.lazy((input: unknown) => {
	if (!isObject(input)) return v.never(TARGET);
	if (!Object.hasOwn(input, 'url')) return SegmentTarget;
	return Object.hasOwn(input, 'segment') ? v.never(TARGET) : AddressTarget;
});
const Link = v.pipe(
	v.strictObject({ ...PlaceEntries, to: v.optional(Destination) }, '링크에는 자리(at)를 적고 대상(to)은 생략할 수 있다'),
	v.rawCheck(({ dataset, addIssue }) => {
		if (dataset.typed) for (const found of placeIssues(dataset.value)) addIssue(found);
	})
);
const Links = v.pipe(nonEmptyList(Link, 'links'), v.check((links) => {
	const keys = links.map(({ at, text, tag, of }) => JSON.stringify([at, text, tag, of]));
	return new Set(keys).size === keys.length;
}, '같은 자리에 링크를 두 번 적지 않는다'));

const NTH = '같은 글의 차례는 2 이상의 정수다. 첫째는 nth를 생략한다';
const FIELD = '글 칸은 /로 시작하는 JSON 포인터로 적는다';
const Mark = v.pipe(
	v.strictObject({
		at: v.pipe(v.string(FIELD), v.regex(POINTER, FIELD)), text: nonBlank('강조할 글은 비어 있거나 공백뿐일 수 없다'),
		nth: v.optional(v.pipe(v.number(NTH), v.safeInteger(NTH), v.minValue(2, NTH))),
		bold: v.optional(v.literal(true, 'bold에는 true만 적는다')), accent: v.optional(v.literal(true, 'accent에는 true만 적는다'))
	}, '강조할 글 칸과 글, 강조 방법을 적는다'),
	v.check(({ bold, accent }) => bold === true || accent === true, 'bold와 accent 가운데 하나 이상을 적는다')
);
// 글을 밖에서 고칠 수 있어 칸과 글이 지금도 있는지, 다른 강조와 겹치는지는 그릴 때만 본다.
const Marks = v.pipe(nonEmptyList(Mark, 'marks'), v.check((marks) => {
	const keys = marks.map(({ at, text, nth }) => JSON.stringify([at, text, nth]));
	return new Set(keys).size === keys.length;
}, '같은 칸의 같은 글과 차례를 두 번 적지 않는다'));

/** 모습의 열쇠. 구간이 쓰는 모습과 쓰지 않는 버전이 같은 규칙을 따른다 */
const LookEntries = {
	scene: Named(
		SceneId.parse,
		'장면 id 는 소문자·숫자 덩어리를 하이픈으로 잇는다(변형은 <원본>--<변형>). 커밋에 묶으면 뒤에 @<커밋 40자>를 붙인다'
	),
	sceneVersion: Num(SceneVersion.parse, 'sceneVersion 은 1 이상의 정수다'),
	seed: Num(Seed.parse, 'seed 는 0 이상 4294967295(2³²−1) 이하의 정수다'),
	props: FiniteObject('props 는 칸 이름을 열쇠로 둔 JSON 객체다'),
	range: v.optional(RangeShape),
	beats: v.array(BeatShape, 'beats 는 멈춤점의 배열이다. 멈춤점이 없으면 [] 로 둔다'),
	enter: v.optional(TransitionShape),
	notes: v.optional(Text('발표자 노트(notes)는 글이다')),
	source: v.optional(Named(SourceLine.parse, '출처 줄(source)은 비지 않은 글이다. 출처가 없으면 열쇠를 지운다')),
	// 구간은 쪽 틀을 끄기만 한다. 덱이 켜지 않은 쪽 틀을 구간 하나가 켜는 길은 없다
	pageFrame: v.optional(
		v.literal(false, '구간의 pageFrame 에는 false 만 적는다(이 구간에서 쪽 틀을 끈다). 쪽 틀을 켜는 것은 덱의 pageFrame 이다')
	),
	canvas: v.optional(SegmentCanvasShape),
	adjust: v.optional(AdjustShape),
	links: v.optional(Links),
	marks: v.optional(Marks)
};

// ---------- 구간의 버전 ----------

// 쓰지 않는 버전은 펴지 않는다. 덱을 여는 쪽(deck-editing 의 deck.wire.ts)과 같은 꼴을 적어 같은 자리에서 거절하는지만 본다

const TAKE_NAME = '버전의 이름(name)은 비지 않은 한 줄이다';
const TAKE_MADE = '버전을 만든 날(made)은 있는 날짜를 YYYY-MM-DD 로 적는다';
const TAKE_WHY = '버전의 메모(why)는 비지 않은 글이다. 메모가 없으면 열쇠를 지운다';
const TAKE_AT = '버전의 at 은 이 모습을 남길 때 장면 코드가 있던 커밋이고, 소문자 16진수 40자다';
const isBlank = (text: string): boolean => text.trim() === '';
const isDay = (text: string): boolean => {
	const day = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : null;
	return day !== null && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text);
};

const TakeEntries = {
	id: v.pipe(v.string('버전의 id 는 비지 않은 글이다'), v.minLength(1, '버전의 id 는 비지 않은 글이다')),
	name: v.pipe(v.string(TAKE_NAME), v.check((text) => !isBlank(text) && !/[\n\r\u2028\u2029]/.test(text), TAKE_NAME)),
	made: v.optional(v.pipe(v.string(TAKE_MADE), v.check(isDay, TAKE_MADE))),
	why: v.optional(v.pipe(v.string(TAKE_WHY), v.check((text) => !isBlank(text), TAKE_WHY))),
	pair: v.optional(v.pipe(
		v.string('짝의 이름(pair)은 비지 않은 글이다. 짝이 없으면 열쇠를 지운다'),
		v.minLength(1, '짝의 이름(pair)은 비지 않은 글이다. 짝이 없으면 열쇠를 지운다')
	))
};

const UsedTakeShape = v.strictObject(
	{ ...TakeEntries, use: v.literal(true, 'use 에는 true 만 적는다(지금 쓰는 버전). 쓰지 않는 버전은 열쇠를 지우고 모습을 적는다') },
	'쓰는 버전의 모습은 구간에 적는다. 열쇠는 id·name·made·why·pair·use 뿐이다'
);

const KeptTakeShape = v.pipe(
	v.strictObject(
		{ ...TakeEntries, ...LookEntries, at: v.optional(v.pipe(v.string(TAKE_AT), v.regex(/^[0-9a-f]{40}$/, TAKE_AT))) },
		'버전은 객체다. 쓰는 버전은 id·name·made·why·pair 와 "use": true 를, 쓰지 않는 버전은 use 대신 at 과 모습(구간의 열쇠에서 id·part·section·skip·take·takes 를 뺀 것)을 적는다'
	),
	v.rawCheck(({ dataset, addIssue }) => {
		if (!dataset.typed) return;
		const take = dataset.value;
		if (take.at === undefined || !take.scene.includes('@')) return;
		addIssue({
			message: '장면 이름이 이미 커밋에 묶여 있으면 at 을 적지 않는다',
			input: take.at, path: [{ type: 'unknown', origin: 'value', input: take, key: 'at', value: take.at }]
		});
	})
);

const TAKES = '버전(takes)은 둘 이상을 적은 배열이다. 버전을 두지 않으면 열쇠를 지운다';
const TAKE_ID = 'take 는 버전 목록이 없는 구간이 쓰는 버전의 id 이고 비지 않은 글이다. 구간의 id 와 같으면 열쇠를 지운다';
/** 구간의 takes */
const TakesShape = v.pipe(
	v.array(v.lazy((input: unknown) => (isObject(input) && Object.hasOwn(input, 'use') ? UsedTakeShape : KeptTakeShape)), TAKES),
	v.minLength(2, TAKES),
	v.rawCheck(({ dataset, addIssue }) => {
		if (!dataset.typed) return;
		const takes = dataset.value;
		const at = (index: number, key: 'id' | 'pair' | 'use', message: string): void => {
			const take = takes[index];
			addIssue({
				message, input: take, path: [
					{ type: 'array', origin: 'value', input: takes, key: index, value: take },
					{ type: 'unknown', origin: 'value', input: take, key, value: take }
				]
			});
		};
		const [used, ...others] = takes.flatMap((take, index) => ('use' in take ? [index] : []));
		if (used === undefined) addIssue({ message: '쓰는 버전이 없다. 버전 하나에만 "use": true 를 적고 그 모습은 구간에 둔다' });
		for (const index of others) at(index, 'use', '쓰는 버전은 하나다. use 를 한 버전에만 적는다');
		takes.forEach(({ id, pair }, index) => {
			const before = takes.slice(0, index);
			if (before.some((take) => take.id === id)) at(index, 'id', '앞 버전과 id 가 같다. 한 구간 안에서 버전마다 다른 id 를 쓴다');
			if (pair !== undefined && before.some((take) => take.pair === pair)) {
				at(index, 'pair', '앞 버전과 짝의 이름(pair)이 같다. 짝은 서로 다른 구간의 버전끼리 맺는다');
			}
		});
	})
);

const SegmentShape = v.pipe(
	v.strictObject(
		{
			id: Named(SegmentId.parse, '구간 id 는 비지 않은 글이다'),
			...LookEntries,
			section: v.optional(Names.id),
			skip: v.optional(v.literal(true, '구간의 skip 에는 true 만 적는다. 발표에 포함하려면 열쇠를 뺀다')),
			part: v.optional(Named(PartName.parse, 'part 는 비지 않은 글이다')),
			take: v.optional(v.pipe(v.string(TAKE_ID), v.minLength(1, TAKE_ID))),
			takes: v.optional(TakesShape)
		},
		'구간은 객체다. 열쇠는 id·scene·sceneVersion·seed·props·range·beats·enter·part·section·skip·notes·source·pageFrame·canvas·adjust·links·marks·take·takes 다'
	),
	v.rawCheck(({ dataset, addIssue }) => {
		if (!dataset.typed) return;
		const segment = dataset.value;
		const refuse = (key: 'take' | 'takes', message: string) => addIssue({
			message, input: segment[key], path: [{ type: 'unknown', origin: 'value', input: segment, key, value: segment[key] }]
		});
		if (segment.takes === undefined) {
			if (segment.take === segment.id) refuse('take', TAKE_ID);
			return;
		}
		if (segment.part !== undefined) refuse('takes', '이어진 구간(part)에는 버전(takes)을 적지 않는다. 이어진 것을 풀거나 버전을 지운다');
		if (segment.take !== undefined) refuse('take', '버전 목록(takes)이 있으면 take 를 적지 않는다. 쓰는 버전은 목록의 "use": true 가 정한다');
	})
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
		type: v.optional(TypeShape),
		language: v.optional(v.picklist(['ko', 'en', 'mixed'], '덱의 언어는 ko, en, mixed 가운데 하나다')),
		sections: v.optional(Sections),
		runs: v.optional(Runs),
		footer: v.optional(Footer),
		firstPage: v.optional(v.pipe(v.number(PAGE), v.safeInteger(PAGE), v.minValue(1, PAGE))),
		segments: v.array(SegmentShape, 'segments 는 구간의 배열이다. 구간이 없으면 [] 로 둔다')
	},
	'덱은 객체다. 열쇠는 v·id·title·canvas·theme·derivedFrom·pageFrame·type·language·sections·runs·footer·firstPage·segments 다'
);

export type ReadDeckJson = v.InferOutput<typeof DeckShape>;
type ReadSegmentJson = ReadDeckJson['segments'][number];

/** valibot 이 찾은 것을 deck-shape 로 옮긴다. 없는 열쇠와 모르는 열쇠는 그 자리를 가리켜 따로 말한다 */
const shapeIssue = (found: v.BaseIssue<unknown>): Issue => {
	const steps = (found.path ?? []).map((item) => (typeof item.key === 'string' || typeof item.key === 'number' ? item.key : String(item.key)));
	const last = steps[steps.length - 1];
	if (found.type === 'strict_object' && found.expected === 'never') return issue('deck-shape', steps, `지원하지 않는 항목(${String(last)})입니다. 허브를 업데이트한 뒤 다시 여세요.`);
	if (found.input === undefined && last !== undefined) return issue('deck-shape', steps, `꼭 적는 열쇠가 없다: ${String(last)}`);
	return issue('deck-shape', steps, found.message);
};

// ---------- 멈춤점의 차례와 range ----------

/** 멈춤점은 range[0] 보다 크고 range[1] 이하이며, 앞 멈춤점보다 크다. 정지 자리가 겹치거나 거꾸로 가지 않게 한다 */
const lookBeatIssues = (look: Pick<ReadSegmentJson, 'range' | 'beats'>, place: readonly (string | number)[]): Issue[] => {
	const [start, end] = look.range ?? [0, 1];
	return look.beats.flatMap((beat, b): Issue[] => {
		const at = [...place, 'beats', b];
		const previous = look.beats[b - 1];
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

const beatIssues = (segment: ReadSegmentJson, index: number): Issue[] => [
	...lookBeatIssues(segment, ['segments', index]),
	...(segment.takes ?? []).flatMap((take, at) => ('use' in take ? [] : lookBeatIssues(take, ['segments', index, 'takes', at])))
];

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

const frameOf = (raw: ReadSegmentJson) => {
	if (raw.pageFrame === false) return new HidesFrame();
	const source = optional(raw.source, SourceLine.parse);
	if (!raw.skip) return new FollowsDeckFrame(source);
	return new SourceOnly(source);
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
		frameOf(raw),
		optional(raw.canvas, Overlaid.parse),
		(raw.adjust ?? []).map((item) => must(Overlaid.parse(item))),
		(raw.links ?? []).map((item) => must(Overlaid.parse(item))),
		raw.marks?.map(({ at, text, nth, bold, accent }) => new TextMark(at, text, nth ?? 1, (bold ? 1 : 0) | (accent ? 2 : 0)))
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
	const footer = deck.footer && [deck.footer.text, deck.footer.date].filter(Boolean).join(' · ');
	return new Deck(
		must(Canvas.parse(deck.canvas.w, deck.canvas.h)),
		must(ThemeId.parse(deck.theme)),
		// 적지 않은 pageFrame 은 false 와 같다
		deck.pageFrame === true ? new FrameOn(optional(footer, SourceLine.parse)) : new FrameOff(),
		optional(deck.type, Overlaid.parse),
		must(PageNumber.parse(deck.firstPage ?? 1)),
		deck.segments.map(segmentOf)
	);
}

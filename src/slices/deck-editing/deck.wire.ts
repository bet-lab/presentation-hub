// 경계. 덱 파일의 글을 읽어 판을 옮기고, 지금 판의 꼴을 보고, 도메인 값으로 바꿔 검사한다.
// 찾은 것은 규칙 이름, 파일 안의 자리(JSON 포인터), 덱을 쓰는 사람이 고칠 수 있는 한국어 글로 돌려준다.
// 파일 꼴의 타입(DeckJson)은 format.wire.ts 가 적고, 여기 schema 가 낸 값이 그 타입에 맞는지는 덱 목록의 포트 대입과 계약 시험이 본다.
import * as v from 'valibot';
import { Entry, Revision } from './edit.model.ts';
import { Fields } from './edit.values.ts';
import { checkDeck } from './check.decide.ts';
import {
	CommitName,
	DeckId,
	DeckTitle,
	EaseName,
	InvalidValue,
	PartName,
	SceneId,
	SegmentId,
	SourceLine,
	ThemeId,
	TransitionName
} from './deck-id.values.ts';
import {
	AutoBeat,
	Continue,
	Crossfade,
	Cut,
	Deck,
	Fade,
	KeptShape,
	KeptTake,
	ManualBeat,
	Morph,
	Move,
	PartSegment,
	Push,
	Redrawn,
	SegmentBody,
	StandaloneSegment,
	UnknownTransition,
	Unset,
	UsedTake,
	Zoom,
	type Beat,
	type Segment,
	type Transition,
	type UpgradeSteps
} from './deck.model.ts';
import {
	AdjustedFieldMissing,
	BeatAtRangeStart,
	BeatOrder,
	BeatOutOfRange,
	DeckAccepted,
	DeckRejected,
	DeckVersionNewer,
	DuplicateSegmentId,
	KeptFieldsDiffer,
	KeptLook,
	MissingProp,
	NoUpgradePath,
	PartAdjustDiffers,
	PartCanvasDiffers,
	SceneVersionNewer,
	UnknownProp,
	UnknownScene,
	WrongPropValue,
	type DeckError,
	type DeckWarning,
	type LookPlace
} from './issue.model.ts';
import { Adjustments, Annotations } from './overlay.values.ts';
import { Canvas, Millis, Progress, ProgressRange, Seed, type Position } from './progress.values.ts';
import { Choices, FieldName, NumberBounds, isJsonObject, MAX_NESTING, Props, scanValue, TransitionParams, type JsonObject, type JsonValue, type PropPath } from './props.values.ts';
import { CanContinue, CannotContinue, BeatField, BooleanField, VariantField, ColorField, ListField, MediaField, NumberField, SelectField, TextField, DeclaredField, SceneMeta, SceneMetas, VariantCase, type Field } from './scene-meta.model.ts';
import { DECK_UPGRADES, upgradeDeck } from './upgrade.decide.ts';
import { DeckDocument, DeckVersion, SceneVersion } from './version.values.ts';

// ---------- 나가는 꼴 ----------

/** 덱에서 찾은 것 하나. path 는 파일 안의 자리(JSON 포인터, 문서 전체는 "")다. 덱 목록의 꼴(DeckListJson)은 list.wire.ts 가 적는다 */
export type DeckIssueJson = { rule: string; path: string; message: string };

// ---------- JSON 포인터 ----------

// RFC 6901: ~ 는 ~0, / 는 ~1
const pointer = (steps: readonly (string | number)[]): string =>
	steps.map((step) => `/${String(step).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');

const issue = (rule: string, steps: readonly (string | number)[], message: string): DeckIssueJson => ({
	rule,
	path: pointer(steps),
	message
});

// ---------- 덧씌운 값의 꼴 ----------

// 테마 위에 덧씌운 값: 덱 전체 글자(type), 구간을 만든 비율(canvas), 요소마다의 값(adjust). timeline 의 deck.wire.ts도 같은 꼴을 적는다.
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
const ObjectJson = (message: string) =>
	v.pipe(
		v.custom<JsonObject>(isJsonObject, message),
		v.rawCheck<JsonObject>(({ dataset, addIssue }) => {
			if (!isJsonObject(dataset.value)) return;
			for (const found of valueIssues(dataset.value)) addIssue(found);
		})
	);

const EaseShape = Named(EaseName.parse, '이징 이름(ease)은 비지 않은 글이다');
const DurShape = Num(Millis.parse, '길이(ms)는 0 이상 9007199254740991(Number.MAX_SAFE_INTEGER) 이하의 수다');
const ParamsShape = ObjectJson('전환의 params 는 JSON 객체다');

const KNOWN_TRANSITIONS = ['fade', 'crossfade', 'push', 'zoom', 'morph', 'continue'] as const;
type KnownTransition = (typeof KNOWN_TRANSITIONS)[number];
const isKnown = (kind: unknown): kind is KnownTransition => KNOWN_TRANSITIONS.some((k) => k === kind);

const TRANSITION_OBJECT = '전환(enter)은 kind 를 가진 객체다. 그 밖의 열쇠는 dur·ease·params 뿐이다';
const CutShape = v.strictObject({ kind: v.literal('cut') }, '바로 바꾸기(cut)에는 dur·ease·params 를 적지 않는다');
const MovingShape = (kind: KnownTransition) =>
	v.strictObject(
		{ kind: v.literal(kind), dur: v.optional(DurShape), ease: v.optional(EaseShape), params: v.optional(ParamsShape) },
		TRANSITION_OBJECT
	);
// 모르는 종류는 거절하지 않고 적힌 열쇠를 모두 둔다. 모든 전환이 함께 쓰는 dur·ease·params 는 같은 꼴로 본다
// (파일 꼴의 타입 TransitionJson 이 그 셋의 타입을 약속한다)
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
// valibot 의 객체 꼴은 __proto__·constructor·prototype 열쇠를 버린다. 그래서 객체인지만 보고 함께 쓰는 넷은 따로 본 뒤
// 받은 객체를 그대로 넘긴다. 그 밖의 열쇠는 안의 수가 유한한지와 값이 너무 깊이 겹쳤는지만 본다
const UnknownShape = v.pipe(
	v.custom<UnknownTransitionJson>(isJsonObject, TRANSITION_OBJECT),
	v.rawCheck(({ dataset, addIssue }) => {
		// 객체가 아니면 앞의 꼴 검사가 그 자리를 이미 적었다
		if (!isJsonObject(dataset.value)) return;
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
	const kind = isJsonObject(input) ? input['kind'] : undefined;
	if (kind === 'cut') return CutShape;
	return isKnown(kind) ? MovingShape(kind) : UnknownShape;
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
	if (!isJsonObject(input)) return v.never(TARGET);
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
	props: ObjectJson('props 는 칸 이름을 열쇠로 둔 JSON 객체다'),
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

// timeline 의 deck.wire.ts도 같은 꼴을 적는다. 두 판독기가 같은 덱을 같은 자리에서 거절하는지는 계약 시험의 덱 모음이 본다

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
		{ ...TakeEntries, ...LookEntries, at: v.optional(Named(CommitName.parse, TAKE_AT)) },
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
/** 구간의 takes. 적힌 차례가 화면의 차례다 */
const TakesShape = v.pipe(
	v.array(v.lazy((input: unknown) => (isJsonObject(input) && Object.hasOwn(input, 'use') ? UsedTakeShape : KeptTakeShape)), TAKES),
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
// 지금 판. 판의 수는 version.values.ts 한 곳에 있다. 아래 v.literal 은 파일 꼴의 타입(DeckJson 의 v: 1)을 짓느라 수를 적으므로,
// 판을 올리는 PR 은 그 literal 과 DeckJson 을 함께 바꾼다(다르면 read.test.ts 의 판 옮기기 시험이 실패한다)
const CURRENT = DeckVersion.current().value;
const DeckShape = v.strictObject(
	{
		v: v.literal(1, `판(v)은 ${CURRENT} 이다`),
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

/** 지금 판의 덱 파일을 읽은 값. 꼴은 format.wire.ts 의 DeckJson 과 같다 */
export type ReadDeckJson = v.InferOutput<typeof DeckShape>;

export const UNSUPPORTED = '지원하지 않는 항목입니다. 허브를 업데이트한 뒤 다시 여세요.';
const unknownKey = (found: v.BaseIssue<unknown>) => found.type === 'strict_object' && found.expected === 'never';

/** valibot 이 찾은 것을 deck-shape 로 옮긴다. 없는 열쇠와 모르는 열쇠는 그 자리를 가리켜 따로 말한다 */
const shapeIssue = (found: v.BaseIssue<unknown>): DeckIssueJson => {
	const steps = (found.path ?? []).map((item) => (typeof item.key === 'string' || typeof item.key === 'number' ? item.key : String(item.key)));
	const last = steps[steps.length - 1];
	if (unknownKey(found)) return issue('deck-shape', steps, `지원하지 않는 항목(${String(last)})입니다. 허브를 업데이트한 뒤 다시 여세요.`);
	if (found.input === undefined && last !== undefined) return issue('deck-shape', steps, `꼭 적는 열쇠가 없다: ${String(last)}`);
	return issue('deck-shape', steps, found.message);
};

// ---------- 도메인 값으로 ----------

// schema 가 값 클래스의 parse 로 이미 본 값이다. 그래도 맞지 않으면 이 파일의 결함이다
const must = <T>(value: T | InvalidValue): T => {
	if (value instanceof InvalidValue) throw new Error('꼴을 본 값을 도메인 값으로 바꾸지 못했다');
	return value;
};

const optional = <T>(raw: unknown, parse: (raw: unknown) => T | InvalidValue): T | Unset =>
	raw === undefined ? new Unset() : must(parse(raw));

const transitionOf = (raw: ReadDeckJson['segments'][number]['enter']): Transition => {
	if (raw === undefined) return new Cut();
	const kind = raw.kind;
	if (kind === 'cut') return new Cut();
	if (!isKnown(kind)) return new UnknownTransition(must(TransitionName.parse(kind)));
	// 알려진 종류의 꼴은 schema 가 보았다. 열쇠를 이름으로 꺼내려고 표로 읽는다
	const entries: Record<string, unknown> = raw;
	const move = new Move(optional(entries['dur'], Millis.parse), optional(entries['ease'], EaseName.parse));
	const params = optional(entries['params'], TransitionParams.parse);
	switch (kind) {
		case 'fade':
			return new Fade(move, params);
		case 'crossfade':
			return new Crossfade(move, params);
		case 'push':
			return new Push(move, params);
		case 'zoom':
			return new Zoom(move, params);
		case 'morph':
			return new Morph(move, params);
		case 'continue':
			return new Continue(move, params);
	}
};

const beatOf = (raw: ReadDeckJson['segments'][number]['beats'][number]): Beat => {
	const at = must(Progress.parse(raw.at));
	const move = new Move(optional(raw.dur, Millis.parse), optional(raw.ease, EaseName.parse));
	return raw.auto === undefined ? new ManualBeat(at, move) : new AutoBeat(at, move, must(Millis.parse(raw.auto)));
};

const madeOf = (raw: ReadDeckJson['segments'][number]['canvas']): KeptShape | Redrawn | Unset => {
	if (raw === undefined) return new Unset();
	const canvas = must(Canvas.parse(raw.w, raw.h));
	return raw.fit === undefined ? new KeptShape(canvas) : new Redrawn(canvas);
};

type ReadLookJson = Omit<ReadDeckJson['segments'][number], 'id' | 'part' | 'section' | 'skip' | 'take' | 'takes'>;

const bodyOf = (id: SegmentId, raw: ReadLookJson): SegmentBody => {
	const range = raw.range === undefined ? ProgressRange.full() : must(ProgressRange.parse(raw.range[0], raw.range[1]));
	return new SegmentBody(
		id,
		must(SceneId.parse(raw.scene)),
		must(SceneVersion.parse(raw.sceneVersion)),
		must(Seed.parse(raw.seed)),
		must(Props.parse(raw.props)),
		range,
		raw.beats.map(beatOf),
		transitionOf(raw.enter),
		madeOf(raw.canvas),
		Adjustments.of(raw.adjust ?? []),
		new Annotations(raw.links ?? [], (raw.marks ?? []).map(({ at, text, nth, bold, accent }) =>
			({ at, text, ...(nth && { nth }), style: (bold ? 1 : 0) | (accent ? 2 : 0) })))
	);
};

const segmentOf = (raw: ReadDeckJson['segments'][number]): Segment => {
	const id = must(SegmentId.parse(raw.id));
	const body = bodyOf(id, raw);
	if (raw.part !== undefined) return new PartSegment(body, must(PartName.parse(raw.part)));
	const takes = raw.takes ?? [];
	return new StandaloneSegment(body, takes.map((take) => ('use' in take ? new UsedTake() : new KeptTake(bodyOf(id, take), optional(take.at, CommitName.parse)))));
};

const deckOf = (raw: ReadDeckJson): Deck =>
	new Deck(
		must(DeckId.parse(raw.id)),
		must(Canvas.parse(raw.canvas.w, raw.canvas.h)),
		must(ThemeId.parse(raw.theme)),
		raw.segments.map(segmentOf)
	);

/** 검사를 마친 구간과 파일 원본을 짝지어 편집기로 보낸다. */
export const revision = (raw: ReadDeckJson): Revision => {
	const deck = deckOf(raw);
	const entries = deck.segments.map((segment, index) => {
		const row = raw.segments[index];
		if (!row) throw new Error('읽은 구간과 파일의 구간 수가 다르다');
		return new Entry(segment, new Fields(row));
	});
	return new Revision(deck.id, deck.canvas, new Fields(raw), entries);
};

// ---------- 찾은 것을 JSON 으로 ----------

const segmentAt = (at: Position): (string | number)[] => ['segments', at.index];
/** 쓰지 않는 버전에서 찾은 것은 그 버전의 자리로 적는다(/segments/0/takes/1) */
const lookAt = (look: LookPlace): (string | number)[] =>
	look instanceof KeptLook ? [...segmentAt(look.segment), 'takes', look.take.index] : segmentAt(look.segment);
const beatAt = (look: LookPlace, beat: Position): (string | number)[] => [...lookAt(look), 'beats', beat.index];
const propAt = (look: LookPlace, path: PropPath): (string | number)[] => [...lookAt(look), 'props', ...path.steps];
const lookName = (look: LookPlace): string => (look instanceof KeptLook ? '버전' : '구간');

/** 값이 틀린 경로에서 허용한 선택지와 범위를 알려 준다. */
const fieldNeeds = (field: Field): string => {
	if (field instanceof BeatField) return '도착 화면(0)부터 이 구간의 마지막 멈춤점 번호까지의 정수여야 한다';
	if (field instanceof VariantField) {
		return `판별 열쇠 "${field.tag.text}" 로 갈래를 고르는 객체여야 한다. 판별값은 다음 가운데 하나다: ${field.cases.map((c) => c.name.text).join(', ')}`;
	}
	if (field instanceof TextField) return '글(문자열)이어야 한다';
	if (field instanceof BooleanField) return 'true 나 false 여야 한다';
	if (field instanceof MediaField) return 'media:<소문자 16진수 64자> 꼴의 매체 참조여야 한다';
	if (field instanceof ListField) return '배열이어야 한다';
	if (field instanceof NumberField) {
		const { min, max } = field.bounds;
		const range = [min === null ? '' : `${min} 이상`, max === null ? '' : `${max} 이하`].filter((t) => t !== '').join(' ');
		return range === '' ? '유한한 수여야 한다' : `${range}의 유한한 수여야 한다`;
	}
	if (field instanceof ColorField) return `테마 색 이름 가운데 하나여야 한다: ${field.choices.options.join(', ')}`;
	if (field instanceof SelectField) return `다음 가운데 하나여야 한다: ${field.choices.options.join(', ')}`;
	const unreachable: never = field;
	return unreachable;
};

const errorJson = (error: DeckError): DeckIssueJson => {
	if (error instanceof BeatOrder) {
		return issue('beat-order', beatAt(error.look, error.beat), '멈춤점은 앞 멈춤점보다 큰 진행도로 오름차순으로 적는다');
	}
	if (error instanceof BeatOutOfRange) {
		const { start, end } = error.range;
		return issue(
			'beat-out-of-range',
			beatAt(error.look, error.beat),
			`멈춤점이 구간의 range [${start.value}, ${end.value}] 밖이다. ${start.value} 보다 크고 ${end.value} 이하로 둔다`
		);
	}
	if (error instanceof BeatAtRangeStart) {
		return issue(
			'beat-at-range-start',
			beatAt(error.look, error.beat),
			'range[0] 과 같은 멈춤점은 도착 화면과 겹친다. 지우거나 range[0] 보다 큰 진행도로 옮긴다'
		);
	}
	if (error instanceof DuplicateSegmentId) {
		return issue(
			'duplicate-segment-id',
			[...segmentAt(error.segment), 'id'],
			`구간 id "${error.id.text}" 가 앞 구간(${pointer(segmentAt(error.first))})과 겹친다. 구간마다 다른 id 를 쓴다`
		);
	}
	if (error instanceof MissingProp) {
		return issue(
			'prop-field',
			propAt(error.look, error.path),
			`장면 ${error.scene.text} 이 선언한 칸이 props 에 없다. 선언한 칸은 모두 채운다`
		);
	}
	if (error instanceof UnknownProp) {
		return issue('prop-field', propAt(error.look, error.path), `장면 ${error.scene.text} 이 선언하지 않은 칸이다. 지우거나 이름을 고친다`);
	}
	if (error instanceof WrongPropValue) {
		return issue('prop-field', propAt(error.look, error.path), `이 칸의 값은 ${fieldNeeds(error.field)}`);
	}
	const unreachable: never = error;
	return unreachable;
};

const warningJson = (warning: DeckWarning): DeckIssueJson => {
	if (warning instanceof UnknownScene) {
		return issue(
			'unknown-scene',
			[...lookAt(warning.look), 'scene'],
			`장면 ${warning.scene.text} 이 없다. 이 ${lookName(warning.look)}은 '없는 장면'으로 그린다. 장면 id 를 고치거나 그 장면을 더한다`
		);
	}
	if (warning instanceof KeptFieldsDiffer) {
		return issue(
			'take-fields-differ',
			[...lookAt(warning.look), 'props'],
			`이 버전을 남긴 뒤에 장면 ${warning.scene.text} 의 칸이 바뀌었고, 남길 때의 장면은 이 세대에 없다. 그 장면 코드를 되찾기 전에는 이 버전을 쓸 수 없다`
		);
	}
	if (warning instanceof SceneVersionNewer) {
		const name = lookName(warning.look);
		return issue(
			'scene-version-newer',
			[...lookAt(warning.look), 'sceneVersion'],
			`${name}을 만든 장면 판(${warning.found.value})이 지금 장면 ${warning.scene.text} 의 판(${warning.current.value})보다 새것이다. 이 ${name}만 그리지 못한다. 장면을 그 판으로 올린다`
		);
	}
	if (warning instanceof AdjustedFieldMissing) {
		return issue(
			'adjust-field-missing',
			[...lookAt(warning.look), 'adjust', warning.item.index, 'at'],
			`고친 글이나 그림이 이 ${lookName(warning.look)}에 없어 그 값이 쓰이지 않는다. 「고친 요소」에서 되돌리거나 adjust 의 at 을 고친다`
		);
	}
	if (warning instanceof PartCanvasDiffers) {
		return issue(
			'part-canvas-differs',
			[...segmentAt(warning.segment), 'canvas'],
			`같은 part "${warning.part.text}" 의 앞 구간(${pointer(segmentAt(warning.before))})과 그리는 비율이 달라 이어지는 자리에서 화면이 튄다. canvas 를 맞춘다`
		);
	}
	if (warning instanceof PartAdjustDiffers) {
		return issue(
			'part-adjust-differs',
			[...segmentAt(warning.segment), 'adjust'],
			`같은 part "${warning.part.text}" 의 앞 구간(${pointer(segmentAt(warning.before))})과 덧씌운 값이 달라 이어지는 자리에서 화면이 튄다. adjust 를 맞춘다`
		);
	}
	const unreachable: never = warning;
	return unreachable;
};

// ---------- 읽기 ----------

export type ReadDeckResult = { ok: true; deck: ReadDeckJson; warnings: DeckIssueJson[]; sourceIndices?: number[]; sourceStops?: number[]; fallbackStops?: [number, number][] } | { ok: false; errors: DeckIssueJson[]; unsupported?: true };

// 결함이 아주 많을 수 있어 인자로 펼치지 않고 배열로 받는다
const rejected = (errors: DeckIssueJson[]): ReadDeckResult => ({ ok: false, errors });

/**
 * 덱 파일의 글 하나를 읽는다. id 는 그 파일이 든 폴더의 이름이다. 판을 steps(기본은 제품의 표)로 지금 판까지 옮기고,
 * 꼴을 본 뒤 장면 메타로 검사한다. 받은 글은 바꾸지 않으며, 돌려주는 덱은 지금 판이다.
 */
export function readDeck(text: string, o: { id: string; scenes: SceneMetas; steps?: UpgradeSteps | undefined }): ReadDeckResult {
	return checkShape(readDeckShape(text, o), o.scenes);
}

export function parseDeck(json: unknown, o: { id: string; scenes: SceneMetas; steps?: UpgradeSteps | undefined }): ReadDeckResult {
	return checkShape(parseDeckShape(json, o), o.scenes);
}

/** 요청 대상을 읽을 때는 장면 코드를 실행하지 않고 판과 덱의 꼴, 폴더 id까지 확인한다. */
export function readDeckShape(text: string, o: { id: string; steps?: UpgradeSteps | undefined }): ReadDeckResult {
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch (error) {
		const reason = error instanceof SyntaxError ? error.message : '';
		return rejected([issue('deck-shape', [], `JSON 으로 읽을 수 없다. ${reason}`.trim())]);
	}
	return parseDeckShape(json, o);
}

function parseDeckShape(json: unknown, o: { id: string; steps?: UpgradeSteps | undefined }): ReadDeckResult {
	if (!isJsonObject(json)) return rejected([issue('deck-shape', [], '덱 파일은 JSON 객체 하나다')]);
	const doc = DeckDocument.parse(json);
	if (doc instanceof InvalidValue) return rejected([issue('deck-shape', ['v'], `판(v)은 0 이상의 정수다. 지금 판은 ${CURRENT} 이다`)]);
	const upgraded = upgradeDeck(doc, o.steps ?? DECK_UPGRADES);
	if (upgraded instanceof DeckVersionNewer) {
		return rejected([
			issue(
				'deck-version-newer',
				['v'],
				`덱 판 ${upgraded.found.value} 은 이 허브가 읽는 판(${upgraded.supported.value})보다 새것이다. 허브를 올린 뒤 연다`
			)
		]);
	}
	if (upgraded instanceof NoUpgradePath) {
		return rejected([issue('deck-shape', ['v'], `덱 판 ${upgraded.from.value} 을 옮기는 법이 없다. 지금 판은 ${CURRENT} 이다`)]);
	}
	const parsed = v.safeParse(DeckShape, upgraded.json);
	if (!parsed.success) {
		const errors = parsed.issues.map(shapeIssue);
		return parsed.issues.some(unknownKey) ? { ok: false, unsupported: true, errors } : rejected(errors);
	}
	if (parsed.output.id !== o.id) {
		return rejected([issue('deck-shape', ['id'], `덱 id "${parsed.output.id}" 가 폴더 이름 "${o.id}" 와 다르다. 둘을 같게 둔다`)]);
	}
	return { ok: true, deck: parsed.output, warnings: [] };
}

function checkShape(shape: ReadDeckResult, scenes: SceneMetas): ReadDeckResult {
	if (!shape.ok) return shape;
	const checked = checkDeck(deckOf(shape.deck), scenes);
	if (checked instanceof DeckRejected) return rejected(checked.errors.map(errorJson));
	if (checked instanceof DeckAccepted) return { ok: true, deck: shape.deck, warnings: checked.warnings.map(warningJson) };
	const unreachable: never = checked;
	return unreachable;
}

/** 덱 id 꼴이면 null, 아니면 invalid-deck-id */
export function deckIdIssue(id: string): DeckIssueJson | null {
	return DeckId.parse(id) instanceof InvalidValue
		? issue('invalid-deck-id', [], `덱 id 꼴이 아니다: ${JSON.stringify(id)}. ${DECK_ID}`)
		: null;
}

// ---------- 같은 세대의 장면 메타 ----------

const NonEmpty = v.pipe(v.string(), v.minLength(1));
const Finite = v.pipe(v.number(), v.finite());
const Options = v.array(NonEmpty);

// 칸 이름을 열쇠로 둔 표. valibot 의 record 는 __proto__ 같은 열쇠를 버리므로 객체인지만 보고 항목은 하나씩 읽는다
const Table = v.custom<Record<string, unknown>>((input) => typeof input === 'object' && input !== null && !Array.isArray(input));

// 열쇠는 적힌 것만 받는다. 모르는 열쇠가 있으면 만든 쪽과 읽는 쪽의 판이 어긋난 것이다
type FieldShapeOut =
	| { kind: 'text'; label: string; description: string | null; emphasis?: true }
	| { kind: 'media'; label: string; description: string | null; pixels: boolean }
	| { kind: 'list'; description: string | null; item: FieldShapeOut }
	| { kind: 'beat'; label: string; description: string | null }
	| { kind: 'variant'; label: string; description: string | null; tag: string; cases: Record<string, Record<string, FieldShapeOut>> }
	| {
		kind: 'number'; label: string; description: string | null; unit: string | null;
		min: number | null; max: number | null; step: number | null;
	}
	| { kind: 'boolean'; label: string; description: string | null }
	| { kind: 'color' | 'select'; label: string; description: string | null; options: string[] };

// record 는 constructor·prototype 열쇠를 잃을 수 있다. 표의 제 열쇠를 그대로 읽고 안쪽 선언도 엄격하게 본다.
const Cases = v.custom<Record<string, Record<string, FieldShapeOut>>>((raw) =>
	v.is(Table, raw) && Object.keys(raw).length > 0 &&
	Object.entries(raw).every(([key, fields]) =>
		key !== '' && key !== '__proto__' && v.is(Table, fields) &&
		Object.entries(fields).every(([name, field]) => name !== '__proto__' && v.is(FieldShape, field))
	)
);

// 적지 않은 설명과 단위는 null 이다
const Words = v.nullable(NonEmpty);

const FieldShape: v.GenericSchema<FieldShapeOut> = v.variant('kind', [
	v.strictObject({ kind: v.literal('text'), label: NonEmpty, description: Words, emphasis: v.exactOptional(v.literal(true)) }),
	v.strictObject({ kind: v.literal('media'), label: NonEmpty, description: Words, pixels: v.boolean() }),
	v.strictObject({ kind: v.literal('list'), description: Words, item: v.lazy(() => FieldShape) }),
	v.strictObject({ kind: v.literal('beat'), label: NonEmpty, description: Words }),
	v.strictObject({ kind: v.literal('boolean'), label: NonEmpty, description: Words }),
	v.pipe(
		v.strictObject({ kind: v.literal('variant'), label: NonEmpty, description: Words, tag: NonEmpty, cases: Cases }),
		v.check(({ tag, cases }) => tag !== '__proto__' && Object.values(cases).every((fields) => !Object.hasOwn(fields, tag)))
	),
	v.strictObject({
		kind: v.literal('number'),
		label: NonEmpty,
		description: Words,
		unit: Words,
		min: v.nullable(Finite),
		max: v.nullable(Finite),
		step: v.nullable(v.pipe(Finite, v.gtValue(0)))
	}),
	v.strictObject({ kind: v.picklist(['color', 'select']), label: NonEmpty, description: Words, options: Options })
]);

const SceneMetaShape = v.strictObject({
	id: v.string(),
	version: v.number(),
	name: NonEmpty,
	kind: v.picklist(['continuous', 'slide']),
	fields: Table,
	anchors: v.array(NonEmpty),
	beats: v.nullable(v.array(Finite)),
	beatDur: v.pipe(Finite, v.gtValue(0), v.maxValue(Number.MAX_SAFE_INTEGER)),
	continuable: v.boolean(),
	variantOf: v.nullable(NonEmpty)
});

const ListShape = v.strictObject({ scenes: v.array(SceneMetaShape) });

const bad = (what: string): Error => new Error(`장면 메타 목록의 꼴이 맞지 않는다: ${what}`);

const mustMeta = <T>(value: T | InvalidValue, what: string): T => {
	if (value instanceof InvalidValue) throw bad(what);
	return value;
};

/** 엄격한 꼴을 통과한 선언을 읽는다. 갈래 안의 수 범위와 선택지도 같은 규칙으로 확인한다. */
const fieldOf = (raw: FieldShapeOut): Field => {
	switch (raw.kind) {
		case 'text':
			return new TextField();
		case 'media':
			return new MediaField();
		case 'beat':
			return new BeatField();
		case 'boolean':
			return new BooleanField();
		case 'variant':
			return new VariantField(
				FieldName.of(raw.tag),
				new SelectField(mustMeta(Choices.parse(Object.keys(raw.cases)), '갈래가 비었다')),
				Object.entries(raw.cases).map(([key, fields]) =>
					new VariantCase(FieldName.of(key), Object.entries(fields).map(([name, field]) =>
						new DeclaredField(FieldName.of(name), fieldOf(field))
					))
				)
			);
		case 'list':
			return new ListField(fieldOf(raw.item));
		case 'number':
			return new NumberField(mustMeta(NumberBounds.parse(raw.min, raw.max), 'number 칸의 min 이 max 보다 크다'));
		case 'color':
			return new ColorField(mustMeta(Choices.parse(raw.options), 'color 칸의 options 가 비었거나 겹친다'));
		case 'select':
			return new SelectField(mustMeta(Choices.parse(raw.options), 'select 칸의 options 가 비었거나 겹친다'));
	}
};

const declaredFields = (table: Record<string, unknown>): DeclaredField[] =>
	Object.entries(table).map(([name, raw]) => {
		const field = v.safeParse(FieldShape, raw);
		if (!field.success) throw bad(`칸 ${JSON.stringify(name)}`);
		return new DeclaredField(FieldName.of(name), fieldOf(field.output));
	});

/**
 * 장면 메타 목록을 읽는다. 목록은 빌더가 이미 엄격하게 검사한 것을 배선이 넘기므로, 꼴이 맞지 않으면
 * 사용자의 덱이 아니라 배선이나 판의 결함이다. 그래서 거절 값이 아니라 던진다.
 */
export function readSceneMetas(data: unknown): SceneMetas {
	const list = v.safeParse(ListShape, data);
	if (!list.success) throw bad(list.issues.map((i) => v.getDotPath(i) ?? '(목록)').join(', '));
	const scenes = list.output.scenes.map(
		(raw) =>
			new SceneMeta(
				mustMeta(SceneId.parse(raw.id), `장면 id ${JSON.stringify(raw.id)}`),
				mustMeta(SceneVersion.parse(raw.version), `장면 ${raw.id} 의 판`),
				declaredFields(raw.fields),
				raw.continuable ? new CanContinue() : new CannotContinue(),
				(raw.beats ?? []).map((at) => mustMeta(Progress.parse(at), '기본 멈춤점이 범위를 벗어났다'))
			)
	);
	if (new Set(scenes.map((s) => s.id.text)).size !== scenes.length) throw bad('같은 장면 id 가 두 번 있다');
	return new SceneMetas(scenes);
}

/** 파일, 저장 요청과 편집 결과는 같은 판 옮기기·꼴·도메인 검사를 거친다. */
export type OpenDeckJson = ReadDeckResult;

/** 목록 전체를 열 때도 파일을 찾기 전에 장면 메타를 한 번만 읽는다. */
export function readerFor(scenes: unknown) {
	const metas = readSceneMetas(scenes);
	return (deck: { id: string; text: string }): OpenDeckJson => readDeck(deck.text, { id: deck.id, scenes: metas });
}

export function openDeckText(deck: { id: string; text: string }, scenes: unknown): OpenDeckJson {
	return readerFor(scenes)(deck);
}

/** 쓰지 않는 버전을 뗀 덱의 글 */
function usedOnly(text: string): string {
	let deck: unknown;
	try {
		deck = JSON.parse(text);
	} catch {
		// 읽을 수 없는 글은 판독기가 까닭을 말한다
		return text;
	}
	if (!isJsonObject(deck) || !Array.isArray(deck.segments)) return text;
	const segments: unknown[] = deck.segments;
	// 버전이 없으면 원문을 그대로 읽는다. 다시 쓰면 유한하지 않은 수가 null 로 바뀌어 거절되지 않는다
	if (!segments.some((row) => isJsonObject(row) && Object.hasOwn(row, 'takes'))) return text;
	return JSON.stringify({ ...deck, segments: segments.map((row) => (isJsonObject(row) ? { ...row, takes: undefined } : row)) });
}

/**
 * 지난 판을 버전까지 지금의 장면 선언으로 연다. 되돌려 저장할 덱이라 버전을 떼지 않는다. 그 뒤에 칸이 바뀌어 읽을 수 없는 구간은 빼고 그 id를 준다. id를 적지 않은 구간은 빈 글이다.
 * 구간 밖의 잘못은 그대로 알린다. read가 null을 주면 이 덱의 판이 아니다.
 */
export async function openDeckVersion(deck: { id: string; read(): Promise<string | null> }, scenes: unknown) {
	const open = readerFor(scenes);
	const wrong = deckIdIssue(deck.id);
	let text = wrong ? null : await deck.read();
	const dropped: string[] = [];
	while (text !== null) {
		const opened = open({ id: deck.id, text });
		const errors = opened.ok ? [] : opened.errors;
		// 새 판의 구간을 옛 장면의 잘못으로 보아 빼 버리지 않는다.
		if (!opened.ok && opened.unsupported) return { opened, dropped };
		const bad = new Set(errors.flatMap(({ path }) => /^\/segments\/(\d+)/.exec(path)?.[1] ?? []).map(Number));
		if (!bad.size) return { opened, dropped };
		const raw: { segments: unknown[] } = JSON.parse(text);
		for (const at of [...bad].sort((a, b) => a - b)) {
			const segment = raw.segments[at];
			dropped.push(isJsonObject(segment) && typeof segment.id === 'string' ? segment.id : '');
		}
		// 하나를 빼면 남은 구간을 처음으로 끝까지 검사하므로 거듭 연다.
		text = JSON.stringify({ ...raw, segments: raw.segments.filter((_, at) => !bad.has(at)) });
	}
	return { opened: rejected([wrong ?? issue('deck-not-found', [], '이 덱의 이력에 없는 판이다')]), dropped };
}

/**
 * 그려서 보일 지난 판. 쓰지 않는 버전을 읽기 전에 떼므로, 그 버전의 잘못으로 구간이 통째로 빠지지 않고 경고에도 버전의 글이 남지 않는다
 */
export const openUsedVersion = (deck: { id: string; read(): Promise<string | null> }, scenes: unknown) => openDeckVersion({
	id: deck.id,
	read: async () => {
		const text = await deck.read();
		return text === null ? null : usedOnly(text);
	}
}, scenes);

export function validateDeck(raw: unknown, o: { id: string; scenes: unknown }): OpenDeckJson {
	return parseDeck(raw, { id: o.id, scenes: readSceneMetas(o.scenes) });
}

/** 장면의 현재 판으로 한 구간을 열어 실제 덱과 같은 재귀 검사·오류 위치를 쓴다. */
export function checkPreview(scene: { id: string; version: number; [key: string]: JsonValue }, props: JsonValue, beats: number[]): string | null {
	const id = 'preview';
	const segment = { id, scene: scene.id, sceneVersion: scene.version, seed: 0, props, beats: beats.map((at) => ({ at })) };
	const deck = { v: 1, id, title: id, theme: 'default', canvas: { w: 1280, h: 720 }, segments: [segment] };
	const result = parseDeck(deck, { id, scenes: readSceneMetas({ scenes: [scene] }) });
	const issue = result.ok ? result.warnings[0] : result.errors[0];
	return issue ? `${issue.path.replace(/^\/segments\/0\//, '')} ${issue.message}` : null;
}

/** 목록에서 원본과 가리도록 사본의 제목 뒤에 「사본」을 붙이고, 이미 붙었으면 번호를 올린다. */
function copyTitle(title: string) {
	const [, name, number = '1'] = /^(.*) 사본(?: (\d+))?$/s.exec(title) ?? [];
	return name === undefined ? title + ' 사본' : name + ' 사본 ' + (Number(number) + 1);
}

/** 폴더 복사와 중복 확인은 쓰기 큐가 맡는다. 복제본은 항상 바로 앞 원본을 가리킨다. */
export function duplicateDeck(source: { id: string }, newId: string, scenes: unknown): OpenDeckJson {
	if (source.id === newId) return rejected([issue('duplicate-deck-id', ['id'], '복제할 덱에는 원본과 다른 id를 쓴다')]);
	const metas = readSceneMetas(scenes);
	const original = parseDeck(source, { id: source.id, scenes: metas });
	if (!original.ok) return original;
	const copy = { ...structuredClone(original.deck), id: newId, title: copyTitle(original.deck.title), derivedFrom: source.id };
	return parseDeck(copy, { id: newId, scenes: metas });
}

// 경계. 덱 파일의 글을 읽어 판을 옮기고, 지금 판의 꼴을 보고, 도메인 값으로 바꿔 검사한다.
// 찾은 것은 규칙 이름, 파일 안의 자리(JSON 포인터), 덱을 쓰는 사람이 고칠 수 있는 한국어 글로 돌려준다.
// 파일 꼴의 타입(DeckJson)은 format.wire.ts 가 적고, 여기 schema 가 낸 값이 그 타입에 맞는지는 read.server.ts 의
// 대입과 단위 시험이 본다.
import * as v from 'valibot';
import { checkDeck } from './check.decide.ts';
import {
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
	ManualBeat,
	Morph,
	Move,
	PartSegment,
	Push,
	SegmentBody,
	StandaloneSegment,
	UnknownTransition,
	Unset,
	Zoom,
	type Beat,
	type Segment,
	type Transition,
	type UpgradeSteps
} from './deck.model.ts';
import {
	BeatAtRangeStart,
	BeatOrder,
	BeatOutOfRange,
	DeckAccepted,
	DeckRejected,
	DeckVersionNewer,
	DuplicateSegmentId,
	MissingProp,
	NoUpgradePath,
	SceneVersionNewer,
	UnknownProp,
	UnknownScene,
	WrongPropValue,
	type DeckError,
	type DeckWarning
} from './issue.model.ts';
import { Canvas, Millis, Progress, ProgressRange, Seed, type Position } from './progress.values.ts';
import { isJsonObject, MAX_NESTING, Props, scanValue, TransitionParams, type JsonObject, type JsonValue, type PropPath } from './props.values.ts';
import { BeatField, VariantField, ColorField, ListField, MediaField, NumberField, SelectField, TextField, type Field, type SceneMetas } from './scene-meta.model.ts';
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
const CutShape = v.strictObject({ kind: v.literal('cut') }, '자르기(cut)에는 dur·ease·params 를 적지 않는다');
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

const SegmentShape = v.strictObject(
	{
		id: Named(SegmentId.parse, '구간 id 는 비지 않은 글이다'),
		scene: Named(SceneId.parse, '장면 id 는 소문자·숫자 덩어리를 하이픈으로 잇는다(변형은 <원본>--<변형>)'),
		sceneVersion: Num(SceneVersion.parse, 'sceneVersion 은 1 이상의 정수다'),
		seed: Num(Seed.parse, 'seed 는 0 이상 4294967295(2³²−1) 이하의 정수다'),
		props: ObjectJson('props 는 칸 이름을 열쇠로 둔 JSON 객체다'),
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
		segments: v.array(SegmentShape, 'segments 는 구간의 배열이다. 구간이 없으면 [] 로 둔다')
	},
	'덱은 객체다. 열쇠는 v·id·title·canvas·theme·derivedFrom·pageFrame·segments 다'
);

/** 지금 판의 덱 파일을 읽은 값. 꼴은 format.wire.ts 의 DeckJson 과 같다 */
export type ReadDeckJson = v.InferOutput<typeof DeckShape>;

/** valibot 이 찾은 것을 deck-shape 로 옮긴다. 없는 열쇠와 모르는 열쇠는 그 자리를 가리켜 따로 말한다 */
const shapeIssue = (found: v.BaseIssue<unknown>): DeckIssueJson => {
	const steps = (found.path ?? []).map((item) => (typeof item.key === 'string' || typeof item.key === 'number' ? item.key : String(item.key)));
	const last = steps[steps.length - 1];
	if (found.expected === 'never') return issue('deck-shape', steps, `모르는 열쇠다: ${String(last)}. ${found.message}`);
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

const segmentOf = (raw: ReadDeckJson['segments'][number]): Segment => {
	const range = raw.range === undefined ? ProgressRange.full() : must(ProgressRange.parse(raw.range[0], raw.range[1]));
	const body = new SegmentBody(
		must(SegmentId.parse(raw.id)),
		must(SceneId.parse(raw.scene)),
		must(SceneVersion.parse(raw.sceneVersion)),
		must(Seed.parse(raw.seed)),
		must(Props.parse(raw.props)),
		range,
		raw.beats.map(beatOf),
		transitionOf(raw.enter)
	);
	return raw.part === undefined ? new StandaloneSegment(body) : new PartSegment(body, must(PartName.parse(raw.part)));
};

const deckOf = (raw: ReadDeckJson): Deck =>
	new Deck(
		must(DeckId.parse(raw.id)),
		must(Canvas.parse(raw.canvas.w, raw.canvas.h)),
		must(ThemeId.parse(raw.theme)),
		raw.segments.map(segmentOf)
	);

// ---------- 찾은 것을 JSON 으로 ----------

const segmentAt = (at: Position): (string | number)[] => ['segments', at.index];
const beatAt = (segment: Position, beat: Position): (string | number)[] => [...segmentAt(segment), 'beats', beat.index];
const propAt = (segment: Position, path: PropPath): (string | number)[] => [...segmentAt(segment), 'props', ...path.steps];

/** 값이 틀린 경로에서 허용한 선택지와 범위를 알려 준다. */
const fieldNeeds = (field: Field): string => {
	if (field instanceof BeatField) return '도착 화면(0)부터 이 구간의 마지막 멈춤점 번호까지의 정수여야 한다';
	if (field instanceof VariantField) {
		return `판별 열쇠 "${field.tag.text}" 로 갈래를 고르는 객체여야 한다. 판별값은 다음 가운데 하나다: ${field.cases.map((c) => c.name.text).join(', ')}`;
	}
	if (field instanceof TextField) return '글(문자열)이어야 한다';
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
		return issue('beat-order', beatAt(error.segment, error.beat), '멈춤점은 앞 멈춤점보다 큰 진행도로 오름차순으로 적는다');
	}
	if (error instanceof BeatOutOfRange) {
		const { start, end } = error.range;
		return issue(
			'beat-out-of-range',
			beatAt(error.segment, error.beat),
			`멈춤점이 구간의 range [${start.value}, ${end.value}] 밖이다. ${start.value} 보다 크고 ${end.value} 이하로 둔다`
		);
	}
	if (error instanceof BeatAtRangeStart) {
		return issue(
			'beat-at-range-start',
			beatAt(error.segment, error.beat),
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
			propAt(error.segment, error.path),
			`장면 ${error.scene.text} 이 선언한 칸이 props 에 없다. 선언한 칸은 모두 채운다`
		);
	}
	if (error instanceof UnknownProp) {
		return issue('prop-field', propAt(error.segment, error.path), `장면 ${error.scene.text} 이 선언하지 않은 칸이다. 지우거나 이름을 고친다`);
	}
	if (error instanceof WrongPropValue) {
		return issue('prop-field', propAt(error.segment, error.path), `이 칸의 값은 ${fieldNeeds(error.field)}`);
	}
	const unreachable: never = error;
	return unreachable;
};

const warningJson = (warning: DeckWarning): DeckIssueJson => {
	if (warning instanceof UnknownScene) {
		return issue(
			'unknown-scene',
			[...segmentAt(warning.segment), 'scene'],
			`장면 ${warning.scene.text} 이 없다. 이 구간은 '없는 장면'으로 그린다. 장면 id 를 고치거나 그 장면을 더한다`
		);
	}
	if (warning instanceof SceneVersionNewer) {
		return issue(
			'scene-version-newer',
			[...segmentAt(warning.segment), 'sceneVersion'],
			`구간을 만든 장면 판(${warning.found.value})이 지금 장면 ${warning.scene.text} 의 판(${warning.current.value})보다 새것이다. 이 구간만 그리지 못한다. 장면을 그 판으로 올린다`
		);
	}
	const unreachable: never = warning;
	return unreachable;
};

// ---------- 읽기 ----------

export type ReadDeckResult = { ok: true; deck: ReadDeckJson; warnings: DeckIssueJson[] } | { ok: false; errors: DeckIssueJson[] };

// 결함이 아주 많을 수 있어 인자로 펼치지 않고 배열로 받는다
const rejected = (errors: DeckIssueJson[]): ReadDeckResult => ({ ok: false, errors });

/**
 * 덱 파일의 글 하나를 읽는다. id 는 그 파일이 든 폴더의 이름이다. 판을 steps(기본은 제품의 표)로 지금 판까지 옮기고,
 * 꼴을 본 뒤 장면 메타로 검사한다. 받은 글은 바꾸지 않으며, 돌려주는 덱은 지금 판이다.
 */
export function readDeck(text: string, o: { id: string; scenes: SceneMetas; steps?: UpgradeSteps | undefined }): ReadDeckResult {
	const shape = readDeckShape(text, o);
	if (!shape.ok) return shape;
	const checked = checkDeck(deckOf(shape.deck), o.scenes);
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

/** 그 id 의 덱 파일이 없다 */
export function deckNotFound(id: string): DeckIssueJson {
	return issue('deck-not-found', [], `덱 파일이 없다: decks/${id}/deck.json`);
}

/** 그 id 의 덱 파일을 읽지 못했다(권한, 파일 자리의 폴더 등). 글에는 내용 폴더 안의 자리와 오류 코드만 싣는다 */
export function deckUnreadable(id: string, code: string): DeckIssueJson {
	return issue('deck-unreadable', [], `덱 파일을 읽지 못했다: decks/${id}/deck.json (${code}). 파일의 종류와 읽기 권한을 본다`);
}

/** 장면 코드를 실행하지 않고 같은 판의 덱 파일에서 구간·멈춤점을 읽는다. 저장 후보의 장면 검사는 readDeck이 맡는다. */
export function readDeckShape(text: string, o: { id: string; steps?: UpgradeSteps | undefined }): ReadDeckResult {
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch (error) {
		const reason = error instanceof SyntaxError ? error.message : '';
		return rejected([issue('deck-shape', [], `JSON 으로 읽을 수 없다. ${reason}`.trim())]);
	}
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
	const errors = parsed.success ? [] : parsed.issues.map(shapeIssue);
	if (parsed.success && parsed.output.id !== o.id) {
		errors.push(issue('deck-shape', ['id'], `덱 id "${parsed.output.id}" 가 폴더 이름 "${o.id}" 와 다르다. 둘을 같게 둔다`));
	}
	if (!parsed.success || errors.length > 0) return rejected(errors);
	return { ok: true, deck: parsed.output, warnings: [] };
}

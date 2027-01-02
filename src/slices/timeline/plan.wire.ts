// 경계. 펴 놓은 덱을 JSON(TimelineJson)으로 쓰고, 그 JSON 과 원시값을 받는 두 함수(moveProgress, ease)를 둔다.
// 재생과 무대는 이 JSON 만 받는다. 정지 자리의 at 은 기준 시각(초)이고 dur·autoAfter 는 ms 다.
import { DEFAULT_EASE, easeAt, progressBetween } from './ease.decide.ts';
import { bodyOf } from './pair.decide.ts';
import {
	EndDiffers,
	FoundScene,
	MissingScene,
	NoPageFrame,
	NoPart,
	NoSource,
	MissingMorphScene,
	MorphCandidates,
	NoCommonAnchor,
	NoPairNeeded,
	NoPreviousSegment,
	PageFrame,
	Paired,
	SceneDiffers,
	SceneNotContinuable,
	Unpaired,
	Unset,
	type PairWarning,
	type SegmentPlan,
	type Stop,
	type Timeline
} from './plan.model.ts';
import { Fraction, InvalidValue, Progress } from './progress.values.ts';
import { EaseName, type JsonObject, type JsonValue } from './segment.values.ts';

// ---------- 꼴 ----------

/** 정지 자리에 그릴 쪽 틀. page 는 쪽 번호(1부터, 제외한 장의 미리보기는 null)이고, 출처 줄을 적지 않은 구간은 source 가 null 이다 */
export type PageFrameJson = { page: number | null; source: string | null; footer?: string };

/**
 * 정지 자리 하나. segment 는 구간 번호(0부터), at 은 기준 시각(초), dur 는 앞 자리에서 여기까지의 이동 시간(ms)이다.
 * pageFrame 은 그 구간의 쪽 틀이고, 덱이 쪽 틀을 켜지 않았거나 구간이 껐으면 null 이다
 */
export type StopJson = {
	segment: number;
	progress: number;
	at: number;
	dur: number;
	ease: string;
	autoAfter: number | null;
	pageFrame: PageFrameJson | null;
};

/** 구간의 계획. continueFrom 은 짝이 맞는 이어 가기의 원본 구간 번호다 */
export type SegmentPlanJson = {
	id: string;
	scene: string;
	sceneFound: boolean;
	sceneVersion: number;
	seed: number;
	props: JsonValue;
	range: [number, number];
	enter: { kind: string; dur: number; ease: string; params: JsonValue | null };
	continueFrom: number | null;
	/** 바로 앞 구간과 공통으로 선언한 모핑 후보. 실제 그림은 무대가 확인한다 */
	morphCandidates: string[];
	warnings: string[];
	/** 구간을 만든 비율. 적지 않은 구간에는 없다 */
	canvas?: JsonObject;
	/** 요소마다 덧씌운 값. 적지 않은 구간에는 없다 */
	adjust?: JsonObject[];
	links?: JsonObject[];
	marks?: { at: string; text: string; nth?: number; bold?: true; accent?: true }[];
};

/** 펴 놓은 덱. 정지 자리는 덱 차례이고 번호(0부터)로 가린다 */
export type TimelineJson = {
	firstPage?: number;
	canvas: { w: 1280; h: 720 | 800 };
	theme: string;
	/** 덱 전체 글자. 적지 않은 덱에는 없다 */
	type?: JsonObject;
	segments: SegmentPlanJson[];
	stops: StopJson[];
};

// ---------- 쓰기 ----------

const warningText = (warning: PairWarning): string => {
	if (warning instanceof NoPreviousSegment) return '첫 슬라이드에는 모핑으로 이을 앞 슬라이드가 없다';
	if (warning instanceof MissingMorphScene) {
		return `컴포넌트 "${warning.scene.text}" 의 정보가 없어 모핑으로 이어지는 요소를 확인할 수 없다. 교차 전환으로 그린다`;
	}
	if (warning instanceof NoCommonAnchor) {
		return `바로 앞 슬라이드("${warning.previous.text}")와 모핑으로 이어지는 요소가 없어 교차 전환으로 그린다`;
	}
	if (warning instanceof SceneNotContinuable) {
		return `컴포넌트 "${warning.scene.text}" 는 이어 가기(continue)로 다시 들어오지 못한다(선언의 continuable 이 false). 교차 전환으로 그린다. 전환을 바꾸거나 컴포넌트가 이어 가기를 받게 한다`;
	}
	if (warning instanceof NoPart) {
		return '이어 가기(continue)의 원본이 없다. 이 슬라이드에 part 가 없어 교차 전환으로 그린다. 원본 슬라이드와 같은 part 를 적거나 전환을 바꾼다';
	}
	if (warning instanceof NoSource) {
		return `이어 가기(continue)의 원본이 없다. 이 슬라이드 앞에 part "${warning.part.text}" 의 슬라이드가 없어 교차 전환으로 그린다. part 를 맞추거나 전환을 바꾼다`;
	}
	if (warning instanceof SceneDiffers) {
		return `이어 가기의 원본 슬라이드 "${warning.source.text}" 의 컴포넌트(${warning.sourceScene.text})가 이 슬라이드의 컴포넌트(${warning.scene.text})와 달라 교차 전환으로 그린다`;
	}
	if (warning instanceof EndDiffers) {
		return `이어 가기의 원본 슬라이드 "${warning.source.text}" 의 마지막 장면의 진행도(${warning.end.value})가 이 슬라이드의 range 시작(${warning.start.value})과 달라 교차 전환으로 그린다`;
	}
	const unreachable: never = warning;
	return unreachable;
};

const pairingJson = (plan: SegmentPlan): Pick<SegmentPlanJson, 'continueFrom' | 'morphCandidates' | 'warnings'> => {
	const pairing = plan.pairing;
	if (pairing instanceof Paired) return { continueFrom: pairing.source.index, morphCandidates: [], warnings: [] };
	if (pairing instanceof Unpaired) return { continueFrom: null, morphCandidates: [], warnings: [warningText(pairing.warning)] };
	if (pairing instanceof MorphCandidates) return { continueFrom: null, morphCandidates: pairing.names.map((name) => name.text), warnings: [] };
	if (pairing instanceof NoPairNeeded) return { continueFrom: null, morphCandidates: [], warnings: [] };
	const unreachable: never = pairing;
	return unreachable;
};

const sceneFound = (plan: SegmentPlan): boolean => {
	const scene = plan.scene;
	if (scene instanceof FoundScene) return true;
	if (scene instanceof MissingScene) return false;
	const unreachable: never = scene;
	return unreachable;
};

const segmentJson = (plan: SegmentPlan): SegmentPlanJson => {
	const body = bodyOf(plan.segment);
	const enter = plan.enter;
	return {
		id: body.id.text,
		scene: body.scene.text,
		sceneFound: sceneFound(plan),
		sceneVersion: body.sceneVersion.value,
		seed: body.seed.value,
		props: body.props.json,
		range: [body.range.start.value, body.range.end.value],
		enter: {
			kind: enter.name.text,
			dur: enter.move.dur.value,
			ease: enter.move.ease.text,
			params: enter.params instanceof Unset ? null : enter.params.json
		},
		...pairingJson(plan),
		...(body.canvas instanceof Unset ? {} : { canvas: body.canvas.json }),
		...(body.marks.length && { marks: body.marks.map(({ at, text, nth, style }) => ({
			at, text, ...(nth > 1 && { nth }), ...(style & 1 && { bold: true as const }), ...(style & 2 && { accent: true as const })
		})) }),
		...(body.adjust.length === 0 ? {} : { adjust: body.adjust.map((item) => item.json) }),
		...(body.links.length === 0 ? {} : { links: body.links.map((item) => item.json) })
	};
};

const pageFrameJson = (frame: PageFrame | NoPageFrame): PageFrameJson | null => {
	if (frame instanceof NoPageFrame) return null;
	if (frame instanceof PageFrame) return {
		page: frame.page instanceof Unset ? null : frame.page.value,
		source: frame.source instanceof Unset ? null : frame.source.text,
		...(frame.footer instanceof Unset ? {} : { footer: frame.footer.text })
	};
	const unreachable: never = frame;
	return unreachable;
};

const stopJson = (stop: Stop): StopJson => ({
	segment: stop.segment.index,
	progress: stop.progress.value,
	at: stop.at.value / 1000,
	dur: stop.move.dur.value,
	ease: stop.move.ease.text,
	autoAfter: stop.wait instanceof Unset ? null : stop.wait.value,
	pageFrame: pageFrameJson(stop.pageFrame)
});

/** 펴 놓은 덱을 JSON 으로 쓴다 */
export function timelineJson(timeline: Timeline): TimelineJson {
	const { canvas, theme, typography, firstPage } = timeline.deck;
	return {
		canvas: { w: canvas.width, h: canvas.height },
		theme: theme.text,
		...(firstPage.value !== 1 && { firstPage: firstPage.value }),
		...(typography instanceof Unset ? {} : { type: typography.json }),
		segments: timeline.segments.map(segmentJson),
		stops: timeline.stops.map(stopJson)
	};
}

// ---------- 원시값을 받는 면 ----------

// 이 슬라이스가 쓴 TimelineJson 의 값이다. 맞지 않으면 부르는 쪽이 JSON 을 고친 결함이다
const must = <T>(value: T | InvalidValue, what: string): T => {
	if (value instanceof InvalidValue) throw new RangeError(what);
	return value;
};

const fractionOf = (t: number): Fraction => must(Fraction.clamp(t), `t 는 수다: ${t}`);
const easeOf = (name: string): EaseName => {
	const parsed = EaseName.parse(name);
	return parsed instanceof InvalidValue ? EaseName.of(DEFAULT_EASE) : parsed;
};

/**
 * 같은 구간 안에서 to 앞 자리에서 to 자리까지 가는 움직임이 t(0–1)만큼 지났을 때의 진행도. 곡선은 to 자리의 ease 다.
 * 구간의 첫 자리는 전환으로 들어오므로 t 와 상관없이 그 자리의 진행도다. t 는 0 과 1 사이로 자른다.
 * 없는 자리 번호와 NaN 은 부르는 쪽의 결함이라 던진다.
 */
export function moveProgress(timeline: TimelineJson, to: number, t: number): number {
	const stop = Number.isInteger(to) ? timeline.stops[to] : undefined;
	if (stop === undefined) throw new RangeError(`정지 자리 번호가 덱 밖이다: ${to}`);
	const share = fractionOf(t);
	const target = must(Progress.parse(stop.progress), `정지 자리 ${to} 의 진행도가 0–1 밖이다`);
	const before = timeline.stops[to - 1];
	if (before === undefined || before.segment !== stop.segment) return target.value;
	const from = must(Progress.parse(before.progress), `정지 자리 ${to - 1} 의 진행도가 0–1 밖이다`);
	return progressBetween(from, target, easeOf(stop.ease), share).value;
}

/** 진행 t(0~1)에서의 이징 값. t 는 0 과 1 사이로 자르고, 모르는 이름은 ease-in-out 으로 그린다. NaN 은 던진다 */
export function ease(name: string, t: number): number {
	return easeAt(easeOf(name), fractionOf(t)).value;
}

import type { LogicalCanvas, Scale } from './canvas.values.ts';
import type { AnchorName, EaseName, Fraction, PageNumber, SegmentIndex, SourceText, StackOrder, StopIndex } from './deck.values.ts';
import type { SceneName, SceneProps, SceneTime, Seed } from './scene-input.values.ts';
import type { StageInput } from './load.model.ts';
import type { Adjustment } from './overlay.model.ts';

// 무대가 띄우는 구간. 편 덱의 구간 하나와 그 구간으로 들어오는 전환, 무대가 그리는 한 장면(프레임), 그 프레임에서 구간마다 줄 입력과
// 어떻게 보일지, 그 구간 위에 그리는 쪽 틀이다.

/** 자르기로 들어온다. 겹치지 않고 바로 바뀐다 */
export class CutEnter {
	declare private readonly nominal: void;
}

/** 페이드로 들어온다. 앞 화면이 다 사라진 뒤에 나타난다 */
export class FadeEnter {
	declare private readonly nominal: void;
}

/** 교차로 들어온다. 앞 화면과 겹쳐 바뀐다 */
export class CrossfadeEnter {
	declare private readonly nominal: void;
}

/** 앞에서 나뉜 같은 장면을 이어 간다. 원본과 짝이 맞으면 앞 구간이 물러나며 원본의 마지막 화면이 드러난다 */
export class ContinueEnter {
	declare private readonly nominal: void;
}

/** 오른쪽에서 한 폭 들어오면서 앞 구간을 왼쪽으로 민다 */
export class PushEnter {
	declare private readonly nominal: void;
}

/** 앞 구간 위에서 중심을 고정한 채 커지며 나타난다 */
export class ZoomEnter {
	declare private readonly nominal: void;
}

/** 바로 앞 구간과 선언이 맞은 모핑 후보. 실제 그림을 얻지 못하면 교차로 그린다 */
export class MorphEnter {
	declare private readonly nominal: void;
	constructor(readonly candidates: readonly AnchorName[]) {}
}

/** 모르는 전환. 교차로 그린다 */
export class OtherEnter {
	declare private readonly nominal: void;
}

export type Enter = CutEnter | FadeEnter | CrossfadeEnter | ContinueEnter | PushEnter | ZoomEnter | MorphEnter | OtherEnter;

/** 이어 갈 원본 구간이 없다(덱을 편 쪽이 짝을 짓지 않았거나, 짝이 맞지 않는다) */
export class NoSource {
	declare private readonly nominal: void;
}

/** 구간으로 들어오는 전환: 종류, 전환의 t 를 굽힐 이징, 덱을 편 쪽이 짝지은 이어 가기의 원본 구간 */
export class Entrance {
	declare private readonly nominal: void;
	constructor(
		readonly enter: Enter,
		readonly ease: EaseName,
		readonly continueFrom: SegmentIndex | NoSource
	) {}
}

/** 편 덱의 구간 하나: 번호, 장면, 그 구간의 props·seed, 그 구간으로 들어오는 전환, 모양을 그대로 두는 비율과 요소마다 덧씌운 값 */
export class SegmentPlan {
	declare private readonly nominal: void;
	constructor(
		readonly index: SegmentIndex,
		readonly scene: SceneName,
		readonly props: SceneProps,
		readonly seed: Seed,
		readonly entrance: Entrance,
		/** 모양을 그대로 두는 구간을 만든 비율. 덱의 비율로 그리는 구간이면 null 이다 */
		readonly kept: LogicalCanvas | null,
		readonly adjust: readonly Adjustment[]
	) {}
}

/** 구간이 바뀌는 이동: 나가는 구간과 전환의 t(이징 전) */
export class Transition {
	declare private readonly nominal: void;
	constructor(
		readonly from: SegmentIndex,
		readonly t: Fraction
	) {}
}

/** 구간 안의 이동이나 건너뛰기. 나가는 구간이 없다 */
export class NoTransition {
	declare private readonly nominal: void;
}

/**
 * 무대가 그리는 한 장면. stop 은 가는 정지 자리, t 는 그 자리까지의 이동이 시간으로 지난 정도(도착하면 1), time 은 그 자리의 구간에
 * 줄 시각이다
 */
export class Frame {
	declare private readonly nominal: void;
	constructor(
		readonly stop: StopIndex,
		readonly t: Fraction,
		readonly time: SceneTime,
		readonly transition: Transition | NoTransition
	) {}
}

/** 화면에 다 보이는 구간. 겹친 구간이 없다 */
export class Visible {
	declare private readonly nominal: void;
}

/** 띄워 두었지만 화면에 보이지 않는 구간 */
export class Hidden {
	declare private readonly nominal: void;
}

/** 전환 중에 겹쳐 놓은 들어오는 구간: 불투명도와 쌓는 차례. 입력은 이 구간이 받는다 */
export class EnteringLayer {
	declare private readonly nominal: void;
	constructor(
		readonly opacity: Fraction,
		readonly order: StackOrder,
		/** 오른쪽으로 벗어난 폭의 몫 또는 중심 기준 배율 */
		readonly motion: Fraction | Scale | null = null
	) {}
}

/** 전환 중에 겹쳐 놓은 나가는 구간: 불투명도와 쌓는 차례. 입력을 받지 않는다 */
export class LeavingLayer {
	declare private readonly nominal: void;
	constructor(
		readonly opacity: Fraction,
		readonly order: StackOrder,
		/** 왼쪽으로 벗어난 폭의 몫 */
		readonly motion: Fraction | null = null
	) {}
}

/** 전환의 한 순간의 모습: 나가는 구간과 들어오는 구간을 어떻게 겹쳐 놓는지 */
export class TransitionLook {
	declare private readonly nominal: void;
	constructor(
		readonly leaving: LeavingLayer,
		readonly entering: EnteringLayer
	) {}
}

/** 띄운 구간이 한 프레임에서 어떻게 보이는지 */
export type Shown = Visible | Hidden | EnteringLayer | LeavingLayer;

/** 구간을 만든 장면 판이 지금 장면의 판과 같다. props 를 그대로 쓴다 */
export class SameVersion {
	declare private readonly nominal: void;
}

/** 구간을 만든 장면 판이 지금 장면의 판보다 낮다. 장면의 migrate 로 props 를 옮긴다 */
export class OlderVersion {
	declare private readonly nominal: void;
}

/** 구간을 만든 장면 판이 지금 장면의 판보다 높다. 옮길 길이 없어 그 구간을 그리지 못한다 */
export class NewerVersion {
	declare private readonly nominal: void;
}

/** 출처 줄을 적지 않은 구간. 쪽 틀에 쪽 번호만 그린다 */
export class NoSourceLine {
	declare private readonly nominal: void;
}

/** 구간의 화면 위에 그리는 쪽 틀: 쪽 번호와 출처 줄. 장면이 아니라 무대가 그린다 */
export class PageFrame {
	declare private readonly nominal: void;
	constructor(
		readonly page: PageNumber | null,
		readonly source: SourceText | NoSourceLine,
		readonly footer: SourceText | null = null
	) {}
}

/** 쪽 틀을 그리지 않는다. 덱이 쪽 틀을 켜지 않았거나 그 구간이 껐다 */
export class NoPageFrame {
	declare private readonly nominal: void;
}

/** 한 프레임에서 띄울 구간 하나와 그 구간에 줄 입력, 어떻게 보일지, 그 위에 그릴 쪽 틀 */
export class SegmentDraw {
	declare private readonly nominal: void;
	constructor(
		readonly segment: SegmentPlan,
		readonly input: StageInput,
		readonly visibility: Shown,
		readonly pageFrame: PageFrame | NoPageFrame
	) {}
}

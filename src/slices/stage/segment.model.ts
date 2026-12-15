import type { Fraction, SegmentIndex, StopIndex } from './deck.values.ts';
import type { SceneName, SceneProps, SceneTime, Seed } from './scene-input.values.ts';
import type { StageInput } from './load.model.ts';

// 무대가 띄우는 구간. 편 덱의 구간 하나, 무대가 그리는 한 장면(프레임), 그 프레임에서 구간마다 줄 입력과 보일지다.

/** 편 덱의 구간 하나: 번호, 장면, 그 구간의 props·seed */
export class SegmentPlan {
	declare private readonly nominal: void;
	constructor(
		readonly index: SegmentIndex,
		readonly scene: SceneName,
		readonly props: SceneProps,
		readonly seed: Seed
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

/** 화면에 보이는 구간 */
export class Visible {
	declare private readonly nominal: void;
}

/** 띄워 두었지만 화면에 보이지 않는 구간 */
export class Hidden {
	declare private readonly nominal: void;
}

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

/** 한 프레임에서 띄울 구간 하나와 그 구간에 줄 입력, 보일지 */
export class SegmentDraw {
	declare private readonly nominal: void;
	constructor(
		readonly segment: SegmentPlan,
		readonly input: StageInput,
		readonly visibility: Visible | Hidden
	) {}
}

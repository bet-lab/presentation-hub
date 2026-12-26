// 덱을 읽다가 찾은 것: 판 옮기기의 거절, 검사의 오류와 경고, 검사의 결과.
import type { PartName, SceneId, SegmentId } from './deck-id.values.ts';
import type { Position, ProgressRange } from './progress.values.ts';
import type { PropPath } from './props.values.ts';
import type { Field } from './scene-meta.model.ts';
import type { DeckVersion, SceneVersion } from './version.values.ts';

// ---------- 판 옮기기 ----------

/** 덱의 판이 이 허브의 판보다 새것이다 */
export class DeckVersionNewer {
	declare private readonly nominal: void;
	constructor(
		readonly found: DeckVersion,
		readonly supported: DeckVersion
	) {}
}

/** 그 판에서 떠나는 걸음이 표에 없다 */
export class NoUpgradePath {
	declare private readonly nominal: void;
	constructor(readonly from: DeckVersion) {}
}

// ---------- 찾은 자리 ----------

/** 구간이 쓰는 모습 */
export class UsedLook {
	declare private readonly nominal: void;
	constructor(readonly segment: Position) {}
}

/** 그 구간의 쓰지 않는 버전 하나 */
export class KeptLook {
	declare private readonly nominal: void;
	constructor(
		readonly segment: Position,
		readonly take: Position
	) {}
}

/** 모습에 거는 검사는 쓰는 모습과 쓰지 않는 버전을 똑같이 본다 */
export type LookPlace = UsedLook | KeptLook;

// ---------- 오류: 덱을 열지 않는다 ----------

/** 앞 멈춤점보다 크지 않은 멈춤점 */
export class BeatOrder {
	declare private readonly nominal: void;
	constructor(
		readonly look: LookPlace,
		readonly beat: Position
	) {}
}

/** range 밖의 멈춤점 */
export class BeatOutOfRange {
	declare private readonly nominal: void;
	constructor(
		readonly look: LookPlace,
		readonly beat: Position,
		readonly range: ProgressRange
	) {}
}

/** range[0] 과 같은 멈춤점. 도착 화면과 겹친다 */
export class BeatAtRangeStart {
	declare private readonly nominal: void;
	constructor(
		readonly look: LookPlace,
		readonly beat: Position
	) {}
}

/** 앞 구간(first)과 같은 id 를 가진 구간 */
export class DuplicateSegmentId {
	declare private readonly nominal: void;
	constructor(
		readonly segment: Position,
		readonly first: Position,
		readonly id: SegmentId
	) {}
}

/** 장면이 선언한 칸이 props 에 없다 */
export class MissingProp {
	declare private readonly nominal: void;
	constructor(
		readonly look: LookPlace,
		readonly path: PropPath,
		readonly scene: SceneId
	) {}
}

/** 장면이 선언하지 않은 열쇠가 props 에 있다 */
export class UnknownProp {
	declare private readonly nominal: void;
	constructor(
		readonly look: LookPlace,
		readonly path: PropPath,
		readonly scene: SceneId
	) {}
}

/** 칸의 선언에 맞지 않는 값 */
export class WrongPropValue {
	declare private readonly nominal: void;
	constructor(
		readonly look: LookPlace,
		readonly path: PropPath,
		readonly field: Field
	) {}
}

export type DeckError =
	| BeatOrder
	| BeatOutOfRange
	| BeatAtRangeStart
	| DuplicateSegmentId
	| MissingProp
	| UnknownProp
	| WrongPropValue;

// ---------- 경고: 덱은 열고 그 구간만 알린다 ----------

/** 지금 세대에 없는 장면을 가리키는 구간 */
export class UnknownScene {
	declare private readonly nominal: void;
	constructor(
		readonly look: LookPlace,
		readonly scene: SceneId
	) {}
}

/**
 * 쓰지 않는 버전을 남긴 뒤에 장면의 칸이 바뀌었는데, 남길 때의 장면은 이 세대에 없다. 그 버전을 쓸 수 있는지는 그때의 장면이 있어야
 * 알 수 있으므로 덱은 연다
 */
export class KeptFieldsDiffer {
	declare private readonly nominal: void;
	constructor(
		readonly look: KeptLook,
		readonly scene: SceneId
	) {}
}

/** 구간을 만든 장면 판이 지금 장면의 판보다 새것이다 */
export class SceneVersionNewer {
	declare private readonly nominal: void;
	constructor(
		readonly look: LookPlace,
		readonly scene: SceneId,
		readonly found: SceneVersion,
		readonly current: SceneVersion
	) {}
}

/** 덧씌운 값이 가리키는 칸이나 항목이 내용에 없다. 그 값은 걸리지 않는다 */
export class AdjustedFieldMissing {
	declare private readonly nominal: void;
	constructor(
		readonly look: LookPlace,
		readonly item: Position
	) {}
}

/** 같은 part 의 앞 구간(before)과 그리는 비율이 다르다. 이어지는 자리에서 화면이 튄다 */
export class PartCanvasDiffers {
	declare private readonly nominal: void;
	constructor(
		readonly segment: Position,
		readonly before: Position,
		readonly part: PartName
	) {}
}

/** 같은 part 의 앞 구간(before)과 덧씌운 값이 다르다. 이어지는 자리에서 화면이 튄다 */
export class PartAdjustDiffers {
	declare private readonly nominal: void;
	constructor(
		readonly segment: Position,
		readonly before: Position,
		readonly part: PartName
	) {}
}

export type DeckWarning =
	UnknownScene | KeptFieldsDiffer | SceneVersionNewer | AdjustedFieldMissing | PartCanvasDiffers | PartAdjustDiffers;

// ---------- 검사의 결과 ----------

export class DeckAccepted {
	declare private readonly nominal: void;
	constructor(readonly warnings: readonly DeckWarning[]) {}
}

/** 오류가 하나라도 있으면 덱을 열지 않는다. 경고는 열리는 덱에만 싣는다 */
export class DeckRejected {
	declare private readonly nominal: void;
	constructor(readonly errors: readonly DeckError[]) {}
}

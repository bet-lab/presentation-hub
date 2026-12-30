// 지금 판의 덱. 파일의 kind 와 선택 열쇠의 유무를 경우별 클래스로 나눈다.
// 덱의 제목, 노트, derivedFrom 처럼 규칙이 걸리지 않는 글은 파일의 꼴(DeckJson)에만 두고 여기에는 싣지 않는다.
import type { CommitName, DeckId, EaseName, PartName, SceneId, SegmentId, ThemeId, TransitionName } from './deck-id.values.ts';
import type { Adjustments, Annotations } from './overlay.values.ts';
import type { Canvas, Millis, Progress, ProgressRange, Seed } from './progress.values.ts';
import type { Props, TransitionParams } from './props.values.ts';
import type { DeckDocument, DeckVersion, SceneVersion } from './version.values.ts';

/** 적지 않은 선택 값. 무엇으로 채울지는 재생하는 쪽이 정한다 */
export class Unset {
	declare private readonly nominal: void;
}

/** 움직임의 길이와 곡선 */
export class Move {
	declare private readonly nominal: void;
	constructor(
		readonly dur: Millis | Unset,
		readonly ease: EaseName | Unset
	) {}
}

// ---------- 전환 ----------

/** 바로 바꾸기. 길이도 곡선도 없다. enter 를 적지 않은 구간도 이렇게 들어온다 */
export class Cut {
	declare private readonly nominal: void;
}

export class Fade {
	declare private readonly nominal: void;
	constructor(
		readonly move: Move,
		readonly params: TransitionParams | Unset
	) {}
}

export class Crossfade {
	declare private readonly nominal: void;
	constructor(
		readonly move: Move,
		readonly params: TransitionParams | Unset
	) {}
}

export class Push {
	declare private readonly nominal: void;
	constructor(
		readonly move: Move,
		readonly params: TransitionParams | Unset
	) {}
}

export class Zoom {
	declare private readonly nominal: void;
	constructor(
		readonly move: Move,
		readonly params: TransitionParams | Unset
	) {}
}

/** 모핑. 짝을 맞출 앵커는 장면이 선언한다 */
export class Morph {
	declare private readonly nominal: void;
	constructor(
		readonly move: Move,
		readonly params: TransitionParams | Unset
	) {}
}

/** 이어 가기. 원본은 앞쪽의 가장 가까운 같은 part 구간이다(짝은 재생하는 쪽이 본다) */
export class Continue {
	declare private readonly nominal: void;
	constructor(
		readonly move: Move,
		readonly params: TransitionParams | Unset
	) {}
}

/** 이 허브가 모르는 전환 종류. 거절하지 않고 파일에 그대로 두며, 그릴 때는 대체 전환으로 그린다 */
export class UnknownTransition {
	declare private readonly nominal: void;
	constructor(readonly name: TransitionName) {}
}

export type Transition = Cut | Fade | Crossfade | Push | Zoom | Morph | Continue | UnknownTransition;

// ---------- 멈춤점 ----------

/** 누를 때만 다음으로 가는 멈춤점 */
export class ManualBeat {
	declare private readonly nominal: void;
	constructor(
		readonly at: Progress,
		readonly move: Move
	) {}
}

/** 도착하고 wait 뒤에 저절로 다음으로 가는 멈춤점 */
export class AutoBeat {
	declare private readonly nominal: void;
	constructor(
		readonly at: Progress,
		readonly move: Move,
		readonly wait: Millis
	) {}
}

export type Beat = ManualBeat | AutoBeat;

// ---------- 구간과 덱 ----------

/** 만든 비율의 모양을 그대로 두는 구간. 덱의 비율이 다르면 줄여 가운데에 놓는다 */
export class KeptShape {
	declare private readonly nominal: void;
	constructor(readonly canvas: Canvas) {}
}

/** 만든 비율만 적어 두고 덱의 비율로 다시 그리는 구간(fit: redraw) */
export class Redrawn {
	declare private readonly nominal: void;
	constructor(readonly canvas: Canvas) {}
}

/** 구간이 part 와 상관없이 갖는 것 */
export class SegmentBody {
	declare private readonly nominal: void;
	constructor(
		readonly id: SegmentId,
		readonly scene: SceneId,
		readonly sceneVersion: SceneVersion,
		readonly seed: Seed,
		readonly props: Props,
		readonly range: ProgressRange,
		readonly beats: readonly Beat[],
		readonly enter: Transition,
		readonly made: KeptShape | Redrawn | Unset,
		readonly adjust: Adjustments,
		readonly annotations: Annotations
	) {}
}

/** 쓰는 버전. 모습은 구간 자신이 갖고, 버전의 차례에는 자리만 있다 */
export class UsedTake {
	declare private readonly nominal: void;
}

/** 쓰지 않는 버전. madeAt 은 이 모습을 남길 때 장면 코드가 있던 커밋이다 */
export class KeptTake {
	declare private readonly nominal: void;
	constructor(
		readonly body: SegmentBody,
		readonly madeAt: CommitName | Unset
	) {}
}

export type Take = UsedTake | KeptTake;

/** 나눈 장면에 속하지 않은 구간. 버전을 두지 않은 구간의 takes 는 비어 있다 */
export class StandaloneSegment {
	declare private readonly nominal: void;
	constructor(
		readonly body: SegmentBody,
		readonly takes: readonly Take[]
	) {}
}

/** 한 장면을 나눈 구간 가운데 하나. 버전을 둘 수 없다 */
export class PartSegment {
	declare private readonly nominal: void;
	constructor(
		readonly body: SegmentBody,
		readonly part: PartName
	) {}
}

export type Segment = StandaloneSegment | PartSegment;

export class Deck {
	declare private readonly nominal: void;
	constructor(
		readonly id: DeckId,
		readonly canvas: Canvas,
		readonly theme: ThemeId,
		readonly segments: readonly Segment[]
	) {}
}

// ---------- 판 옮기기 표 ----------

/** 판 from 의 덱 문서를 판 from+1 로 옮기는 한 걸음 */
export class UpgradeStep {
	declare private readonly nominal: void;
	constructor(
		readonly from: DeckVersion,
		readonly run: (doc: DeckDocument) => DeckDocument
	) {}
}

/** 판마다 한 걸음씩 가는 함수 표 */
export class UpgradeSteps {
	declare private readonly nominal: void;
	constructor(readonly steps: readonly UpgradeStep[]) {}

	/** 그 판에서 떠나는 걸음. 없으면 null */
	from(version: DeckVersion): UpgradeStep | null {
		return this.steps.find((step) => step.from.equals(version)) ?? null;
	}
}

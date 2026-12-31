// 펴기의 입력(지금 판의 덱, 장면 메타)과 결과(구간의 계획, 정지 자리). 파일의 kind 와 선택 열쇠의 유무는 경우별 클래스로 나눈다.
// 덱의 제목·노트처럼 펴기에 쓰지 않는 글은 싣지 않는다.
import type { Millis, PageNumber, Position, Progress, ProgressRange } from './progress.values.ts';
import type {
	AnchorName,
	Canvas,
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
	TransitionParams
} from './segment.values.ts';

// ---------- 덱 ----------

/** 적지 않은 선택 값. 무엇으로 채울지는 펴기가 정한다 */
export class Unset {
	declare private readonly nominal: void;
}

/** 파일에 적힌 움직임의 길이와 곡선 */
export class WrittenMove {
	declare private readonly nominal: void;
	constructor(
		readonly dur: Millis | Unset,
		readonly ease: EaseName | Unset
	) {}
}

/** 누를 때만 다음으로 가는 멈춤점 */
export class ManualBeat {
	declare private readonly nominal: void;
	constructor(
		readonly at: Progress,
		readonly move: WrittenMove
	) {}
}

/** 도착하고 wait 뒤에 저절로 다음으로 가는 멈춤점 */
export class AutoBeat {
	declare private readonly nominal: void;
	constructor(
		readonly at: Progress,
		readonly move: WrittenMove,
		readonly wait: Millis
	) {}
}

export type Beat = ManualBeat | AutoBeat;

/** 자르기로 들어온다. enter 를 적지 않은 구간도 여기 든다. 시간이 없는 전환이라 길이·곡선·params 를 갖지 않는다 */
export class CutEnter {
	declare private readonly nominal: void;
}

/** 이어 가기로 들어온다. 원본은 짝 검사가 찾는다 */
export class ContinueEnter {
	declare private readonly nominal: void;
	constructor(
		readonly move: WrittenMove,
		readonly params: TransitionParams | Unset
	) {}
}

/** 바로 앞 구간과 공통으로 선언한 앵커를 찾는다 */
export class MorphEnter {
	declare private readonly nominal: void;
	constructor(
		readonly move: WrittenMove,
		readonly params: TransitionParams | Unset
	) {}
}

/** 자르기, 이어 가기, 모핑 이외의 전환. 이 허브가 모르는 종류도 여기 든다 */
export class OtherEnter {
	declare private readonly nominal: void;
	constructor(
		readonly name: TransitionName,
		readonly move: WrittenMove,
		readonly params: TransitionParams | Unset
	) {}
}

export type Enter = CutEnter | ContinueEnter | MorphEnter | OtherEnter;

/** 덱의 쪽 틀을 따르는 구간. 덱이 쪽 틀을 켰으면 쪽 번호와 이 출처 줄을 그린다. 출처 줄을 적지 않았으면 Unset 이다 */
export class FollowsDeckFrame {
	declare private readonly nominal: void;
	constructor(readonly source: SourceLine | Unset) {}
}

/** 쪽 틀을 끈 구간(pageFrame: false). 덱이 쪽 틀을 켰어도 그리지 않는다. 적어 둔 출처 줄은 쓰지 않으므로 싣지 않는다 */
export class HidesFrame {
	declare private readonly nominal: void;
}

/** 편집기에서 제외한 장을 열면 출처와 바닥글은 남기고 발표 쪽 번호만 숨긴다. */
export class SourceOnly {
	declare private readonly nominal: void;
	constructor(readonly source: SourceLine | Unset) {}
}

export type SegmentFrame = FollowsDeckFrame | HidesFrame | SourceOnly;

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
		readonly enter: Enter,
		readonly frame: SegmentFrame,
		/** 구간을 만든 비율 */
		readonly canvas: Overlaid | Unset,
		/** 요소마다 덧씌운 값 */
		readonly adjust: readonly Overlaid[],
		readonly links: readonly Overlaid[],
		readonly marks: readonly TextMark[] = []
	) {}
}

/** 나눈 장면에 속하지 않은 구간. 기준 시각을 제 구간 안에서만 센다 */
export class StandaloneSegment {
	declare private readonly nominal: void;
	constructor(readonly body: SegmentBody) {}
}

/** 한 장면을 나눈 구간 가운데 하나. 기준 시각을 같은 part 의 앞 구간에 이어 센다 */
export class PartSegment {
	declare private readonly nominal: void;
	constructor(
		readonly body: SegmentBody,
		readonly part: PartName
	) {}
}

export type Segment = StandaloneSegment | PartSegment;

/** 쪽 틀을 켠 덱(pageFrame: true). 구간마다 쪽 번호와 출처 줄을 그린다 */
export class FrameOn {
	declare private readonly nominal: void;
	constructor(readonly footer: SourceLine | Unset) {}
}

/** 쪽 틀을 켜지 않은 덱(pageFrame 을 적지 않았거나 false). 어느 구간에도 쪽 틀을 그리지 않는다 */
export class FrameOff {
	declare private readonly nominal: void;
}

export type DeckFrame = FrameOn | FrameOff;

export class Deck {
	declare private readonly nominal: void;
	constructor(
		readonly canvas: Canvas,
		readonly theme: ThemeId,
		readonly frame: DeckFrame,
		/** 덱 전체 글자 */
		readonly typography: Overlaid | Unset,
		readonly firstPage: PageNumber,
		readonly segments: readonly Segment[]
	) {}
}

// ---------- 장면 메타 ----------

/** 나눠서 이어 가기(continue)로 다시 들어올 수 있는 장면. 장면 메타의 continuable 이 true 다 */
export class Continuable {
	declare private readonly nominal: void;
}

/** 이어 가기로 다시 들어올 수 없는 장면. 장면 메타의 continuable 이 false 다 */
export class NotContinuable {
	declare private readonly nominal: void;
}

export type Continuation = Continuable | NotContinuable;

/** 펴기가 쓰는 장면 메타: 장면 id, 멈춤점에 dur 가 없을 때의 이동 시간, 이어 가기를 받는지, 선언한 앵커 */
export class SceneMeta {
	declare private readonly nominal: void;
	constructor(
		readonly id: SceneId,
		readonly beatDur: Millis,
		readonly continuation: Continuation,
		readonly anchors: readonly AnchorName[]
	) {}
}

/** 한 세대의 장면 메타. id 가 겹치지 않는다(읽는 쪽이 본다) */
export class SceneMetas {
	declare private readonly nominal: void;
	constructor(readonly scenes: readonly SceneMeta[]) {}

	/** 그 id 의 장면을 찾는다 */
	find(id: SceneId): SceneLookup {
		const meta = this.scenes.find((scene) => scene.id.equals(id));
		return meta === undefined ? new MissingScene() : new FoundScene(meta);
	}
}

// ---------- 펴 놓은 것 ----------

/** 정지 자리로 가는 움직임. 길이와 곡선이 정해져 있다 */
export class Move {
	declare private readonly nominal: void;
	constructor(
		readonly dur: Millis,
		readonly ease: EaseName
	) {}
}

/** 정지 자리에 그릴 쪽 틀. page 는 그 구간의 쪽 번호이고, 출처 줄을 적지 않은 구간은 source 가 Unset 이다 */
export class PageFrame {
	declare private readonly nominal: void;
	constructor(
		readonly page: PageNumber | Unset,
		readonly source: SourceLine | Unset,
		readonly footer: SourceLine | Unset
	) {}
}

/** 쪽 틀을 그리지 않는 정지 자리. 덱이 쪽 틀을 켜지 않았거나 그 구간이 껐다 */
export class NoPageFrame {
	declare private readonly nominal: void;
}

/**
 * 정지 자리 하나. at 은 기준 시각(같은 part 를 이어 붙인 이동 시간의 합)이고, move 는 앞 자리에서 여기로 오는 움직임이다.
 * 구간의 첫 자리는 전환으로 들어오므로 move 가 그 구간 enter 의 것이다. wait 는 자동 넘김까지의 시간이고, 누를 때만 넘어가면 Unset 이다.
 * pageFrame 은 그 구간의 쪽 틀이라 한 구간의 정지 자리는 모두 같은 값을 갖는다.
 */
export class Stop {
	declare private readonly nominal: void;
	constructor(
		readonly segment: Position,
		readonly progress: Progress,
		readonly at: Millis,
		readonly move: Move,
		readonly wait: Millis | Unset,
		readonly pageFrame: PageFrame | NoPageFrame
	) {}
}

/** 지금 세대에 있는 장면 */
export class FoundScene {
	declare private readonly nominal: void;
	constructor(readonly meta: SceneMeta) {}
}

/** 지금 세대에 없는 장면. 그 구간은 기본 이동 시간으로 펴고, 그리는 쪽이 '없는 장면'으로 그린다 */
export class MissingScene {
	declare private readonly nominal: void;
}

export type SceneLookup = FoundScene | MissingScene;

/** 들어오는 전환. 길이와 곡선이 정해져 있다 */
export class PlannedEnter {
	declare private readonly nominal: void;
	constructor(
		readonly name: TransitionName,
		readonly move: Move,
		readonly params: TransitionParams | Unset
	) {}
}

// ---------- 전환의 짝 ----------

/** 짝을 찾지 않는 전환 */
export class NoPairNeeded {
	declare private readonly nominal: void;
}

/** 짝이 맞는 이어 가기. source 는 원본 구간의 자리다 */
export class Paired {
	declare private readonly nominal: void;
	constructor(readonly source: Position) {}
}

/** 이 구간에 part 가 없어 원본을 찾을 수 없다 */
export class NoPart {
	declare private readonly nominal: void;
}

/** 이 구간의 장면이 이어 가기를 받지 않는다(장면 메타의 continuable 이 false) */
export class SceneNotContinuable {
	declare private readonly nominal: void;
	constructor(readonly scene: SceneId) {}
}

/** 앞쪽에 같은 part 의 구간이 없다 */
export class NoSource {
	declare private readonly nominal: void;
	constructor(readonly part: PartName) {}
}

/** 가장 가까운 원본의 장면이 이 구간의 장면과 다르다 */
export class SceneDiffers {
	declare private readonly nominal: void;
	constructor(
		readonly source: SegmentId,
		readonly sourceScene: SceneId,
		readonly scene: SceneId
	) {}
}

/** 가장 가까운 원본의 마지막 정지 자리 진행도(end)가 이 구간의 range[0](start)과 다르다 */
export class EndDiffers {
	declare private readonly nominal: void;
	constructor(
		readonly source: SegmentId,
		readonly end: Progress,
		readonly start: Progress
	) {}
}

/** 선언이 일치하는 이름만 싣는다. 실제로 그려졌는지는 무대가 확인한다 */
export class MorphCandidates {
	declare private readonly nominal: void;
	constructor(readonly names: readonly AnchorName[]) {}
}

export class NoPreviousSegment {
	declare private readonly nominal: void;
}

export class MissingMorphScene {
	declare private readonly nominal: void;
	constructor(readonly scene: SceneId) {}
}

export class NoCommonAnchor {
	declare private readonly nominal: void;
	constructor(readonly previous: SegmentId) {}
}

export type PairWarning = SceneNotContinuable | NoPart | NoSource | SceneDiffers | EndDiffers
	| NoPreviousSegment | MissingMorphScene | NoCommonAnchor;

/** 짝이 맞지 않는 전환. 그리는 쪽은 교차 전환으로 그린다 */
export class Unpaired {
	declare private readonly nominal: void;
	constructor(readonly warning: PairWarning) {}
}

export type Pairing = NoPairNeeded | Paired | MorphCandidates | Unpaired;

// ---------- 결과 ----------

export class SegmentPlan {
	declare private readonly nominal: void;
	constructor(
		readonly segment: Segment,
		readonly scene: SceneLookup,
		readonly enter: PlannedEnter,
		readonly pairing: Pairing
	) {}
}

/** 펴 놓은 덱. 정지 자리는 덱 차례이고, 자리는 언제나 번호로 가린다(구간이 달라도 기준 시각이 같은 자리가 있다) */
export class Timeline {
	declare private readonly nominal: void;
	constructor(
		readonly deck: Deck,
		readonly segments: readonly SegmentPlan[],
		readonly stops: readonly Stop[]
	) {}
}

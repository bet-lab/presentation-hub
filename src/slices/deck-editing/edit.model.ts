// 연산의 대상은 구간 id다. 구간의 자리는 이동 결과·삽입 위치에만 쓴다.
import type { TextEdits } from './emphasis.values.ts';
import type { DeckId, PartName, SegmentId } from './deck-id.values.ts';
import type { Segment } from './deck.model.ts';
import type { Fields, Slot } from './edit.values.ts';
import type { ListShift, Spread } from './overlay.values.ts';
import type { Canvas, Position, Progress } from './progress.values.ts';
import type { Props } from './props.values.ts';

/** 검사로 읽은 대상과, 생략한 열쇠·모르는 전환까지 보존하는 파일 값을 짝지어 둔다. */
export class Entry {
	declare private readonly nominal: void;
	constructor(readonly segment: Segment, readonly original: Fields) {}
}

export class Revision {
	declare private readonly nominal: void;
	constructor(
		readonly id: DeckId,
		readonly canvas: Canvas,
		readonly original: Fields,
		readonly entries: readonly Entry[]
	) {}
}

export class Insert {
	declare private readonly nominal: void;
	constructor(readonly at: Slot, readonly segment: Fields) {}
}

export class MoveSegments {
	declare private readonly nominal: void;
	constructor(readonly ids: readonly SegmentId[], readonly at: Slot) {}
}

export class Duplicate {
	declare private readonly nominal: void;
	constructor(
		readonly at: Slot,
		readonly clip: Revision,
		readonly ids: readonly SegmentId[],
		readonly parts: readonly PartName[]
	) {}
}

/** 만든 비율을 새로 적는 구간을 덱의 비율로 다시 그리는 복사 */
export class DuplicateRedrawn extends Duplicate {
	declare private readonly redrawn: void;
}

export class Remove {
	declare private readonly nominal: void;
	constructor(readonly ids: readonly SegmentId[]) {}
}

export class SetSkip {
	declare private readonly nominal: void;
	constructor(readonly ids: readonly SegmentId[], readonly change: Fields) {}
}

export class Split {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly at: Progress, readonly next: SegmentId, readonly part: PartName | null) {}
}

export class UnlinkPart {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId) {}
}

/** list 는 이 내용에서 끼우거나 빼거나 옮긴 목록 항목이다 */
export class SetProps {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly props: Props, readonly list: ListShift | null, readonly edits?: TextEdits) {}
}

export class SwapScene {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly change: Fields) {}
}

/** 요소마다 덧씌운 값의 목록을 통째로 바꾼다 */
export class SetAdjust {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly change: Fields) {}
}

/** 요소마다의 값을 같은 장면의 구간(to)에 차례로 적거나 지운다 */
export class SpreadAdjust {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly to: readonly SegmentId[], readonly spreads: readonly Spread[]) {}
}

export class SetBeats {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly change: Fields) {}
}

export class SetRange {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly change: Fields) {}
}

export class SetEnter {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly change: Fields) {}
}

/** 구간마다의 전환을 한 번에 바꾼다 */
export class SetEnters {
	declare private readonly nominal: void;
	constructor(readonly enters: readonly SetEnter[]) {}
}

export class SetLinks {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly change: Fields) {}
}

export class SetNotes {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly change: Fields) {}
}

export class SetFrame {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly shared: Fields, readonly local: Fields) {}
}

export class SetDeck {
	declare private readonly nominal: void;
	constructor(readonly change: Fields) {}
}

/** 덱의 비율. redraw 는 새 비율로 다시 그릴 구간이다 */
export class SetCanvas {
	declare private readonly nominal: void;
	constructor(readonly canvas: Canvas, readonly redraw: readonly SegmentId[]) {}
}

/** 덱과 다른 비율로 만든 구간의 맞춤 */
export class SetFit {
	declare private readonly nominal: void;
	constructor(readonly keep: readonly SegmentId[], readonly redraw: readonly SegmentId[]) {}
}

/** 덱 전체를 이 덱의 지난 판으로 바꾼다 */
export class RestoreDeck {
	declare private readonly nominal: void;
	constructor(readonly version: Revision) {}
}

/** 구간 하나만 이 덱의 지난 판의 것으로 바꾼다 */
export class RestoreSegment {
	declare private readonly nominal: void;
	constructor(readonly version: Revision, readonly id: SegmentId) {}
}

export type Edit = Insert | MoveSegments | Duplicate | Remove | SetSkip | Split | UnlinkPart | SetProps | SwapScene
	| SetBeats | SetRange | SetEnter | SetEnters | SetLinks | SetNotes | SetFrame | SetDeck | SetCanvas | SetFit | SetAdjust | SpreadAdjust
	| RestoreDeck | RestoreSegment;

/** 역연산은 이전 판의 열쇠와 순서를 복구한다. 복구할 때도 현재 장면 메타로 다시 검사한다. */
export class Restore {
	declare private readonly nominal: void;
	constructor(readonly original: Fields) {}
}

export class Changed {
	declare private readonly nominal: void;
	constructor(readonly candidate: Fields, readonly inverse: Restore) {}
}

export class SegmentGone {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId) {}
}

/** 함께 다룰 구간 가운데 덱에 없는 것 */
export class SegmentsGone {
	declare private readonly nominal: void;
	constructor(readonly ids: readonly SegmentId[]) {}
}

export class OutsideDeck {
	declare private readonly nominal: void;
}

export class NoPart {
	declare private readonly nominal: void;
	constructor(readonly at: Position) {}
}

export class CannotSplit {
	declare private readonly nominal: void;
	constructor(readonly at: Position) {}
}

/** 버전이 여러 개라 나눌 수 없는 구간이다. 이어진 구간은 버전을 갖지 못한다 */
export class HasTakes {
	declare private readonly nominal: void;
	constructor(readonly at: Position) {}
}

export class NotABeat {
	declare private readonly nominal: void;
	constructor(readonly at: Position) {}
}

export class InvalidParts {
	declare private readonly nominal: void;
}

export class InvalidCopies {
	declare private readonly nominal: void;
}

/** 고른 구간 목록에 같은 구간이 두 번 있다 */
export class RepeatedSegment {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId) {}
}

/** 만든 비율이 덱과 같아 맞춤을 고를 것이 없는 구간이다 */
export class NoCanvas {
	declare private readonly nominal: void;
	constructor(readonly at: Position) {}
}

/** 이어진 구간을 그대로 두기와 다시 그리기에 나누어 넣었다 */
export class MixedFit {
	declare private readonly nominal: void;
	constructor(readonly at: Position) {}
}

/** 값을 퍼뜨릴 구간의 장면이나 장면 판이 다르다 */
export class OtherScene {
	declare private readonly nominal: void;
	constructor(readonly at: Position) {}
}

/** 끼우거나 빼거나 옮겼다는 항목이 새 내용과 맞지 않는다 */
export class WrongShift {
	declare private readonly nominal: void;
}

/** 이어진 구간과 함께 되돌려야 하는 구간이다 */
export class LinkedSegment {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId) {}
}

export type Refusal = SegmentGone | SegmentsGone | OutsideDeck | NoPart | CannotSplit | HasTakes | NotABeat | InvalidParts | InvalidCopies
	| RepeatedSegment | NoCanvas | MixedFit | OtherScene | WrongShift | LinkedSegment;

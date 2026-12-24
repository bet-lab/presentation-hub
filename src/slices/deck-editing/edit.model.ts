// 연산의 대상은 구간 id다. 구간의 자리는 이동 결과·삽입 위치에만 쓴다.
import type { DeckId, PartName, SegmentId } from './deck-id.values.ts';
import type { Segment } from './deck.model.ts';
import type { Fields, Slot } from './edit.values.ts';
import type { Position, Progress } from './progress.values.ts';

/** 검사로 읽은 대상과, 생략한 열쇠·모르는 전환까지 보존하는 파일 값을 짝지어 둔다. */
export class Entry {
	declare private readonly nominal: void;
	constructor(readonly segment: Segment, readonly original: Fields) {}
}

export class Revision {
	declare private readonly nominal: void;
	constructor(readonly id: DeckId, readonly original: Fields, readonly entries: readonly Entry[]) {}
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

export class Remove {
	declare private readonly nominal: void;
	constructor(readonly ids: readonly SegmentId[]) {}
}

export class Split {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly at: Progress, readonly next: SegmentId, readonly part: PartName | null) {}
}

export class UnlinkPart {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId) {}
}

export class SetProps {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly change: Fields) {}
}

export class SwapScene {
	declare private readonly nominal: void;
	constructor(readonly id: SegmentId, readonly change: Fields) {}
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

export type Edit = Insert | MoveSegments | Duplicate | Remove | Split | UnlinkPart | SetProps | SwapScene
	| SetBeats | SetRange | SetEnter | SetNotes | SetFrame | SetDeck;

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

export type Refusal = SegmentGone | SegmentsGone | OutsideDeck | NoPart | CannotSplit | NotABeat | InvalidParts | InvalidCopies;

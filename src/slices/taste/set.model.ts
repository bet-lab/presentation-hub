import type { ItemId, PieceId } from './set.values.ts';

/** 묶음 판정에 쓰는 구성원. 제목·설명·메모와 수집 이력은 원래 파일 값에 둔다. */
export class Member {
	declare private readonly nominal: void;
	constructor(readonly item: ItemId, readonly piece?: PieceId) {}
}

export class RefSet {
	declare private readonly nominal: void;
	constructor(readonly members: readonly Member[]) {}
}

export class MissingItem {
	declare private readonly nominal: void;
	constructor(readonly item: ItemId) {}
}

export class MissingPiece {
	declare private readonly nominal: void;
	constructor(readonly item: ItemId, readonly piece: PieceId) {}
}

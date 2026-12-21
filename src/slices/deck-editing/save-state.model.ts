/** 저장 직전과 직후의 판을 분리한다. 한 요청은 보낼 때 있던 연산까지만 확인할 수 있다. */
import type { SaveStep, SaveTag, SaveText } from './save-state.values.ts';

/** 저장된 판. 태그는 파일 바이트를, 본문은 같은 덱을 다시 저장할 때의 글을 가리킨다. */
export class SavedDeck {
	declare private readonly nominal: void;
	constructor(readonly tag: SaveTag, readonly body: SaveText) {}
}

/** 한 번 이상 확정한 연산과 그 마지막 결과다. */
export class SaveBatch {
	declare private readonly nominal: void;
	constructor(readonly steps: readonly [SaveStep, ...SaveStep[]], readonly body: SaveText) {}
}

/** 마지막 저장에서 출발한 편집으로, 보내기 전까지 되돌려 없앨 수 있다. */
export class Editing {
	declare private readonly nominal: void;
	constructor(readonly base: SavedDeck, readonly draft: SaveBatch) {}
}

/** PUT을 보낸 뒤 답이나 원문으로 확인하기 전이다. 그사이의 되돌리기도 별도 편집이다. */
export class Sent {
	declare private readonly nominal: void;
	constructor(readonly base: SavedDeck, readonly batch: SaveBatch, readonly later: SaveBatch | null) {}
}

/** 원격 판을 새로 확인했다. 사용자가 고르기 전에는 이 태그로 보낼 수 없다. */
export class SaveConflict {
	declare private readonly nominal: void;
	constructor(readonly remote: SavedDeck, readonly draft: SaveBatch) {}
}

/** 한 탭에서 한 덱에 대해 갖는 상태다. */
export type SaveState = SavedDeck | Editing | Sent | SaveConflict;

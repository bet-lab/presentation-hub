// 덱 카드의 그림 자리: 카드가 자리를 청할 때 쓰는 사실, 카드의 플레이어 문서(iframe)의 상태, 그림 자리의 다섯 상태.
import type { SegmentCount } from './card-player.values.ts';
import type { DeckId } from './deck-id.values.ts';

/** 읽은 덱의 카드. 자리를 청할지는 구간 수로 정한다 */
export class DeckCard {
	declare private readonly nominal: void;
	constructor(
		readonly id: DeckId,
		readonly segments: SegmentCount
	) {}
}

// ---------- 카드의 플레이어 문서 ----------

/** 자리가 없어 iframe 을 띄우지 않았다 */
export class NoFrame {
	declare private readonly nominal: void;
}

/** iframe 을 띄웠고 그 문서가 그리기를 기다린다 */
export class FrameWaiting {
	declare private readonly nominal: void;
}

/** iframe 의 문서가 첫 정지 자리를 그렸다 */
export class FrameDrawn {
	declare private readonly nominal: void;
}

/** iframe 의 문서가 그리지 못했다(캡처 창구가 없다, 준비됨을 거절했다) */
export class FrameFailed {
	declare private readonly nominal: void;
}

/** 띄운 iframe 을 기다린 끝 */
export type FrameOutcome = FrameWaiting | FrameDrawn | FrameFailed;

export type CardFrame = NoFrame | FrameOutcome;

// ---------- 그림 자리의 상태 ----------

/** 그리는 중. 빈 무대 틀이고, 그리기 전의 iframe 은 보이지 않게 자리만 차지한다 */
export class PictureDrawing {
	declare private readonly nominal: void;
}

/** 그렸다. iframe 이 무대 틀을 채운다 */
export class PictureDrawn {
	declare private readonly nominal: void;
}

/** 자리가 없다. 보이는 카드라면 한도를 넘은 것이다. 빈 무대 틀이고 글을 두지 않는다 */
export class PictureUnseated {
	declare private readonly nominal: void;
}

/** 플레이어가 그리지 못했다. 무대 틀 가운데에 그렇게 적는다 */
export class PictureFailed {
	declare private readonly nominal: void;
}

/** 구간이 없는 덱. 플레이어를 띄우지 않고 무대 틀 가운데에 그렇게 적는다 */
export class PictureNoSegments {
	declare private readonly nominal: void;
}

export type CardPicture = PictureDrawing | PictureDrawn | PictureUnseated | PictureFailed | PictureNoSegments;

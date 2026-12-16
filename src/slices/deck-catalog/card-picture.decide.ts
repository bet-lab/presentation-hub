// 덱 카드의 그림 자리를 정한다: 화면에 보이는 카드 가운데 어느 카드가 플레이어(iframe)를 띄울 자리를 갖는지와, 그림 자리가 무엇을
// 그리는지. 자리는 한도만큼만 있다. 이미 자리를 가진 보이는 카드는 자리를 지키므로 스크롤 중에 그린 카드가 깜빡이지 않는다.
import {
	FrameDrawn,
	FrameFailed,
	FrameWaiting,
	NoFrame,
	PictureDrawing,
	PictureDrawn,
	PictureFailed,
	PictureNoSegments,
	PictureUnseated,
	StageBox,
	type CardFrame,
	type CardPicture,
	type DeckCard
} from './card-picture.model.ts';
import { Share, type Aspect, type PlayerLimit, type SegmentCount } from './card-player.values.ts';
import type { DeckId } from './deck-id.values.ts';

/**
 * 자리를 가질 카드. visible 은 보이는 카드를 문서 차례로, seated 는 지금 자리를 가진 카드다. 구간이 없는 카드는 자리를 청하지 않는다.
 * 자리를 가진 보이는 카드가 먼저 자리를 지키고(문서 차례로 한도까지), 남은 자리를 자리가 없던 보이는 카드가 문서 차례로 채운다.
 * 보이지 않게 된 카드는 자리를 잃는다. 돌려주는 차례는 문서 차례다
 */
export function seatPlayers(o: { visible: readonly DeckCard[]; seated: readonly DeckId[]; limit: PlayerLimit }): DeckId[] {
	const asking = o.visible.filter((card) => !card.segments.none);
	const held = (card: DeckCard): boolean => o.seated.some((id) => id.equals(card.id));
	const keep = asking.filter(held).slice(0, o.limit.count);
	let free = o.limit.count - keep.length;
	const chosen = asking.filter((card) => {
		if (keep.includes(card)) return true;
		if (free <= 0 || held(card)) return false;
		free -= 1;
		return true;
	});
	return chosen.map((card) => card.id);
}

/**
 * 무대 틀 안의 플레이어 크기. 플레이어를 덱 캔버스의 비율로 틀 안에 가장 크게 놓는다. 틀보다 좁은 캔버스는 높이를 채우고 좌우가 남고,
 * 넓은 캔버스는 폭을 채우고 위아래가 남는다. 그래서 플레이어 문서가 제 안에서 비율을 맞추며 남기는 바탕이 보이지 않는다
 */
export function fitStage(canvas: Aspect, frame: Aspect): StageBox {
	if (canvas.ratio < frame.ratio) return new StageBox(Share.fitting(canvas, frame), Share.WHOLE);
	if (canvas.ratio > frame.ratio) return new StageBox(Share.WHOLE, Share.fitting(frame, canvas));
	return StageBox.FULL;
}

/** 그림 자리의 상태. 구간이 없는 덱은 늘 구간 없음이고, 그 밖에는 자리와 플레이어 문서의 상태로 정한다 */
export function cardPicture(segments: SegmentCount, frame: CardFrame): CardPicture {
	if (segments.none) return new PictureNoSegments();
	if (frame instanceof NoFrame) return new PictureUnseated();
	if (frame instanceof FrameWaiting) return new PictureDrawing();
	if (frame instanceof FrameDrawn) return new PictureDrawn();
	if (frame instanceof FrameFailed) return new PictureFailed();
	const unreachable: never = frame;
	return unreachable;
}

// 경계. 덱 목록 화면이 가진 값(목록 JSON, 보이는 카드의 id, 한도의 수, 덱 캔버스)을 카드 그림 자리의 결정에 넘기고, 결정을 화면이
// 쓰는 값으로 낸다.
import { cardPicture, fitStage, seatPlayers } from './card-picture.decide.ts';
import {
	DeckCard,
	PictureDrawing,
	PictureDrawn,
	PictureFailed,
	PictureNoSegments,
	PictureUnseated,
	StageBox,
	type CardFrame,
	type CardPicture
} from './card-picture.model.ts';
import { Aspect, PlayerLimit, SegmentCount } from './card-player.values.ts';
import { DeckId, InvalidValue } from './deck-id.values.ts';

/** 자리 주기가 덱 목록 JSON(list.wire.ts 의 DeckListJson)에서 읽는 것. 읽은 덱만 본다 */
type SeatListJson = { decks: readonly { id: string; segmentCount: number }[] };

/**
 * 자리를 가질 카드의 id(문서 차례). list 는 화면에 그린 목록(거른 뒤)이고 그 차례가 문서 차례다. 읽지 못한 덱(list.unreadable)은
 * 자리를 청하지 않는다. visible 은 그림 자리가 보이는 카드, seated 는 지금 자리를 가진 카드, limit 는 한도다. 한도의 꼴이 틀리면
 * 자리가 없다
 */
export function seatCards(o: { list: SeatListJson; visible: ReadonlySet<string>; seated: readonly string[]; limit: number }): string[] {
	const visible: DeckCard[] = [];
	for (const deck of o.list.decks) {
		if (!o.visible.has(deck.id)) continue;
		const id = DeckId.parse(deck.id);
		const segments = SegmentCount.parse(deck.segmentCount);
		if (id instanceof InvalidValue || segments instanceof InvalidValue) continue;
		visible.push(new DeckCard(id, segments));
	}
	const seated = o.seated.map((raw) => DeckId.parse(raw)).filter((id) => id instanceof DeckId);
	const limit = PlayerLimit.parse(o.limit);
	return seatPlayers({ visible, seated, limit: limit instanceof InvalidValue ? PlayerLimit.NONE : limit }).map((id) => id.text);
}

/** 16:9 무대 틀 안에서 플레이어가 차지하는 폭과 높이의 몫(0 보다 크고 1 이하). canvas 는 목록의 덱 캔버스다(꼴이 틀리면 틀을 채운다) */
export function stageBoxOf(canvas: { w: number; h: number }): { width: number; height: number } {
	const aspect = Aspect.parse(canvas.w, canvas.h);
	const box = aspect instanceof InvalidValue ? StageBox.FULL : fitStage(aspect, Aspect.CARD_FRAME);
	return { width: box.width.part, height: box.height.part };
}

/** 그림 자리의 상태. segmentCount 는 목록의 구간 수다(꼴이 틀리면 구간이 없는 것으로 본다) */
export function pictureOf(segmentCount: number, frame: CardFrame): CardPicture {
	const segments = SegmentCount.parse(segmentCount);
	return segments instanceof InvalidValue ? new PictureNoSegments() : cardPicture(segments, frame);
}

/** 그림 자리의 상태를 화면의 속성(data-picture)에 적는 이름 */
export function pictureName(picture: CardPicture): 'drawing' | 'drawn' | 'unseated' | 'failed' | 'no-segments' {
	if (picture instanceof PictureDrawing) return 'drawing';
	if (picture instanceof PictureDrawn) return 'drawn';
	if (picture instanceof PictureUnseated) return 'unseated';
	if (picture instanceof PictureFailed) return 'failed';
	if (picture instanceof PictureNoSegments) return 'no-segments';
	const unreachable: never = picture;
	return unreachable;
}

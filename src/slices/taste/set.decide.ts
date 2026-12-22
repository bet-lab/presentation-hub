import { MissingItem, MissingPiece, type RefSet } from './set.model.ts';
import type { ItemPieces } from './set.values.ts';

/** 원래 차례대로 검사한다. 항목이 없으면 그 안의 조각까지 오류로 세지 않는다. */
export function checkMembers(group: RefSet, items: ItemPieces): (MissingItem | MissingPiece | null)[] {
	return group.members.map(({ item, piece }) => {
		if (!items.hasItem(item)) return new MissingItem(item);
		if (piece && !items.hasPiece(item, piece)) return new MissingPiece(item, piece);
		return null;
	});
}

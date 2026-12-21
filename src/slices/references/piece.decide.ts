/** 항목에서 실제로 선택 가능한 조각과 원본 참조를 결정한다. */
import { Asset, Deck, Effect, Site, Taste, type LibraryItem } from './item.model.ts';
import { PieceId, type ItemId, type OriginalIds } from './item.values.ts';

/** 임의의 page-숫자나 등록하지 않은 template을 받지 않는다. */
export function pieces(item: LibraryItem): readonly PieceId[] {
	if (item instanceof Deck) return [...PieceId.deck, ...item.pages];
	if (item instanceof Taste) return item.templates;
	if (item instanceof Site || item instanceof Effect || item instanceof Asset) return [];
	const exhaustive: never = item;
	return exhaustive;
}

/** 같은 판의 원본 목록에서 찾지 못한 id만 돌려준다. 가공한 항목끼리의 순환도 막는다. */
export function missingOriginal(item: LibraryItem, originals: OriginalIds): ItemId | null {
	if (item instanceof Site || item instanceof Deck || item instanceof Effect) return null;
	if (item instanceof Taste || item instanceof Asset) {
		return originals.has(item.from) ? null : item.from;
	}
	const exhaustive: never = item;
	return exhaustive;
}

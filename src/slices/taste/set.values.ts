import { slug } from './taste.values.ts';

/** 조각은 항목 안에서만 유일하다. 항목이 없으면 빈 조각 목록과 구별한다. */
export type PieceListJson = { id: string; pieces: readonly string[] };

export class ItemId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(text: string): ItemId | null {
		return /^(?:site|deck|effect|asset|taste)-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(text) ? new ItemId(text) : null;
	}
}

export class PieceId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(text: string): PieceId | null {
		return slug.test(text) ? new PieceId(text) : null;
	}
}

export class ItemPieces {
	private readonly entries: ReadonlyMap<string, ReadonlySet<string>>;

	constructor(items: readonly PieceListJson[]) {
		this.entries = new Map(items.map(({ id, pieces }) => [id, new Set(pieces)]));
	}

	hasItem(item: ItemId): boolean {
		return this.entries.has(item.text);
	}

	hasPiece(item: ItemId, piece: PieceId): boolean {
		return this.entries.get(item.text)?.has(piece.text) ?? false;
	}
}

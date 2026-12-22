/** 화면이 읽는 JSON. 묶음과 진술은 조립자가 연결한 취향 경계에서만 해석한다. */
import { itemPieces, readItems, type LibraryItemJson, type ItemPatchJson } from './item.wire.ts';
import { readReasons, reasonBook, type ReasonsJson } from './reasons.wire.ts';
import { envelope } from './screen.wire.ts';
import type { ReferenceTarget } from './ports.ts';

/** 묶음의 각 자리는 같은 항목의 서로 다른 조각일 수도 있다. */
export type Group = {
	id: string; name: string; about: [string, string][];
	members: { item: string; piece?: string; note?: string }[];
};
/** 진술의 근거와 범위는 수정하지 않는다. */
export type Statement = {
	id: string; text: string; basis: 'said' | 'guess'; state: 'confirmed' | 'open' | 'rejected';
	from?: string; scope?: string;
};
/** 한 번에 한 동작만 전송한다. */
export type StatementPatch = { text: string } | { state: 'confirmed' | 'rejected' };
/** 허용된 묶음·진술과 참조 형식은 배선에서 주입한다. */
export type Readers = {
	group(id: string, raw: unknown, targets: ReferenceTarget[]): Group | null;
	statement(id: string, raw: unknown, groups: string[]): Statement | null;
	format(raw: unknown): string | null;
};
/** API의 쓰기 허용 여부와 같은 판의 목록을 함께 바꾼다. */
export type Catalog = {
	items: LibraryItemJson[]; reasons: ReasonsJson; sets: Group[]; statements: Statement[]; writable: boolean;
	canvasVersions?: Record<string, string>;
};

/** 같은 응답에서 읽은 항목, 조각, 묶음만 교차 참조하게 한다. */
export function readCatalog(raw: unknown, readers: Readers): Catalog | null {
	const files = envelope(raw);
	if (!files) return null;
	const reasons = readReasons('library/reasons.json', files.reasons);
	if (!reasons.ok) return null;
	const result = readItems(files.items.map((item) => ({
		file: `library/items/${item.id}.json`, raw: item
	})), reasonBook(reasons.value));
	if (!result.ok) return null;
	const items = result.value;
	const { canvasVersions } = files;
	if (canvasVersions) {
		const canvases = items.filter((item) => item.kind === 'taste');
		if (canvases.length !== Object.keys(canvasVersions).length || canvases.some((item) => !canvasVersions[item.id])) return null;
	}
	const targets = items.map((item) => ({ id: item.id, pieces: itemPieces(item) }));
	const sets: Group[] = [];
	for (const item of files.sets) {
		const group = readers.group(item.id, item, targets);
		if (!group) return null;
		sets.push(group);
	}
	const statements: Statement[] = [];
	const ids = sets.map((group) => group.id);
	for (const item of files.statements) {
		const statement = readers.statement(item.id, item, ids);
		if (!statement) return null;
		statements.push(statement);
	}
	return { items, reasons: reasons.value, sets, statements, writable: files.writable, canvasVersions };
}

/** 소속과 관계없는 항목은 고유 id로, 묶음 안에서는 같은 항목의 각 자리를 따로 식별한다. */
export type Tile = {
	key: string; item: LibraryItemJson; piece?: string; note?: string; member?: number;
};

/** 전체 목록과 달리 묶음은 파일 이름순으로 정렬하거나 중복을 없애지 않는다. */
export function tiles(items: LibraryItemJson[], group?: Group): Tile[] {
	if (!group) return items.map((item) => ({ item, key: item.id }));
	const index = new Map(items.map((item) => [item.id, item]));
	const counts = new Map<string, number>();
	return group.members.flatMap((member, position) => {
		const item = index.get(member.item);
		if (!item) return [];
		const key = item.id + '/' + (member.piece ?? '');
		const count = (counts.get(key) ?? 0) + 1;
		counts.set(key, count);
		return [{ ...member, key: key + '/' + count, item, member: position + 1 }];
	});
}

/** 미정도 눌러 취소할 수 있다. 까닭은 판정 방향에 속한다. */
export function marking(item: LibraryItemJson, patch: ItemPatchJson | null) {
	const marks = { ...item.marks, ...patch?.marks };
	return {
		favorite: patch?.favorite ?? item.favorite ?? false, like: marks.like ?? null,
		reasons: marks.reasons ?? [], note: marks.note ?? ''
	};
}

/** 변경한 칸만 보낸다. 이웃의 메모나 즐겨찾기를 이전 값으로 덮지 않는다. */
export function changes(item: LibraryItemJson, next: ReturnType<typeof marking>): ItemPatchJson | null {
	const base = marking(item, null);
	const marks: NonNullable<ItemPatchJson['marks']> = {};
	if (next.like !== base.like) marks.like = next.like;
	if (next.like !== base.like || JSON.stringify(next.reasons) !== JSON.stringify(base.reasons)) marks.reasons = next.reasons;
	if (next.note !== base.note) marks.note = next.note;
	const patch: ItemPatchJson = {};
	if (Object.keys(marks).length) patch.marks = marks;
	if (next.favorite !== base.favorite) patch.favorite = next.favorite;
	return Object.keys(patch).length ? patch : null;
}

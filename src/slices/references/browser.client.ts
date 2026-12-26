/** 화면이 읽는 JSON. 묶음과 진술은 조립자가 연결한 취향 경계에서만 해석한다. */
import { itemPieces, readItems, type LibraryItemJson, type ItemPatchJson } from './item.wire.ts';
import { readReasons, reasonBook, type ReasonsJson } from './reasons.wire.ts';
import { envelope, readLinks } from './screen.wire.ts';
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
	items: LibraryItemJson[]; reasons: ReasonsJson; sets: Group[]; statements: (Statement & { tag: string })[];
	writable: boolean; held: boolean;
	canvasVersions?: Record<string, string>;
	links: ReturnType<typeof readLinks>;
	/** 항목과 묶음 파일의 태그. 화면이 본 판만 고치고 지우게 한다. 열쇠는 items/이름과 sets/이름이고, 태그가 없는 항목은 파일을 읽어야 고칠 수 있다. */
	tags: ReadonlyMap<string, string>;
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
	const statements: Catalog['statements'] = [];
	const tags = new Map(files.statementTags.map(({ id, tag }) => [id, tag]));
	const ids = sets.map((group) => group.id);
	for (const item of files.statements) {
		const statement = readers.statement(item.id, item, ids);
		const tag = tags.get(item.id);
		if (!statement || statement.id !== item.id || !tag) return null;
		statements.push({ ...statement, tag });
	}
	return {
		items, reasons: reasons.value, sets, statements, writable: files.writable, held: files.held, canvasVersions,
		links: readLinks(raw), tags: new Map(files.fileTags.map(({ path, tag }) => [path, tag]))
	};
}

/** 소속과 관계없는 항목은 고유 id로, 묶음 안에서는 같은 항목의 각 자리를 따로 식별한다. */
export type Tile = {
	key: string; item: LibraryItemJson; piece?: string; note?: string; member?: number;
	/** 검색어를 찾은 쪽. piece 도 그 쪽을 가리킨다. */
	found?: number;
};

/** 전체 목록은 파일 이름순이다. 묶음은 정렬하거나 중복을 없애지 않는다. */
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

/** 고른 까닭은 초안의 방향에 속한다. 고치지 않은 칸은 최신 원문을 보여 준다. */
export function marking(item: LibraryItemJson, patch: ItemPatchJson | null, latest = item) {
	const voting = patch?.marks?.like !== undefined || patch?.marks?.reasons !== undefined;
	const marks = { ...(voting ? item : latest).marks, ...patch?.marks };
	return {
		favorite: patch?.favorite ?? latest.favorite ?? false, like: marks.like ?? null,
		reasons: marks.reasons ?? [], note: patch?.marks?.note ?? latest.marks?.note ?? ''
	};
}

/** 목록에 적을 판정. 저장하지 않은 초안이면 그 상태까지 잇는다. */
export function verdict(mark: ReturnType<typeof marking>, unsaved?: string) {
	return [mark.like === null ? '' : mark.like ? '좋아요' : '싫어요', mark.favorite ? '즐겨찾기' : '', unsaved].filter(Boolean).join(' · ');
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

/** 다시 읽은 뒤 건드린 칸만 최신 원문과 비교한다. 같은 값이 된 이웃 칸의 초안도 임의로 버리지 않는다. */
export function reviseJudgment(
	base: LibraryItemJson, draft: ItemPatchJson | null, latest: LibraryItemJson, edit: Partial<ReturnType<typeof marking>>
): ItemPatchJson | null {
	const next = { ...marking(base, draft, latest), ...edit };
	const delta = changes(latest, next);
	const vote = edit.like !== undefined || edit.reasons !== undefined ? delta?.marks : draft?.marks;
	const note = (edit.note !== undefined ? delta : draft)?.marks?.note;
	const favorite = (edit.favorite !== undefined ? delta : draft)?.favorite;
	const marks: NonNullable<ItemPatchJson['marks']> = {};
	if (vote?.reasons !== undefined || vote?.like !== undefined) {
		marks.like = next.like;
		marks.reasons = next.reasons;
	}
	if (note !== undefined) marks.note = note;
	const patch: ItemPatchJson = {};
	if (Object.keys(marks).length) patch.marks = marks;
	if (favorite !== undefined) patch.favorite = favorite;
	return Object.keys(patch).length ? patch : null;
}

/** 까닭만 고쳐도 방향은 초안의 일부다. 나머지 칸은 승인한 판에서 바뀐 것만 보낸다. 직접 적어 목록에 없는 이유는 목록에도 더해 달라고 밝힌다. */
export function prepareJudgment(base: LibraryItemJson, draft: ItemPatchJson, latest: LibraryItemJson, book?: ReasonsJson) {
	const choice = marking(base, draft, latest);
	const before = latest.marks?.like;
	// 반전 저장은 서버에서 까닭을 비운다. 새 방향을 확인한 다음 사용자가 까닭을 따로 저장한다.
	const split = before != null && before !== choice.like && choice.reasons.length > 0;
	const remaining: ItemPatchJson | null = split ? { marks: { reasons: choice.reasons } } : null;

	function difference(value: LibraryItemJson) {
		const next = marking(base, draft, value);
		if (split) next.reasons = [];
		return changes(value, next);
	}

	// 이미 같은 값이어도 사용자가 승인한 태그가 여전히 유효한지 확인한다.
	const patch = difference(latest) ?? draft;
	const known = book && (choice.like ? book.like : book.dislike);
	const newReasons = patch.marks?.reasons?.filter((word) => known && !known.includes(word)) ?? [];
	return {
		patch: newReasons.length ? { ...patch, newReasons } : patch,
		remaining,
		matches: (value: LibraryItemJson) => difference(value) === null
	};
}

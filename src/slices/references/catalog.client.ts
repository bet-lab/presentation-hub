/** 조립부에 공개하는 동기 경계. 한 판의 입력만 받고 파일을 직접 읽거나 쓰지 않는다. */
import { issue, REASONS_PATH } from './file.values.ts';
import { decodeFile, itemPath, referenceInputs } from './files.wire.ts';
import { editItem, itemMediaUses, itemPieces, readItems, sameMarking, type LibraryItemJson } from './item.wire.ts';
import type { ChangeItem, HasReference, ReferenceFile, ReferenceResult, ReferenceTarget } from './ports.ts';
import { readReasons, reasonBook, type ReasonsJson } from './reasons.wire.ts';

export { decodeFile as decodeLibraryJson, itemPath, itemPieces, readReasons };
export type { LibraryItemJson, ItemPatchJson } from './item.wire.ts';
export type { ReasonsJson } from './reasons.wire.ts';
export type { ChangeItem, HasReference, ReferenceFile, ReferenceIssue, ReferenceResult, ReferenceTarget } from './ports.ts';

/** targets는 묶음과 요청에서 쓴다. hashes는 같은 원본을 한 번씩만 담는 접두사 없는 목록이다. */
export type ReferenceCatalog = {
	items: LibraryItemJson[];
	reasons: ReasonsJson;
	targets: ReferenceTarget[];
	hashes: string[];
};

/** 사용처는 검사에만 넘기고 조회와 편집에 쓰는 목록에는 넣지 않는다. */
export function withMediaUses<T extends ReferenceCatalog>(result: ReferenceResult<T>) {
	return result.ok ? { ...result, mediaUses: result.value.items.flatMap(itemMediaUses) } : result;
}

/** 원본이 없는 항목을 읽지 않도록 같은 판의 원본 id와 까닭을 주입한다. 까닭이 다른 판의 것이면 null을 넘겨 대조하지 않는다. */
export function readLibraryItem(
	path: string, raw: unknown, reasons: ReasonsJson | null, originals: readonly string[]
): ReferenceResult<LibraryItemJson> {
	const parsed = reasons && readReasons(REASONS_PATH, reasons);
	if (parsed && !parsed.ok) return parsed;
	const result = readItems([{ file: path, raw }], parsed && reasonBook(parsed.value), originals);
	if (!result.ok) return result;
	return { ok: true, value: result.value[0] };
}

/** 허용된 칸의 변경만 내며, 잘못된 원본을 덮어써서 수리하지 않는다. */
export function editLibraryItem(
	path: string, raw: unknown, patch: unknown, reasons: ReasonsJson, originals: readonly string[]
): ReferenceResult<LibraryItemJson> {
	const current = readLibraryItem(path, raw, reasons, originals);
	if (!current.ok) return current;
	return editItem(path, current.value, patch, reasonBook(reasons));
}

/** 목록 전체가 유효할 때만 편집, 참조 검사와 매체 동기화에 같은 결과를 공급한다. */
export function readReferences(files: readonly ReferenceFile[]): ReferenceResult<ReferenceCatalog> {
	const input = referenceInputs(files);
	const reasons = readReasons(REASONS_PATH, input.reasons);
	const result = readItems(input.items, reasons.ok ? reasonBook(reasons.value) : null);
	if (!reasons.ok || !result.ok || input.issues.length) {
		const issues = [...input.issues, ...(reasons.ok ? [] : reasons.issues), ...(result.ok ? [] : result.issues)];
		return { ok: false, issues };
	}
	const items = result.value;
	const targets = items.map((item) => ({ id: item.id, pieces: itemPieces(item) }));
	const hashes = [...new Set(items.flatMap((item) => item.media.map((ref) => ref.slice('media:'.length))))];
	return { ok: true, value: { items, reasons: reasons.value, targets, hashes } };
}

/** 같은 판에서 만든 조각 목록과 이름을 정확히 대조한다. */
export const hasReference: HasReference = (targets, target) =>
	targets.some(({ id, pieces }) => id === target.item && (target.piece === undefined || pieces.includes(target.piece)));

/** 서버가 고정한 한 판에서 기존 파일 하나를 골라 UTF-8 변경 후보만 돌려준다. */
export const changeItem: ChangeItem = (files, id, patch) => {
	const path = itemPath(id);
	if (path === null) return { ok: false, issues: [issue('library/items', '/id', 'item-id', '항목 id가 잘못됐다.')] };
	if (patch.byteLength > 64 * 1024) {
		return { ok: false, issues: [issue(path, '', 'patch-size', '변경 요청은 64 KiB 이하여야 한다.')] };
	}
	const input = decodeFile(path, patch);
	if (!input.ok) return input;
	const catalog = readReferences(files);
	if (!catalog.ok) return catalog;
	const current = catalog.value.items.find((item) => item.id === id);
	const source = files.find((file) => file.path === path);
	if (!current || !source) return { ok: false, issues: [issue(path, '', 'missing-item', '변경할 항목이 없다.')] };
	const result = editItem(path, current, input.value, reasonBook(catalog.value.reasons));
	if (!result.ok) return result;
	if (sameMarking(current, result.value)) return { ok: true, value: source };
	const edited = { path, bytes: rewrite(source.bytes, result.value) };
	if (!result.added.length) return { ok: true, value: edited };
	const list = result.value.marks?.like ? 'like' : 'dislike';
	const { reasons } = catalog.value;
	const book = { ...reasons, [list]: [...reasons[list], ...result.added] };
	const before = files.find((file) => file.path === REASONS_PATH)?.bytes ?? new TextEncoder().encode('\n');
	return { ok: true, value: { ...edited, with: [{ path: REASONS_PATH, bytes: rewrite(before, book) }] } };
};

/** 제목 등 다른 줄을 건드리지 않도록 원문의 들여쓰기와 줄바꿈도 따른다. */
function rewrite(source: Uint8Array, value: unknown) {
	const original = new TextDecoder().decode(source);
	const indent = /^\s*\{\r?\n([ \t]*)"/.exec(original)?.[1] ?? '\t';
	const newline = original.includes('\r\n') ? '\r\n' : '\n';
	const text = JSON.stringify(value, null, indent).replaceAll('\n', newline);
	return new TextEncoder().encode(text + (original.endsWith('\n') ? newline : ''));
}

/** 지운 커밋을 지목해 되돌릴 자리를 찾는다. 폴더 하나가 하나인 자료(덱, 최종본, 장면, 테마)는 커밋 하나로 지우는 일도 여기서 한다. */
import { createHash } from 'node:crypto';
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { unknownInFolder } from './deleted-decks.server.ts';
import { gitText } from '../../platform/git.server.ts';
import { blob, difference, inHistory, lastChange, onlyParent, treeOf, type ReadonlyTree, type Tree } from './objects.server.ts';
import type { ValidateWrite } from './ports.ts';
import type { WriteTransaction } from './transaction.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import type { FileChange, WriteReport } from './write.wire.ts';
import { ObjectName } from './write.values.ts';

/** 폴더에 든 파일의 이름과 내용이 모두 같을 때만 같은 태그다. 화면이 본 뒤에 고친 폴더는 지우지 않는다. */
export function folderTags(entries: ReadonlyTree, kind: 'scenes' | 'themes'): Map<string, string> {
	const hashes = new Map<string, ReturnType<typeof createHash>>();
	for (const [path, { mode, oid }] of entries) {
		const [root, id, file] = path.split('/');
		if (root !== kind || !id || !file) continue;
		const hash = hashes.get(id) ?? createHash('sha256');
		hashes.set(id, hash.update(path + '\0' + mode + '\0' + oid + '\0'));
	}
	return new Map([...hashes].map(([id, hash]) => [id, '"' + hash.digest('hex') + '"']));
}

type Site = { writer: WriterCheckout; tx: WriteTransaction; head: string };

/** 파일만 지운 커밋이다. parent는 그 부모이고 paths는 지운 경로다. */
type Removed = { commit: ObjectName; parent: ObjectName; paths: string[] };

/** 파일을 지우기만 한 커밋이면 그 부모와 지운 경로다. 합친 커밋과 파일을 더하거나 고친 커밋은 되돌리지 않는다. */
export async function removedBy(site: Checkout, head: string, input: string): Promise<Removed | null> {
	const [commit, current] = [input, head].map((name) => ObjectName.parse(name, site.format));
	if (!commit || !current || !await inHistory(site, commit, current)) return null;
	const parent = await onlyParent(site, commit);
	if (!parent) return null;
	const after = await treeOf(site, commit);
	const paths = difference(await treeOf(site, parent), after);
	return paths.length && !paths.some((path) => after.has(path)) ? { commit, parent, paths } : null;
}

const TRAILER = 'Hub-Removal: ';
/** 삭제한 커밋의 글이다. 제목은 그대로 두고 본문에 화면이 보낸 번호를 적는다. */
export const removalMessage = (title: string, number: string | null) => number === null ? title : title + '\n\n' + TRAILER + number;

/** 지운 자리다. 장면과 테마는 폴더가 하나의 자료라 폴더로 본다. 지운 뒤에 다른 파일이 새로 생겨도 되돌릴 수 없다. */
const placeOf = (path: string) => /^(?:scenes|themes)\/[^/]+/.exec(path)?.[0] ?? path;

/**
 * 그 번호의 삭제를 찾는다. 지운 자리를 그 뒤에 다시 바꿨으면 changed가 참이고 커밋을 주지 않는다. 되돌렸다가 다른 창이 다시 지운 것도 바꾼 것이다.
 * 그 커밋을 주면 물은 화면이 남의 삭제를 되돌리게 된다. 다른 커밋이 번호를 옮겨 적었으면 어느 것이 그 삭제인지 가리지 않고 바뀐 것으로 본다.
 */
export async function findRemoval(site: Checkout, head: string, number: string): Promise<{ commit: string } | { commit: null; changed: boolean }> {
	const [found, ...copies] = (await gitText(site.root, ['rev-list', '--grep=^' + TRAILER + number + '$', head])).split('\n');
	if (copies.length) return { commit: null, changed: true };
	const [removed, current] = [found ? await removedBy(site, head, found) : null, ObjectName.parse(head, site.format)];
	if (!removed || !current) return { commit: null, changed: false };
	const places = new Set(removed.paths.map(placeOf));
	const taken = [...(await treeOf(site, current)).keys()].some((path) => places.has(placeOf(path)));
	const changed = taken || await touchedSince(site, head, removed);
	return changed ? { commit: null, changed } : { commit: removed.commit.text };
}

/** 지운 뒤에 같은 자리를 다시 바꾼 커밋이 있는지. 되돌렸다가 다시 지운 자료를 앞의 삭제로 되돌리면 뒤의 삭제가 없던 일이 된다. */
export async function touchedSince(site: Checkout, head: string, { commit, paths }: Pick<Removed, 'commit' | 'paths'>): Promise<boolean> {
	const current = ObjectName.parse(head, site.format);
	return !current || await lastChange(site, current, paths, commit) !== null;
}

/** 이 폴더만 통째로 지운 커밋이면 그 부모다. main은 폴더마다 있는 파일이다. 합친 커밋과 다른 파일까지 바꾼 커밋은 되돌리지 않는다. */
export async function beforeRemoval(
	site: Checkout, head: string, input: string, { folder, main }: { folder: string; main: string }
): Promise<ObjectName | null> {
	const [commit, current] = [input, head].map((name) => ObjectName.parse(name, site.format));
	if (!commit || !current || !await inHistory(site, commit, current)) return null;
	const parent = await onlyParent(site, commit);
	if (!parent) return null;
	const [before, after] = [await treeOf(site, parent), await treeOf(site, commit)];
	const inside = (path: string) => path.startsWith(folder + '/');
	return before.has(folder + '/' + main) && ![...after.keys()].some(inside) && difference(before, after).every(inside) ? parent : null;
}

const under = (tree: Tree, folders: readonly string[]) =>
	[...tree.keys()].filter((path) => folders.some((folder) => path.startsWith(folder + '/')));

/** 지우기 앞의 폴더에 있던 파일 전부와 그 실행 비트다. */
export async function filesBefore(site: Checkout, commit: ObjectName, folders: readonly string[]) {
	const tree = await treeOf(site, commit);
	const files: { path: string; bytes: Uint8Array; mode: NonNullable<FileChange['mode']> }[] = [];
	for (const path of under(tree, folders)) {
		const entry = tree.get(path);
		if (entry) files.push({ path, bytes: await blob(site, entry), mode: entry.mode });
	}
	return files;
}

/** 저장을 시도했으면 그 결과와 지운 경로다. 커밋에 없는 파일이 폴더에 있으면 시도하지 않고 그 폴더와 이름을 준다. */
export async function removeFolders(
	{ writer, tx, head }: Site, folders: readonly string[], message: string, validate?: ValidateWrite
): Promise<{ unknown: string; folder: string } | { report: WriteReport; paths: string[] }> {
	const site = await bindCheckout(writer);
	const commit = ObjectName.parse(head, site.format);
	if (!commit) throw new Error('삭제할 폴더의 커밋을 확인할 수 없습니다.');
	const tree = await treeOf(site, commit);
	const strange = () => {
		for (const folder of folders) {
			const unknown = unknownInFolder(site, folder, tree);
			if (unknown) return { unknown, folder };
		}
		return null;
	};
	const found = strange();
	if (found) return found;
	const paths = under(tree, folders);
	const report = await tx.save({ expected: head, changes: paths.map((path) => ({ path, bytes: null })), message, validate, folders });
	// 후보를 검사하는 동안 폴더에 새 파일이 생기면 브랜치를 옮기기 전에 멈춘다.
	const added = report.problem === 'conflict' && report.head === head ? strange() : null;
	return added ?? { report, paths };
}

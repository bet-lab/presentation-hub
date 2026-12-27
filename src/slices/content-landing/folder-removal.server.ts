/** 지운 커밋을 지목해 되돌릴 자리를 찾는다. 폴더 하나가 하나인 자료(덱, 최종본, 장면)는 커밋 하나로 지우는 일도 여기서 한다. */
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { unknownInFolder } from './deleted-decks.server.ts';
import { blob, difference, inHistory, onlyParent, treeOf, type Tree } from './objects.server.ts';
import type { ValidateWrite } from './ports.ts';
import type { WriteTransaction } from './transaction.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import type { FileChange, WriteReport } from './write.wire.ts';
import { ObjectName } from './write.values.ts';

type Site = { writer: WriterCheckout; tx: WriteTransaction; head: string };

/** 파일을 지우기만 한 커밋이면 그 부모와 지운 경로다. 합친 커밋과 파일을 더하거나 고친 커밋은 되돌리지 않는다. */
export async function removedBy(site: Checkout, head: string, input: string): Promise<{ parent: ObjectName; paths: string[] } | null> {
	const [commit, current] = [input, head].map((name) => ObjectName.parse(name, site.format));
	if (!commit || !current || !await inHistory(site, commit, current)) return null;
	const parent = await onlyParent(site, commit);
	if (!parent) return null;
	const after = await treeOf(site, commit);
	const paths = difference(await treeOf(site, parent), after);
	return paths.length && !paths.some((path) => after.has(path)) ? { parent, paths } : null;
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
	const report = await tx.save({ expected: head, changes: paths.map((path) => ({ path, bytes: null })), message, validate });
	// 후보를 검사하는 동안 폴더에 새 파일이 생기면 브랜치를 옮기기 전에 멈춘다.
	const added = report.problem === 'conflict' && report.head === head ? strange() : null;
	return added ?? { report, paths };
}

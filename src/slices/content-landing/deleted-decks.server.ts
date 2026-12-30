/**
 * 목록이 decks/<id> 폴더를 덱으로 읽으므로, 마지막 파일과 함께 사라질 덱 폴더를 확인한다. 폴더 하나가 하나인 최종본(finals/<id>)도 같은
 * 규칙으로 걷는다.
 */
import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import type { Tree } from './objects.server.ts';
import { locate } from './worktree.server.ts';
import type { WriteRecord } from './write.model.ts';
import { WritePath } from './write.values.ts';

const itemFolder = (name: string) => /^(?:decks|finals)\/[^/]+(?=\/)/.exec(name)?.[0];
/** 이 파일이 사라지면 그 폴더의 덱이나 최종본이 없어진 것이다. */
const itemFile = (name: string) => /^(?:decks\/[^/]+\/deck|finals\/[^/]+\/final)\.json$/.test(name);

/** 비어 있거나 Git에서 무시하는 파일만 든 폴더도 기존 덱의 자리다. */
export function available(root: string, id: string, folder: 'decks' | 'finals' | 'themes' = 'decks') {
	const items = join(root, folder);
	const parent = lstatSync(items, { throwIfNoEntry: false });
	return !parent || (parent.isDirectory() && !lstatSync(join(items, id), { throwIfNoEntry: false }));
}

/** Finder는 폴더를 열기만 해도 이 파일을 남긴다. 같은 이름의 폴더와 링크는 사람이 만든 것이다. */
const finderFile = (dir: string, name: string) => name === '.DS_Store' && lstatSync(join(dir, name)).isFile();

const isFolder = (path: string) => !!lstatSync(path, { throwIfNoEntry: false })?.isDirectory();

/** 지운 덱을 되돌릴 자리인지 본다. 폴더가 남았어도 든 것이 없으면 덮을 것이 없다. decks나 그 폴더가 링크면 저장소 밖일 수 있어 따라가지 않는다. */
export function vacant(root: string, id: string): boolean {
	if (available(root, id)) return true;
	const items = join(root, 'decks');
	const folder = join(items, id);
	return isFolder(items) && isFolder(folder) && readdirSync(folder).every((name) => finderFile(folder, name));
}

/** Finder 등이 만든 한글 이름은 디스크에는 풀어 적은 꼴(NFD)로, Git에는 완성형(NFC)으로 남는다. 두 쪽을 완성형으로 견준다. */
const nfc = (name: string) => name.normalize('NFC');

/** 커밋에 없는 첫 파일이나 폴더를 받은 폴더 기준의 이름으로 돌려준다. 커밋한 파일이 없는 하위 폴더도 여기에 든다. */
export function unknownInFolder(site: Checkout, folder: string, tree: Tree): string | null {
	checkAnchor(site);
	const files = new Set([...tree.keys()].filter((name) => name.startsWith(folder + '/')).map(nfc));
	const walk = (dir: string): string | null => {
		const full = join(site.root, dir);
		const seen = new Set<string>();
		for (const name of readdirSync(full).sort()) {
			if (finderFile(full, name)) continue;
			const path = nfc(dir + '/' + name);
			// Linux에는 글자가 같은 두 이름이 따로 있을 수 있다. 그 가운데 하나는 커밋에 없다.
			const twin = seen.has(path);
			seen.add(path);
			if (!twin && files.has(path)) continue;
			const known = !twin && [...files].some((file) => file.startsWith(path + '/')) && lstatSync(join(full, name)).isDirectory();
			const found = known ? walk(dir + '/' + name) : path.slice(folder.length + 1);
			if (found) return found;
		}
		return null;
	};
	return walk(folder);
}

/** 이 폴더들에 커밋한 파일만 있는지. 폴더를 읽을 수 없으면 아니라고 답한다. */
export function onlyCommitted(site: Checkout, folders: readonly string[], tree: Tree): boolean {
	try {
		return folders.every((folder) => unknownInFolder(site, folder, tree) === null);
	} catch {
		return false;
	}
}

/** 다른 파일이 남는 덱과 decks 자체는 대상이 아니다. 파일을 이미 지운 뒤에도 기록에서 같은 목록을 얻는다. */
function removedFolders(record: WriteRecord, tree: Tree): Map<string, WritePath> {
	const removed = new Set<string>();
	for (const { text } of record.paths) {
		if (itemFile(text) && !tree.has(text)) removed.add(dirname(text));
	}
	const folders = new Map<string, WritePath>();
	if (!removed.size) return folders;
	for (const name of tree.keys()) {
		const folder = itemFolder(name);
		if (folder) removed.delete(folder);
	}
	for (const path of record.paths) {
		const root = itemFolder(path.text);
		if (!root || !removed.has(root)) continue;
		// 각 폴더의 바로 아래 경로 하나를 보관한다. locate가 그 폴더까지 모든 조상을 확인한다.
		let child: WritePath | null = path;
		while (child) {
			const dir = dirname(child.text);
			if (folders.has(dir)) break;
			folders.set(dir, child);
			if (dir === root) break;
			child = WritePath.parse(dir);
		}
	}
	return folders;
}

/** 이 저장으로 비었을 수 있는 폴더와, 그 바로 아래에 있던 경로 하나다. 하위 폴더가 상위보다 먼저 온다. */
function emptiedFolders(record: WriteRecord, tree: Tree): [string, WritePath][] {
	const emptied = new Map<string, WritePath>();
	for (const path of record.paths) {
		if (tree.has(path.text)) continue;
		if (/^decks\/[^/]+\/requests\/[^/]+$/.test(path.text)) emptied.set(dirname(path.text), path);
		// 장면·테마 안의 하위 폴더도 걷되 맨 위 뿌리는 남긴다.
		const root = /^(scenes|themes)\/[^/]+\//.exec(path.text)?.[1];
		let child: WritePath | null = root ? path : null;
		while (child && dirname(child.text) !== root) {
			emptied.set(dirname(child.text), child);
			child = WritePath.parse(dirname(child.text));
		}
	}
	if (emptied.size) {
		for (const name of tree.keys()) for (let dir = dirname(name); dir !== '.'; dir = dirname(dir)) emptied.delete(dir);
	}
	return [...emptied].sort(([a], [b]) => b.length - a.length);
}

/**
 * 덱의 마지막 요청을 거두거나 장면을 지우면 빈 폴더가 남는다. 요청 폴더를 그대로 두면 나중에 그 덱을 지울 때 허브가 모르는 폴더로 걸린다.
 * 비었을 때만 걷고, 걷지 못해도 저장은 끝난 것이다.
 */
export function pruneEmptied(site: Checkout, record: WriteRecord, tree: Tree) {
	for (const [, path] of emptiedFolders(record, tree)) {
		try {
			const file = locate(site, path, false);
			if (!file) continue;
			const full = dirname(file);
			const names = readdirSync(full);
			if (!names.every((name) => finderFile(full, name))) continue;
			if (names.length) unlinkSync(join(full, '.DS_Store'));
			rmdirSync(full);
		} catch {
			// 다른 프로그램이 그 폴더를 쓰는 중이면 그대로 둔다.
		}
	}
}

/** 모르는 파일이나 빈 하위 폴더가 있으면 지우지 않는다. 마지막 단계에서만 확인한 폴더를 깊은 쪽부터 Finder 파일과 함께 지운다. */
export function checkDeletedDecks(site: Checkout, record: WriteRecord, tree: Tree, prune = false): boolean {
	const folders = removedFolders(record, tree);
	if (!folders.size) return true;
	try {
		checkAnchor(site);
		const known = new Set([...folders.keys(), ...record.paths.map(path => path.text)].map(nfc));
		for (const [dir, child] of folders) {
			const file = locate(site, child, false);
			if (!file) continue;
			const full = dirname(file);
			const names = readdirSync(full).filter((name) => !finderFile(full, name)).map((name) => nfc(dir + '/' + name));
			if (new Set(names).size !== names.length || names.some((name) => !known.has(name))) return false;
		}
		if (prune) {
			for (const [, child] of [...folders].sort(([a], [b]) => b.length - a.length)) {
				const file = locate(site, child, false);
				if (!file) continue;
				const full = dirname(file);
				if (readdirSync(full).some((name) => finderFile(full, name))) unlinkSync(join(full, '.DS_Store'));
				rmdirSync(full);
			}
		}
		return true;
	} catch {
		return false;
	}
}

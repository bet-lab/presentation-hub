/** 목록이 decks/<id> 폴더를 덱으로 읽으므로, 마지막 파일과 함께 사라질 덱 폴더를 확인한다. */
import { readdirSync, rmdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import type { Tree } from './objects.server.ts';
import { locate } from './worktree.server.ts';
import type { WriteRecord } from './write.model.ts';
import { WritePath } from './write.values.ts';

const deckFolder = (name: string) => /^decks\/[^/]+(?=\/)/.exec(name)?.[0];

/** 다른 파일이 남는 덱과 decks 자체는 대상이 아니다. 파일을 이미 지운 뒤에도 기록에서 같은 목록을 얻는다. */
function removedFolders(record: WriteRecord, tree: Tree): Map<string, WritePath> {
	const decks = new Set<string>();
	for (const { text } of record.paths) {
		if (/^decks\/[^/]+\/deck\.json$/.test(text) && !tree.has(text)) decks.add(dirname(text));
	}
	const folders = new Map<string, WritePath>();
	if (!decks.size) return folders;
	for (const name of tree.keys()) {
		const folder = deckFolder(name);
		if (folder) decks.delete(folder);
	}
	for (const path of record.paths) {
		const root = deckFolder(path.text);
		if (!root || !decks.has(root)) continue;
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

/** 별도 파일이나 빈 하위 폴더도 지우지 않는다. 마지막 단계에서만 확인한 폴더를 깊은 쪽부터 하나씩 지운다. */
export function checkDeletedDecks(site: Checkout, record: WriteRecord, tree: Tree, prune = false): boolean {
	const folders = removedFolders(record, tree);
	if (!folders.size) return true;
	try {
		checkAnchor(site);
		const known = new Set([...folders.keys(), ...record.paths.map(path => path.text)]);
		for (const [dir, child] of folders) {
			const file = locate(site, child, false);
			if (!file) continue;
			for (const name of readdirSync(dirname(file))) {
				if (!known.has(dir + '/' + name)) return false;
			}
		}
		if (prune) {
			for (const [, child] of [...folders].sort(([a], [b]) => b.length - a.length)) {
				const file = locate(site, child, false);
				if (file) rmdirSync(dirname(file));
			}
		}
		return true;
	} catch {
		return false;
	}
}

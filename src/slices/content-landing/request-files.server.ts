/** 파일 편집자가 맡은 폴더와 검사를 위해 꺼낸 사본을 읽는다. 다른 폴더의 원문을 링크로 내주지 않는다. */
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { LibraryFile } from './ports.ts';
import { regularFile } from './worktree.server.ts';

export function readRequestFolder(contentRoot: string): LibraryFile[] {
	const root = realpathSync.native(contentRoot);
	const files: LibraryFile[] = [];
	function entries(path: string) {
		const dir = join(root, path);
		const stat = lstatSync(dir, { throwIfNoEntry: false });
		if (!stat) return [];
		if (!stat.isDirectory() || realpathSync.native(dir) !== dir) throw new Error('요청 폴더를 확인할 수 없습니다.');
		return readdirSync(dir, { withFileTypes: true });
	}
	function read(path: string) {
		for (const entry of entries(path)) {
			const file = path + '/' + entry.name;
			const source = regularFile(join(root, file));
			if (!source) throw new Error('요청을 읽는 동안 파일이 달라졌습니다.');
			files.push({ path: file, bytes: source.bytes });
		}
	}
	read('library/requests');
	for (const entry of entries('decks')) {
		if (entry.isDirectory()) read('decks/' + entry.name + '/requests');
	}
	return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

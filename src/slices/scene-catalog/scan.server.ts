import { readdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { toScanResult, type RawFolder, type ScanResult } from './catalog.wire.ts';

// 폴더와 파일 이름만 읽는다. 장면 코드는 돌리지 않는다.

const isInside = (dir: string, file: string): boolean => {
	const rel = relative(dir, file);
	return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

// 훑는 사이에 지워지거나 바뀐 항목은 없는 것으로 본다. 감시 중에 던지면 서버가 죽는다.
const GONE = new Set(['ENOENT', 'ENOTDIR', 'ELOOP']);

const orGone = async <T>(read: () => Promise<T>): Promise<T | null> => {
	try {
		return await read();
	} catch (error) {
		if (error instanceof Error && 'code' in error && typeof error.code === 'string' && GONE.has(error.code)) return null;
		throw error;
	}
};

// 링크는 따라가되 제자리 밖으로 나가는 것은 건너뛴다. 링크로 리포 밖의 폴더를 장면처럼 들여오지 못하게 한다.
const realDirInside = async (root: string, path: string): Promise<string | null> => {
	const real = await orGone(() => realpath(path));
	if (real === null || !isInside(root, real)) return null;
	const info = await orGone(() => stat(real));
	return info?.isDirectory() === true ? real : null;
};

const fileNames = async (dir: string): Promise<string[]> => {
	const entries = (await orGone(() => readdir(dir, { withFileTypes: true }))) ?? [];
	const names: string[] = [];
	for (const entry of entries) {
		if (entry.isFile()) {
			names.push(entry.name);
			continue;
		}
		if (!entry.isSymbolicLink()) continue;
		const real = await orGone(() => realpath(join(dir, entry.name)));
		const info = real === null ? null : await orGone(() => stat(real));
		if (real !== null && isInside(dir, real) && info?.isFile() === true) names.push(entry.name);
	}
	return names.toSorted();
};

const listRoot = async (rootDir: string): Promise<RawFolder[]> => {
	// 없는 뿌리는 빈 것으로 본다.
	const root = await orGone(() => realpath(rootDir));
	if (root === null) return [];
	const entries = (await orGone(() => readdir(root, { withFileTypes: true }))) ?? [];
	const folders: RawFolder[] = [];
	for (const entry of entries.toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
		if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
		const dir = await realDirInside(root, join(root, entry.name));
		if (dir !== null) folders.push({ name: entry.name, dir, files: await fileNames(dir) });
	}
	return folders;
};

/** 허브 뿌리와 내용 뿌리의 장면 폴더를 훑어 목록을 만든다. 같은 id 가 두 곳에 있으면 실패로 돌려준다. */
export async function scanScenes(roots: { hubScenes: string; contentScenes: string }): Promise<ScanResult> {
	const [hub, content] = await Promise.all([listRoot(roots.hubScenes), listRoot(roots.contentScenes)]);
	return toScanResult({ hub, content });
}

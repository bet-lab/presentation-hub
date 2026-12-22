import { lstat, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveLinkInside } from '../../platform/resolve-link.server.ts';
import { toScanResult, type RawFolder, type ScanResult, type SkippedJson } from './catalog.wire.ts';

// 훑는 사이에 사라진 항목과 접근할 수 없는 항목을 구별한다. 오류 본문에는 절대 경로가 있어 싣지 않는다.
function reasonOf(error: unknown): string {
	if (error instanceof Error && 'code' in error) {
		if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return '항목이나 링크 대상이 없다.';
		if (error.code === 'EACCES' || error.code === 'EPERM') return '항목을 읽을 권한이 없다.';
		if (error.code === 'ELOOP') return '링크가 순환한다.';
	}
	throw error;
}

const entries = async (dir: string) =>
	(await readdir(dir, { withFileTypes: true })).toSorted((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

async function listRoot(root: SkippedJson['root'], rootDir: string) {
	const skipped: SkippedJson[] = [];
	const folders: RawFolder[] = [];
	const skip = (path: string, reason: string) => skipped.push({ root, path, reason });

	async function fileNames(dir: string, name: string): Promise<string[]> {
		const names: string[] = [];
		for (const entry of await entries(dir)) {
			if (entry.isFile()) names.push(entry.name);
			if (!entry.isSymbolicLink()) continue;
			const path = name + '/' + entry.name;
			try {
				const real = await resolveLinkInside(dir, join(dir, entry.name));
				if ('reason' in real) skip(path, real.reason);
				else if ((await lstat(real.path)).isFile()) names.push(entry.name);
				else skip(path, '링크 대상이 파일이 아니다.');
			} catch (error) {
				skip(path, reasonOf(error));
			}
		}
		return names;
	}

	try {
		if ((await lstat(rootDir)).isSymbolicLink()) {
			skip('.', '장면 뿌리가 링크다.');
			return { folders, skipped };
		}
		const base = await realpath(rootDir);
		for (const entry of await entries(base)) {
			if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
			const name = entry.name;
			try {
				const path = join(base, name);
				const real = entry.isSymbolicLink() ? await resolveLinkInside(base, path) : { path };
				if ('reason' in real) skip(name, real.reason);
				else if (real.path === base || !(await lstat(real.path)).isDirectory()) skip(name, '장면 폴더가 아니다.');
				else folders.push({ name, dir: real.path, files: await fileNames(real.path, name) });
			} catch (error) {
				skip(name, reasonOf(error));
			}
		}
	} catch (error) {
		// 아직 만들지 않은 뿌리는 빈 목록이다.
		if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) skip('.', reasonOf(error));
	}
	return { folders, skipped };
}

export async function scanScenes(roots: { hubScenes: string; contentScenes: string }): Promise<ScanResult> {
	const [hub, content] = await Promise.all([listRoot('hub', roots.hubScenes), listRoot('content', roots.contentScenes)]);
	return toScanResult({ hub: hub.folders, content: content.folders }, [...hub.skipped, ...content.skipped]);
}

/** 커밋에서 꺼낸 파일 이름으로 같은 장면 수집기를 돌린다. 작업 폴더에만 있는 장면은 넣지 않는다. */
export async function scanCommittedScenes(hubScenes: string, paths: readonly string[]) {
	const hub = await listRoot('hub', hubScenes);
	const folders = new Map<string, RawFolder>();
	for (const path of paths) {
		const match = /^scenes\/([^/]+)\/([^/]+)$/.exec(path);
		if (!match) continue;
		const [, name, file] = match;
		const folder = folders.get(name) ?? { name, dir: '/scenes/' + name, files: [] };
		folder.files.push(file);
		folders.set(name, folder);
	}
	return toScanResult({ hub: hub.folders, content: [...folders.values()] }, hub.skipped);
}

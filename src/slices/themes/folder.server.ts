import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { ThemeFile, ThemeResult } from './ports.ts';
import { issue, type ThemeIssue } from './theme.values.ts';

/** 라이브러리와 마찬가지로 링크와 읽는 동안 바뀐 파일은 원문으로 넘기지 않는다. */
async function readRegular(file: string): Promise<Uint8Array> {
	const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const before = await handle.stat({ bigint: true });
		const path = await lstat(file, { bigint: true });
		if (!before.isFile() || before.nlink !== 1n || path.dev !== before.dev || path.ino !== before.ino ||
			await realpath(file) !== file) throw new Error('테마 파일 경로가 달라졌다');
		const bytes = await handle.readFile();
		if (BigInt(bytes.length) !== before.size || (await handle.stat({ bigint: true })).ctimeNs !== before.ctimeNs) {
			throw new Error('읽는 동안 테마 파일이 바뀌었다');
		}
		return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	} finally {
		await handle.close();
	}
}

/** 내용 폴더를 건드리지 않고 메타 원문과 CSS의 존재만 확인한다. 잘못된 이름은 고정 판과 같은 검사에 보낸다. */
export async function scanThemes(contentRoot: string) {
	const files: ThemeFile[] = [];
	const issues: ThemeIssue[] = [];
	const root = await realpath(contentRoot).catch(() => null);
	if (!root) return { files, issues: [issue('themes', '', 'theme-read', '내용 폴더를 읽지 못했다')] };

	async function visit(root: string, path: string) {
		const file = join(root, path);
		try {
			const stat = await lstat(file);
			if (stat.isDirectory() && !/\/theme\.(json|css)$/i.test(path) && await realpath(file) === file) {
				for (const name of (await readdir(file)).sort()) {
					await visit(root, path + '/' + name);
				}
			} else if (stat.isFile() && stat.nlink === 1 && await realpath(file) === file) {
				const bytes = /^themes\/[^/]+\/theme\.json$/.test(path) ? await readRegular(file) : new Uint8Array();
				files.push({ path, bytes });
			} else issues.push(issue(path, '', 'theme-path', '테마는 일반 파일과 폴더에 둔다'));
		} catch (error) {
			if (path === 'themes' && error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
			issues.push(issue(path, '', 'theme-read', '테마 파일을 읽지 못했다'));
		}
	}
	await visit(root, 'themes');
	// 읽지 못한 메타가 있는 테마를 구형으로 만들어 내지 않는다.
	const failed = new Set(issues.map(({ file }) => file.split('/')[1]));
	return { files: files.filter(({ path }) => !failed.has(path.split('/')[1])), issues };
}

export async function readThemeFolder(contentRoot: string): Promise<ThemeResult<ThemeFile[]>> {
	const { files, issues } = await scanThemes(contentRoot);
	return issues.length ? { ok: false, issues } : { ok: true, value: files };
}

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const git = promisify(execFile);
const MAX_BUFFER = 64 * 1024 * 1024;

/**
 * 워크트리 한 시점의 모습. `files` 는 추적 파일과 추적하지 않는 파일(git 이 무시하는 파일은 뺀다)마다 내용의 해시,
 * `status` 는 `git status --porcelain --untracked-files=all` 의 줄을 정렬한 것이다.
 */
export type WorktreeSnapshot = { files: Map<string, string>; status: string[] };

/** 파일 하나의 내용 해시. 링크는 가리키는 곳으로, 없는 파일은 'absent' 로 적는다 */
async function fingerprint(path: string): Promise<string> {
	let info;
	try {
		info = await lstat(path);
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 'absent';
		throw error;
	}
	if (info.isSymbolicLink()) return `link:${await readlink(path)}`;
	if (info.isDirectory()) return 'directory';
	return createHash('sha256')
		.update(await readFile(path))
		.digest('hex');
}

/**
 * 워크트리의 지금 모습. 시험이 끝난 뒤 처음과 견주려고 시작 때 한 번 찍는다.
 * git 리포가 아닌 폴더는 던진다. 무시하는 파일(node_modules 등)은 허브가 설치하며 만드는 것이라 보지 않는다.
 */
export async function worktreeSnapshot(dir: string): Promise<WorktreeSnapshot> {
	const run = async (...args: string[]): Promise<string> =>
		(await git('git', ['-C', dir, ...args], { maxBuffer: MAX_BUFFER })).stdout;
	const listed = await run('ls-files', '-z', '--cached', '--others', '--exclude-standard');
	// 파일 이름이 `__proto__` 여도 빠지지 않게 Map 에 담는다
	const files = new Map<string, string>();
	for (const rel of new Set(listed.split('\0').filter((p) => p !== ''))) files.set(rel, await fingerprint(join(dir, rel)));
	const status = (await run('status', '--porcelain', '--untracked-files=all'))
		.split('\n')
		.filter((line) => line !== '')
		.toSorted();
	return { files, status };
}

/** 처음과 나중의 차이를 사람이 읽을 줄로 돌려준다. 같으면 빈 목록이다 */
export function worktreeChanges(before: WorktreeSnapshot, after: WorktreeSnapshot): string[] {
	const out: string[] = [];
	for (const path of new Set([...before.files.keys(), ...after.files.keys()])) {
		const was = before.files.get(path);
		const now = after.files.get(path);
		if (was === now) continue;
		if (was === undefined) out.push(`새로 생겼다: ${path}`);
		else if (now === undefined) out.push(`없어졌다: ${path}`);
		else out.push(`내용이 바뀌었다: ${path}`);
	}
	const statusBefore = new Set(before.status);
	const statusAfter = new Set(after.status);
	for (const line of statusAfter) if (!statusBefore.has(line)) out.push(`git status 에 새로 나타났다: ${line}`);
	for (const line of statusBefore) if (!statusAfter.has(line)) out.push(`git status 에서 사라졌다: ${line}`);
	return out;
}

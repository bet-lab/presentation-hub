import { execFile } from 'node:child_process';
import { mkdir, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { tempDir } from '../helpers/build.ts';
import { worktreeChanges, worktreeSnapshot } from '../helpers/worktree.ts';

// 실제 내용 시험의 "끝난 뒤 워크트리에 바뀐 파일이 없다" 판정(tests/helpers/worktree.ts)을 임시 git 리포로 본다.
// 추적 파일의 변경뿐 아니라 추적하지 않는 파일이 생기거나 바뀌는 것도 다름으로 가려야 하고, git 이 무시하는 파일은 가리지 않아야 한다.

const run = promisify(execFile);
/** 이 기기의 전역·시스템 git 설정(서명, 훅, 무시 규칙)을 물려받지 않는다 */
const git = (args: string[]): Promise<unknown> =>
	run('git', args, { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});

/** 추적 파일 둘(a.txt, dir/b.txt)과 무시 규칙(ignored/, node_modules/)을 가진 임시 git 리포 */
async function repo(): Promise<string> {
	const tmp = await tempDir('ph-worktree-state-');
	cleanups.push(tmp.cleanup);
	const put = async (rel: string, text: string): Promise<void> => {
		await mkdir(dirname(join(tmp.dir, rel)), { recursive: true });
		await writeFile(join(tmp.dir, rel), text);
	};
	await put('a.txt', 'a\n');
	await put('dir/b.txt', 'b\n');
	await put('.gitignore', 'ignored/\nnode_modules/\n');
	await git(['-C', tmp.dir, 'init', '-q']);
	// 판정 함수는 이 기기의 환경으로 git 을 부른다. 이 기기의 전역 무시 규칙이 시험 파일을 가리지 않게 리포 설정으로 끈다
	await git(['-C', tmp.dir, 'config', 'core.excludesFile', '/dev/null']);
	await git(['-C', tmp.dir, 'add', '.']);
	await git(['-C', tmp.dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--no-gpg-sign', '-m', 'init']);
	return tmp.dir;
}

const put = async (dir: string, rel: string, text: string): Promise<void> => {
	await mkdir(dirname(join(dir, rel)), { recursive: true });
	await writeFile(join(dir, rel), text);
};

describe('worktreeChanges', () => {
	it('아무것도 하지 않았으면 바뀐 것이 없다', async () => {
		const dir = await repo();
		const before = await worktreeSnapshot(dir);
		expect(worktreeChanges(before, await worktreeSnapshot(dir))).toEqual([]);
	});

	it('추적하지 않는 파일이 생기면 다름으로 판정한다', async () => {
		const dir = await repo();
		const before = await worktreeSnapshot(dir);
		await put(dir, 'orphan.md', 'audit\n');
		const changes = worktreeChanges(before, await worktreeSnapshot(dir));
		expect(changes.join('\n')).toContain('orphan.md');
	});

	it('추적하지 않는 폴더 안에 파일이 생기면 그 파일을 짚는다', async () => {
		const dir = await repo();
		const before = await worktreeSnapshot(dir);
		await put(dir, 'scenes/hub-test-00000000/scene.ts', 'x\n');
		const changes = worktreeChanges(before, await worktreeSnapshot(dir));
		expect(changes.join('\n')).toContain('scenes/hub-test-00000000/scene.ts');
	});

	it('이미 추적하지 않던 파일의 내용이 바뀌어도 다름으로 판정한다', async () => {
		const dir = await repo();
		await put(dir, 'note.md', '처음\n');
		const before = await worktreeSnapshot(dir);
		await put(dir, 'note.md', '바뀜\n');
		expect(worktreeChanges(before, await worktreeSnapshot(dir)).join('\n')).toContain('note.md');
	});

	it('이름이 __proto__ 인 파일의 내용이 바뀌어도 다름으로 판정한다', async () => {
		const dir = await repo();
		await put(dir, '__proto__', '처음\n');
		const before = await worktreeSnapshot(dir);
		await put(dir, '__proto__', '바뀜\n');
		expect(worktreeChanges(before, await worktreeSnapshot(dir))).toEqual(['내용이 바뀌었다: __proto__']);
	});

	it('시작 때 이미 추적하지 않던 파일이 그대로면 다름이 아니다', async () => {
		const dir = await repo();
		await put(dir, 'note.md', '처음\n');
		const before = await worktreeSnapshot(dir);
		expect(worktreeChanges(before, await worktreeSnapshot(dir))).toEqual([]);
	});

	it('추적 파일의 내용이 바뀌면 다름으로 판정한다', async () => {
		const dir = await repo();
		const before = await worktreeSnapshot(dir);
		await put(dir, 'dir/b.txt', '바뀜\n');
		expect(worktreeChanges(before, await worktreeSnapshot(dir)).join('\n')).toContain('dir/b.txt');
	});

	it('추적 파일이 지워지면 다름으로 판정한다', async () => {
		const dir = await repo();
		const before = await worktreeSnapshot(dir);
		await unlink(join(dir, 'a.txt'));
		expect(worktreeChanges(before, await worktreeSnapshot(dir)).join('\n')).toContain('a.txt');
	});

	it('추적 파일이 링크로 바뀌어도 다름으로 판정한다', async () => {
		const dir = await repo();
		const before = await worktreeSnapshot(dir);
		await rm(join(dir, 'a.txt'));
		await symlink('dir/b.txt', join(dir, 'a.txt'));
		expect(worktreeChanges(before, await worktreeSnapshot(dir)).join('\n')).toContain('a.txt');
	});

	it('git 이 무시하는 파일이 생기거나 바뀌어도 다름이 아니다', async () => {
		const dir = await repo();
		const before = await worktreeSnapshot(dir);
		await put(dir, 'ignored/log.txt', '무시\n');
		await put(dir, 'node_modules/.hub-install-hash', 'abc\n');
		expect(worktreeChanges(before, await worktreeSnapshot(dir))).toEqual([]);
	});

	it('git 리포가 아닌 폴더는 판정하지 않고 던진다', async () => {
		const tmp = await tempDir('ph-worktree-state-plain-');
		cleanups.push(tmp.cleanup);
		await expect(worktreeSnapshot(tmp.dir)).rejects.toThrow();
	});
});

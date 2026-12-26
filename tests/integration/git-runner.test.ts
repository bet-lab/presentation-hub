/** 서버가 Git을 대신 띄우게 맡긴 자식도 직접 띄울 때와 같은 답과 실패를 주는지 본다. */
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type * as Runner from '../../src/platform/git-runner.server.ts';
import { tempDir } from '../helpers/build.ts';

let dir = '';
let cleanup = async () => {};
beforeAll(async () => {
	({ dir, cleanup } = await tempDir('ph-git-runner-test-'));
	execFileSync('git', ['init', '-q', dir]);
});
afterAll(() => cleanup());

async function runner(platform: NodeJS.Platform): Promise<typeof Runner> {
	vi.resetModules();
	const made: typeof Runner = await import('../../src/platform/git-runner.server.ts');
	made.delegateGit(false, platform);
	return made;
}

for (const [name, platform] of [['직접', 'darwin'], ['자식에게 맡겨', 'linux']] as const) {
	it(`${name} 띄워도 이진 입력과 출력, 종료 코드, 시한을 그대로 전한다`, async () => {
		const { runGit } = await runner(platform);
		const run = (args: string[], more = {}) => runGit(args, { cwd: dir, env: process.env, ...more });
		const bytes = Buffer.from([0, 255, 10, 13, 0, 128]);
		const oid = String((await run(['hash-object', '-w', '--stdin'], { input: bytes })).stdout).trim();
		// 함께 맡긴 것의 답이 서로 바뀌지 않는다
		const [back, version, none] = await Promise.all([run(['cat-file', 'blob', oid]), run(['--version']), run(['ls-files', '-z'])]);
		expect(Buffer.isBuffer(back.stdout) && back.stdout.equals(bytes)).toBe(true);
		expect(String(version.stdout)).toMatch(/^git version /);
		expect(none.stdout).toHaveLength(0);
		await expect(run(['cat-file', 'blob', '0'.repeat(40)])).rejects.toMatchObject({ code: 128, killed: false });
		await expect(run(['cat-file', '--batch'], { env: { PATH: '/nowhere' } })).rejects.toMatchObject({ code: 'ENOENT' });
		await expect(run(['cat-file', 'blob', oid], { maxBuffer: 2 })).rejects.toMatchObject({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' });
		await expect(run(['-c', 'alias.wait=!exec sleep 20', 'wait'], { timeout: 200 })).rejects.toMatchObject({ killed: true, signal: 'SIGTERM' });
		// 부르자마자 던지는 실패는 함께 맡긴 다른 Git을 건드리지 않는다
		const beside = run(['--version']);
		await expect(run(['a\0b'])).rejects.toMatchObject({ code: 'ERR_INVALID_ARG_VALUE' });
		expect(String((await beside).stdout)).toMatch(/^git version /);
	});
}

it('대신 띄우던 자식이 죽으면 맡긴 Git이 끝난 뒤에 실패로 알리고, 다음 부름에 새로 띄운다', async () => {
	const { runGit } = await runner('linux');
	const run = (args: string[]) => runGit(args, { cwd: dir, env: process.env });
	const mark = join(dir, 'mark');
	const slow = run(['-c', `alias.slow=!echo "$PPID $$" > '${mark}'; exec sleep 20`, 'slow']);
	const failed = expect(slow).rejects.toThrow('끝났습니다');
	const [git, shell] = (await vi.waitFor(async () => {
		const found = (await readFile(mark, 'utf8')).trim().split(' ').map(Number);
		expect(found).toHaveLength(2);
		return found;
	}));
	const helper = Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(git)]));
	expect(shell).toBeGreaterThan(0);
	process.kill(helper, 'SIGKILL');
	await failed;
	expect(() => process.kill(git, 0)).toThrow();
	expect(String((await run(['--version'])).stdout)).toMatch(/^git version /);
});

/** 서버가 Git을 대신 띄우게 맡긴 자식도 직접 띄울 때와 같은 답과 실패를 주는지 본다. */
import { execFileSync } from 'node:child_process';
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
	});
}

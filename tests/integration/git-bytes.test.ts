import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { gitBytes } from '../../src/platform/git.server.ts';
import { tempDir } from '../helpers/build.ts';

// 30초를 다 기다리지 않도록 시험이 고른 만큼 시한을 줄인다. 시한 없이 띄운 명령은 줄일 것이 없어 끝나지 않는다.
// late면 명령이 끝난 뒤에야 띄운 쪽으로 돌아온다. 부하가 큰 기기에서 드물게 생기는 순서다.
const clock = vi.hoisted(() => ({ divisor: 1, late: false }));
vi.mock('node:child_process', async (load) => {
	const real = await load<typeof import('node:child_process')>();
	return {
		...real,
		execFile: new Proxy(real.execFile, {
			apply(run, self, args: unknown[]) {
				const child: unknown = Reflect.apply(run, self, args.map((arg) =>
					typeof arg === 'object' && arg !== null && 'timeout' in arg && typeof arg.timeout === 'number'
						? { ...arg, timeout: arg.timeout / clock.divisor } : arg));
				if (clock.late) real.execFileSync('/bin/sleep', ['0.5']);
				return child;
			}
		})
	};
});

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	clock.divisor = 1;
	clock.late = false;
	vi.unstubAllEnvs();
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Git 자리에 script를 둔 폴더를 만든다. */
async function fakeGit(script: string): Promise<string> {
	const { dir, cleanup } = await tempDir('ph-git-bytes-test-');
	cleanups.push(cleanup);
	const bin = join(dir, 'bin');
	await mkdir(bin);
	await writeFile(join(bin, 'git'), '#!/bin/sh\n' + script + '\n', { mode: 0o755 });
	vi.stubEnv('PATH', bin);
	return dir;
}

it('끝나지 않는 Git은 시한에 끊고, 프로세스가 끝난 뒤에 실패를 돌려준다', async () => {
	const dir = await fakeGit('exec /bin/sleep 90');
	clock.divisor = 100;
	await expect(gitBytes(dir, ['rev-parse', 'HEAD'])).rejects.toMatchObject({ killed: true, signal: 'SIGTERM' });
});

it('Git이 입력을 다 읽지 않으면 성공으로 끝나도 실패로 다룬다', async () => {
	const dir = await fakeGit('exec 0<&-; /bin/sleep 1');
	await expect(gitBytes(dir, ['cat-file', '--batch'], { input: '0'.repeat(1024 * 1024) })).rejects.toMatchObject({ syscall: 'write' });
});

it('넘길 입력이 비었으면 Git이 먼저 끝나도 성공으로 다룬다', async () => {
	const dir = await fakeGit('echo done');
	clock.late = true;
	expect(String(await gitBytes(dir, ['ls-tree', 'HEAD'], { input: Buffer.alloc(0) }))).toBe('done\n');
});

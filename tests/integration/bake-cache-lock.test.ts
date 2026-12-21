import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { autoBake } from '../../src/slices/stage-build/auto-bake.server.ts';
import { withBakeLock } from '../../src/slices/stage-build/bake-output.server.ts';
import { copyExampleContent, HUB, tempDir } from '../helpers/build.ts';

afterEach(() => { vi.restoreAllMocks(); });

it('캐시 잠금 주인의 생존 확인이 EPERM이면 작업 파일을 남기고 자동 굽기에 경합으로 알린다', async ({ onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-cache-lock-');
	onTestFinished(tmp.cleanup);
	const cacheDir = join(tmp.dir, 'cache');
	const stagingDir = join(tmp.dir, 'stage');
	await mkdir(stagingDir);
	const req = { hubRoot: HUB, contentRoot: content.root, cacheDir, id: 'demo', stagingDir };
	await withBakeLock(cacheDir, [], async (work) => {
		const file = join(work, 'result');
		await writeFile(file, '작업 중');
		const kill = process.kill.bind(process);
		const check = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
			if (pid === process.pid && signal === 0) throw Object.assign(new Error('권한 없음'), { code: 'EPERM' });
			return kill(pid, signal);
		});
		expect(await autoBake(req, bakePorts)).toMatchObject({ ok: false, reason: 'busy' });
		expect(check).toHaveBeenCalledWith(process.pid, 0);
		expect(await readFile(file, 'utf8')).toBe('작업 중');
		expect(await readdir(stagingDir)).toEqual([]);
	}, (message) => { throw new Error(message); });
	expect(await readdir(cacheDir)).toEqual([]);
});

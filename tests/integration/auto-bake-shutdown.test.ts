import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as child from '../../src/platform/child-json.server.ts';
import { createBakeQueue } from '../../src/slices/stage-build/bake-queue.server.ts';
import { publishLive, type PublishOptions } from '../../src/slices/stage-build/live-publish.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';

// 실제 큐와 게시 경로를 거친다. 기한이 지난 자식 그룹만 대역으로 두어 운영체제에 신호를 보내지 않는다.
it.for(['재개', '종료'])('재저장한 작업의 그룹이 남아 있으면 다음 굽기와 작업 폴더 정리를 보류한다 (%s)', async (action, { onTestFinished }) => {
	const tmp = await tempDir('ph-bake-stop-');
	onTestFinished(tmp.cleanup);
	const cacheDir = join(tmp.dir, 'cache');
	const options: PublishOptions = {
		hubRoot: HUB, contentRoot: HUB, cacheDir, cachePath: cacheDir, dataDir: join(tmp.dir, 'data'),
		origin: 'http://localhost', readCheckout: async () => null, deckSourcePaths: async () => [], mediaSourcePaths: async () => [],
		verifier: {
			version: async () => ({ engine: 'chromium', browser: '1', comparator: '1' }),
			async compare() { throw new Error('취소한 작업을 비교했다'); },
			async close() {}
		}
	};
	const released = Promise.withResolvers<boolean>();
	const gone = vi.fn(async (signal?: AbortSignal) => {
		if (signal?.aborted) return false;
		const stop = () => released.resolve(false);
		signal?.addEventListener('abort', stop, { once: true });
		try {
			return await released.promise;
		} finally {
			signal?.removeEventListener('abort', stop);
		}
	});
	const run = vi.spyOn(child, 'runJsonChild').mockImplementation(async ({ signal }) => {
		await new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve(), { once: true }));
		return { ok: false, message: '그룹 기한 초과', lingering: { pid: 1, gone } };
	});
	onTestFinished(() => run.mockRestore());
	const starts: string[] = [];
	const queue = createBakeQueue({
		settleMs: 0,
		async run(job) {
			starts.push(job.id);
			if (starts.length > 1) return;
			await publishLive(options, job, {
				input: 'a', derived: [], deckHash: '', mediaHash: '', scenes: [], theme: 'default', render: '', media: [],
				segmentIds: ['one'], canvas: { w: 1280, h: 720 }, hasPlaceholder: false, stageFailed: false, state: 'checking'
			}, async () => 'generation', job.isCurrent);
		}
	});
	onTestFinished(async () => {
		released.resolve(true);
		await queue.close();
	});
	queue.invalidate('first');
	await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
	const { stagingDir } = run.mock.calls[0][0].input as { stagingDir: string };
	queue.invalidate('other');
	queue.invalidate('first');
	await vi.waitFor(() => expect(gone).toHaveBeenCalledOnce());
	expect(run.mock.calls[0][0].signal?.aborted).toBe(true);
	expect(starts).toEqual(['first']);
	expect(gone.mock.calls[0][0]?.aborted).toBe(false);
	expect((await stat(stagingDir)).isDirectory()).toBe(true);
	if (action === '재개') {
		released.resolve(true);
		await queue.idle();
		expect(starts).toEqual(['first', 'other', 'first']);
		await expect(stat(stagingDir)).rejects.toMatchObject({ code: 'ENOENT' });
	} else {
		await queue.close();
		expect(await released.promise).toBe(false);
		expect(starts).toEqual(['first']);
	}
});

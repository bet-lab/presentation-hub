/** 허브를 켜면 첫 빌드와 함께 쓰기 차례 밖에서 지금 판을 미리 빌드한다. 저장을 막지 않고, 끄면 바로 그만둔다. */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createWriteService, writeSettings } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

async function fixture() {
	const { dir, cleanup } = await tempDir('ph-write-prepare-');
	const close = [cleanup];
	onTestFinished(async () => {
		await cleanAll(close.toReversed());
		vi.unstubAllEnvs();
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	const [hubRoot, contentRoot] = await Promise.all(['hub', 'live'].map(async (name) => {
		const root = join(dir, name);
		const git = gitIn(root);
		await mkdir(root);
		await git('init', '-q', '-b', 'main');
		await writeFile(join(root, 'notes'), '처음');
		await git('add', 'notes');
		await git('commit', '-qm', 'seed');
		return root;
	}));
	const built = Promise.withResolvers<void>();
	const firstBuild = vi.fn(() => built.promise);
	const start = (prepare: (signal: AbortSignal) => Promise<void>, { root = contentRoot, building = false } = {}) => {
		const service = createWriteService(
			{ hubRoot, contentRoot: root }, { readCheckout, validate: async () => true, firstBuild, prepare }, { testResources: false, building }
		);
		close.push(service.close);
		return service;
	};
	return { hubRoot, start, built, firstBuild };
}

it('첫 빌드와 함께 한 번 부르고, 그동안 쓰기 차례를 쥐지 않으며, 실패해도 서비스는 그대로다', async () => {
	const { start, built, firstBuild } = await fixture();
	const job = Promise.withResolvers<void>();
	const prepare = vi.fn(() => job.promise);
	const service = start(prepare);
	expect(await service.ready).toEqual({});
	await vi.waitFor(() => { expect(firstBuild).toHaveBeenCalledOnce(); }, { timeout: 20_000 });
	expect(prepare).toHaveBeenCalledOnce();
	built.resolve();
	await vi.waitFor(() => { expect(prepare).toHaveBeenCalledOnce(); }, { timeout: 20_000 });
	expect(await inWriteQueue(async () => '다른 쓰기')).toBe('다른 쓰기');
	job.reject(new Error('빌드 실패'));
	await service.close();
	expect(prepare).toHaveBeenCalledOnce();
});

it('시작 복구 중에 끄면 미리 빌드하지 않고, 시작 뒤에는 첫 빌드 중에도 그만둔다', async () => {
	const { start, built, firstBuild } = await fixture();
	const waiting = vi.fn(async () => {});
	// 켜자마자 끄는 경우와, 첫 빌드를 기다리는 중에 끄는 경우
	await start(waiting).close();
	expect(firstBuild).not.toHaveBeenCalled();
	const early = start(waiting);
	await vi.waitFor(() => { expect(firstBuild).toHaveBeenCalledOnce(); }, { timeout: 20_000 });
	await early.close();
	expect(waiting).toHaveBeenCalledOnce();
	built.resolve();
	const prepare = vi.fn((signal: AbortSignal) => new Promise<void>((resolve) => { signal.addEventListener('abort', () => resolve()); }));
	const service = start(prepare);
	await vi.waitFor(() => { expect(prepare).toHaveBeenCalledOnce(); }, { timeout: 20_000 });
	await service.close();
	expect(prepare.mock.calls[0][0].aborted).toBe(true);
});

it('첫 빌드를 기다린 쓰기는 그 시간을 단계로 적고, 다음 쓰기는 기다리지 않는다', async () => {
	const { start, built, firstBuild } = await fixture();
	const now = performance.now.bind(performance);
	let passed = 0;
	const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + passed);
	const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
	onTestFinished(() => { for (const spy of [clock, info]) spy.mockRestore(); });
	const service = start(async () => {});
	const write = () => service.review(new Request('http://hub.test/review', {
		method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://hub.test', 'if-match': '"' + 'a'.repeat(64) + '"' },
		body: JSON.stringify({ action: 'accept' })
	}));
	const first = write();
	onTestFinished(() => built.resolve());
	// 미리 빌드와 쓰기가 하나씩 기다리며 다른 작업에 차례를 내준다.
	await vi.waitFor(() => { expect(firstBuild).toHaveBeenCalledTimes(2); }, { timeout: 20_000 });
	expect(await Promise.race([
		inWriteQueue(async () => '다른 쓰기'), new Promise((resolve) => setTimeout(resolve, 1500))
	])).toBe('다른 쓰기');
	passed = 60_000;
	built.resolve();
	expect((await first).status).toBe(412);
	expect(info.mock.calls.map(([line]) => line)).toEqual([expect.stringMatching(/^\[content-landing\] slow: write · .*\(first-build 6\d{4}, writer \d+\)$/)]);
	expect((await write()).status).toBe(412);
	expect(firstBuild).toHaveBeenCalledTimes(2);
	expect(info).toHaveBeenCalledOnce();
});

it('시험 환경에서만 미리 빌드를 끌 수 있다', () => {
	const skipped = (env: NodeJS.ProcessEnv) => writeSettings(env).skipPrepare;
	expect(skipped({ NODE_ENV: 'test', HUB_TEST_SKIP_PREPARE: '1' })).toBe(true);
	expect(skipped({ NODE_ENV: 'production', HUB_TEST_SKIP_PREPARE: '1' })).toBe(false);
	expect(skipped({ NODE_ENV: 'test' })).toBe(false);
});

it('쓰기를 받지 않는 허브와 배포용 빌드는 미리 빌드하지 않는다', async () => {
	const { start, built, hubRoot } = await fixture();
	built.resolve();
	const prepare = vi.fn(async () => {});
	const services = [start(prepare, { root: hubRoot }), start(prepare, { building: true })];
	for (const service of services) await service.ready;
	await new Promise((resolve) => setTimeout(resolve, 50));
	expect(prepare).not.toHaveBeenCalled();
	for (const service of services) await service.close();
});

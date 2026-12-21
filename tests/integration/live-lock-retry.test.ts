import { readlink, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, vi, type TestContext } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/slices/deck-catalog/index.server.ts';
import { withBakeLock } from '../../src/slices/stage-build/bake-output.server.ts';
import { createLiveBakes, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import * as publishing from '../../src/slices/stage-build/live-publish.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';

const id = 'test';
const wait = { timeout: 25_000 };
afterEach(() => { vi.restoreAllMocks(); });

/** 실제로 구워 게시하고, 대조 결과와 잠금 대기 시간만 제어한다. */
async function start({ onTestFinished }: TestContext) {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-lock-retry-');
	onTestFinished(tmp.cleanup);
	const contentRoot = content.root;
	await rename(join(contentRoot, 'decks'), join(contentRoot, 'unused'));
	await putDeck(contentRoot, id, deckJson({
		id, title: '제목', segments: [{ id: 'one', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '제목' }, beats: [] }]
	}));
	const dataDir = join(tmp.dir, 'data');
	const pointer = () => readlink(join(dataDir, 'bakes', id, '.current'));
	const cacheDir = join(tmp.dir, 'cache');
	const open = (engine: 'chromium' | 'webkit', failure?: 'ready' | 'open') => {
		const version = { engine, browser: '123', comparator: '1' };
		const compare = vi.fn<LiveVerifier['compare']>(async () => {
			const at = { stop: 0, segmentId: 'one', pixels: 0, channel: 0 };
			if (failure) return {
				ok: false, version, checks: [], failures: [{
					format: 'hub', phase: failure, message: '실패', pixels: null, channel: null, evidence: null,
					...(failure === 'ready' ? { stop: 0, segmentId: 'one' } : { stop: null, segmentId: null })
				}]
			};
			return {
				ok: true, version, failures: [], checks: [
					{ ...at, format: 'hub', phase: 'repaint' }, { ...at, format: 'inline', phase: 'repaint' },
					{ ...at, format: 'folder', phase: 'repaint' }, { ...at, format: 'inline', phase: 'compare' },
					{ ...at, format: 'folder', phase: 'compare' }
				]
			};
		});
		const notices = vi.fn();
		const live = createLiveBakes({
			...bakePorts, hubRoot: HUB, contentRoot, builderJs: BUILDER, cacheDir, cachePath: cacheDir, dataDir,
			origin: 'http://localhost', skipBake: false, watchMode: 'poll',
			publish: ({ event }) => { if (event === 'decks') notices(); },
			objectHomes: async () => [], candidates: async () => [], derived: async () => [],
			select: async () => ({ media: [], aliases: {} }), verified: async () => true,
			list: (scenes) => listDecks({ contentRoot, scenes }),
			verifier: { version: async () => version, compare, close: async () => {} }
		});
		onTestFinished(live.close);
		return { compare, notices, deck: async () => (await live.decks()).decks[0], close: live.close };
	};
	const first = open('chromium', 'ready');
	await expect.poll(first.deck, wait).toMatchObject({ bake: { state: 'failed', unchecked: [1] } });
	return { first, open, cacheDir, pointer };
}

it('같은 입력의 일시 실패 뒤 재시작해도 잠금 경고로 재시도가 끝나지 않고 풀리면 다시 굽는다', async (ctx) => {
	const { first, open, cacheDir, pointer } = await start(ctx);
	await first.close();
	const previous = await pointer();
	const now = performance.now.bind(performance);
	let offset = 0;
	vi.spyOn(performance, 'now').mockImplementation(() => now() + offset);
	const error = vi.spyOn(console, 'error').mockImplementation(() => {});
	const attempts = vi.spyOn(publishing, 'publishLive');
	const next = await withBakeLock(cacheDir, [], async () => {
		const restart = open('chromium');
		await expect.poll(() => attempts.mock.settledResults[0]?.value, wait).toBe('busy');
		offset += 300_001;
		const warning = { warnings: [{ rule: 'bake-lock' }], bake: { state: 'failed' } };
		await expect.poll(restart.deck, wait).toMatchObject(warning);
		await expect.poll(() => attempts.mock.settledResults[2]?.value, wait).toBeDefined();
		expect(attempts.mock.settledResults[2].value).toBe('busy');
		expect(await restart.deck()).toMatchObject(warning);
		expect(error).toHaveBeenCalledOnce();
		expect(await pointer()).toBe(previous);
		return restart;
	}, (message) => { throw new Error(message); });
	await expect.poll(next.deck, wait).toMatchObject({ warnings: [], bake: { state: 'ready' } });
	expect(next.compare).toHaveBeenCalledOnce();
	expect(await pointer()).not.toBe(previous);
});

it('다른 서버가 게시한 일시 실패는 열린 두 검증기에 전달하되 서로 다시 대조하지 않는다', async (ctx) => {
	const { first, open, pointer } = await start(ctx);
	first.notices.mockClear();
	const second = open('webkit', 'ready');
	const failed = { bake: { state: 'failed', unchecked: [1] } };
	await expect.poll(second.deck, wait).toMatchObject(failed);
	// 첫 서버에 목록을 요청하지 않아도 판정 회수와 재검증 완료가 모두 전달된다.
	await expect.poll(() => first.notices.mock.calls.length, wait).toBeGreaterThanOrEqual(2);
	expect(await first.deck()).toMatchObject(failed);
	first.notices.mockClear();
	second.notices.mockClear();
	const third = open('chromium', 'open');
	await expect.poll(third.deck, wait).toMatchObject({ bake: { state: 'failed' } });
	const latest = await pointer();
	for (const server of [first, second]) {
		await expect.poll(() => server.notices.mock.calls.length, wait).toBeGreaterThanOrEqual(2);
	}
	const current = await first.deck();
	expect(current.bake.state).toBe('failed');
	expect(current.bake.unchecked).toBeUndefined();
	expect(await second.deck()).toMatchObject(failed);
	expect(await pointer()).toBe(latest);
	for (const server of [first, second, third]) expect(server.compare).toHaveBeenCalledOnce();
});

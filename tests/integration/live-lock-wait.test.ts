import { rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/slices/deck-catalog/index.server.ts';
import { readDeckList } from '../../src/slices/deck-catalog/list.wire.ts';
import { bakeCandidates, objectHomes, openMediaShelf } from '../../src/slices/media/index.server.ts';
import * as processes from '../../src/slices/stage-build/auto-bake-process.server.ts';
import { withBakeLock } from '../../src/slices/stage-build/bake-output.server.ts';
import { createLiveBakes, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';

const version = { engine: 'chromium', browser: '123', comparator: '1' } as const;

/** 빌더·매체 선택·판정과 보관은 실제 경로다. 화면 비교 결과만 고정한다. */
const compare: LiveVerifier['compare'] = async ({ segmentIds }) => ({
	ok: true, version, failures: [],
	checks: segmentIds.flatMap((segmentId, stop) => {
		const check = { segmentId, stop, pixels: 0, channel: 0 };
		return [
			{ ...check, format: 'hub', phase: 'repaint' }, { ...check, format: 'inline', phase: 'repaint' },
			{ ...check, format: 'folder', phase: 'repaint' }, { ...check, format: 'inline', phase: 'compare' },
			{ ...check, format: 'folder', phase: 'compare' }
		];
	})
});

it('실제 잠금이 오래 가면 목록에 안전한 안내를 띄우고 소유자가 풀면 자동으로 복구한다', async () => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-live-lock-');
	onTestFinished(tmp.cleanup);
	const contentRoot = content.root;
	const id = 'intro';
	await rename(join(contentRoot, 'decks'), join(contentRoot, 'aside'));
	await putDeck(contentRoot, id, deckJson({
		id, title: '제목', segments: [{ id: 'one', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '제목' }, beats: [] }]
	}));
	const roots = { hubRoot: HUB, contentRoot };
	const cacheDir = join(tmp.dir, 'cache');
	const dataDir = join(tmp.dir, 'data');
	const shelf = openMediaShelf(roots, { readCheckout });
	const wait = { timeout: 25_000 };
	const now = performance.now.bind(performance);
	let offset = 0;
	onTestFinished(() => { vi.restoreAllMocks(); });
	vi.spyOn(performance, 'now').mockImplementation(() => now() + offset);
	const run = vi.spyOn(processes, 'runAutoBake');
	const error = vi.spyOn(console, 'error').mockImplementation(() => {});
	const live = await withBakeLock(cacheDir, [], async (work) => {
		const server = createLiveBakes({
			...roots, ...bakePorts, builderJs: BUILDER, cacheDir, cachePath: cacheDir, dataDir, origin: 'http://localhost',
			skipBake: false, watchMode: 'poll', publish() {},
			objectHomes: () => objectHomes(roots, readCheckout),
			list: (scenes) => listDecks({ contentRoot, scenes }),
			candidates: (uses) => bakeCandidates(contentRoot, uses),
			select: (uses) => shelf.selectForBake({ contentRoot, uses }),
			derived: (uses) => shelf.derived({ contentRoot, uses }), verified: shelf.verified,
			verifier: { version: async () => version, compare, close: async () => {} }
		});
		onTestFinished(server.close);
		const deck = async () => readDeckList(await server.decks())?.decks[0];
		// 첫 자식의 답 뒤에 임시 폴더를 정리해야 큐가 대기 시작을 기록한다. 첫 재시도까지 확인한 뒤 시계를 옮긴다.
		for (const attempt of [0, 1]) {
			await expect.poll(() => run.mock.settledResults[attempt]?.value, wait).toMatchObject({ ok: false, reason: 'busy' });
			expect(await deck()).toMatchObject({ bake: { state: 'checking' }, warnings: [] });
			expect(error).not.toHaveBeenCalled();
		}
		offset += 300_001;
		await expect.poll(async () => (await deck())?.bake?.state, wait).toBe('failed');
		const warnings = (await deck())?.warnings;
		expect(warnings).toEqual([{ rule: 'bake-lock', path: '', message: expect.stringContaining('같은 캐시') }]);
		expect(warnings?.[0]?.message).toContain('5분');
		expect(JSON.stringify(warnings)).not.toMatch(/PID|\//);
		expect(error).toHaveBeenCalledTimes(1);
		expect((await stat(work)).isDirectory()).toBe(true);
		return server;
	}, (message) => { throw new Error(message); });
	await expect.poll(async () => (await live.decks()).decks[0].bake.state, wait).toBe('ready');
	expect((await live.decks()).decks[0].warnings).toEqual([]);
	expect(run.mock.settledResults.at(-1)?.value).toMatchObject({ ok: true, id });
	expect(error).toHaveBeenCalledTimes(1);
	expect((await stat(join(dataDir, 'bakes', id, 'latest', 'deck.html'))).size).toBeGreaterThan(0);
});

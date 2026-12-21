/** 서로 다른 검증기가 같은 데이터 폴더를 쓴다. 실제 빌더·감시·게시를 쓰고 대조 결과만 제어한다. */
import { readFile, readdir, readlink, realpath, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, vi, type TestContext } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/slices/deck-catalog/index.server.ts';
import * as child from '../../src/slices/stage-build/auto-bake-process.server.ts';
import { parseBakeCompletion, type BakeComparisonJson } from '../../src/slices/stage-build/bake-store.server.ts';
import { createLiveBakes, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import { readLiveInput } from '../../src/slices/stage-build/live-input.server.ts';
import { publishLive } from '../../src/slices/stage-build/live-publish.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';

const id = 'test';
const chromium = { engine: 'chromium', browser: '123', comparator: '1' } as const;
const webkit = { ...chromium, engine: 'webkit' } as const;
const wait = { timeout: 40_000 };

afterEach(() => { vi.restoreAllMocks(); });

function verifier(version: BakeComparisonJson['version'], failure?: 'compare' | 'ready') {
	const compare = vi.fn<LiveVerifier['compare']>(async () => {
		const at = { stop: 0, segmentId: 'one', pixels: 0, channel: 0 };
		return {
			version, ok: !failure,
			checks: [
				{ ...at, format: 'hub', phase: 'repaint' }, { ...at, format: 'inline', phase: 'repaint' },
				{ ...at, format: 'folder', phase: 'repaint' }, { ...at, format: 'inline', phase: 'compare' },
				{ ...at, format: 'folder', phase: 'compare' }
			],
			failures: failure ? [{ ...at, format: 'folder', phase: failure, message: '실패', pixels: 1, channel: 255, evidence: null }] : []
		};
	});
	return { version: async () => version, compare, close: async () => {} };
}

async function start({ onTestFinished }: TestContext, failure?: 'ready') {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-versions-');
	onTestFinished(tmp.cleanup);
	const cacheDir = join(tmp.dir, 'cache');
	const dataDir = join(tmp.dir, 'data');
	const dir = join(dataDir, 'bakes', id);
	const pointer = () => readlink(join(dir, '.current'));
	const latest = join(dir, 'latest');
	const record = async () => parseBakeCompletion(JSON.parse(await readFile(join(latest, 'completion.json'), 'utf8')));
	await rename(join(content.root, 'decks'), join(content.root, 'unused'));
	const save = (title: string) => putDeck(content.root, id, deckJson({
		id, title, segments: [{ id: 'one', scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] }]
	}));
	await save('A');
	const build = vi.spyOn(child, 'runAutoBake');
	const common = {
		...bakePorts, hubRoot: HUB, contentRoot: content.root, builderJs: BUILDER, cacheDir, cachePath: cacheDir, dataDir,
		origin: 'http://localhost', skipBake: false, watchMode: 'poll' as const, publish() {},
		objectHomes: async () => [], candidates: async () => [], derived: async () => [],
		select: async () => ({ media: [], aliases: {} }), verified: async () => true
	};
	const open = (verifier: LiveVerifier) => {
		const live = createLiveBakes({ ...common, verifier, list: (scenes) => listDecks({ contentRoot: content.root, scenes }) });
		onTestFinished(live.close);
		return { live, status: async () => (await live.decks()).decks[0]?.bake };
	};
	const chrome = verifier(chromium, failure);
	const first = open(chrome);
	await expect.poll(async () => (await first.status())?.state, wait).toBe(failure ? 'failed' : 'ready');
	return { build, chrome, first, open, common, save, dir, latest, pointer, record };
}

it('한쪽만 실패해도 두 서버가 같은 출력에서 자기 판정을 유지하고 훼손과 다음 저장을 놓치지 않는다', async (ctx) => {
	const { build, chrome, first, open, save, dir, latest, pointer, record } = await start(ctx);
	const passed = await realpath(latest);
	const single = await record();
	expect(single?.otherComparisons).toBeUndefined();
	const other = verifier(webkit, 'compare');
	const second = open(other);
	const states = async () => [(await first.status())?.state, (await second.status())?.state];
	await expect.poll(states, wait).toEqual(['ready', 'failed']);
	expect((await second.status())?.different).toEqual([1]);
	expect(await realpath(join(dir, 'last-passed'))).toBe(passed);
	const combined = await record();
	expect(combined).toMatchObject({
		htmlHash: single?.htmlHash, zipHash: single?.zipHash, verdict: { comparison: { version: webkit, ok: false } },
		otherComparisons: [single?.verdict.comparison]
	});
	expect(parseBakeCompletion({ ...combined, otherComparisons: [combined?.verdict.comparison] })).toBeNull();
	expect(parseBakeCompletion({ ...combined, otherComparisons: [{ ...single?.verdict.comparison, checks: [] }] })).toBeNull();
	const stable = await pointer();
	await first.live.close();
	const again = open(chrome);
	await expect.poll(async () => (await again.status())?.state, wait).toBe('ready');
	expect(await pointer()).toBe(stable);
	expect([build, chrome.compare, other.compare].map((call) => call.mock.calls.length)).toEqual([1, 1, 1]);

	await writeFile(join(latest, 'deck.zip'), '손상');
	expect((await again.status())?.state).toBe('checking');
	expect((await second.status())?.state).toBe('checking');
	await expect.poll(async () => [(await again.status())?.state, (await second.status())?.state], wait).toEqual(['ready', 'failed']);
	expect(await pointer()).not.toBe(stable);
	expect((await readFile(join(latest, 'deck.zip'))).subarray(0, 2).toString()).toBe('PK');
	await second.live.close();
	await save('B');
	expect((await again.status())?.state).toBe('checking');
	await expect.poll(async () => (await again.status())?.state, wait).toBe('ready');
	expect((await record())?.inputHash).not.toBe(single?.inputHash);
	expect((await record())?.otherComparisons).toBeUndefined();
	expect(await realpath(join(dir, 'last-passed'))).toBe(await realpath(latest));
});

it('브라우저·비교기 판마다 직접 대조하고 일시적 실패만 재시작 때 갱신한다. 취소된 사본은 게시하지 않는다', async (ctx) => {
	const { build, first, common, dir, pointer, record } = await start(ctx, 'ready');
	expect((await first.status())?.unchecked).toEqual([1]);
	const generation = await first.live.generations.current();
	const input = await readLiveInput(common.contentRoot, id, generation, common);
	await first.live.close();
	if (!input || !generation.generation) throw new Error('첫 입력을 읽을 수 없다');
	const generationId = generation.generation.manifest.id;
	const run = async (verifier: LiveVerifier, observed?: string, stop = new AbortController()) => {
		const job = { id, signal: stop.signal, shutdown: stop.signal, isCurrent: () => !stop.signal.aborted };
		const result = await publishLive({ ...common, verifier }, job, input, async () => generationId, job.isCurrent, observed);
		if (typeof result === 'string') throw new Error(result);
		return result;
	};
	// 단독 검증기의 일시 실패는 기존처럼 자식부터 다시 굽는다.
	const chrome = verifier(chromium);
	expect((await run(chrome))?.bake.state).toBe('ready');
	expect(build).toHaveBeenCalledTimes(2);
	const newer = verifier({ ...chromium, browser: '124' }, 'compare');
	const next = verifier({ ...chromium, comparator: '2' }, 'ready');
	expect((await run(newer))?.bake.different).toEqual([1]);
	expect((await run(next))?.bake.unchecked).toEqual([1]);
	const other = verifier(webkit);
	const latest = await run(other);
	const stable = await pointer();
	expect((await run(next, latest?.stamp))?.bake.unchecked).toEqual([1]);
	expect((await run(newer))?.bake.different).toEqual([1]);
	expect((await run(chrome))?.bake.state).toBe('ready');
	expect(await pointer()).toBe(stable);
	for (const check of [chrome, newer, next, other]) expect(check.compare).toHaveBeenCalledTimes(1);

	const stop = new AbortController();
	const cancelled = verifier({ ...webkit, browser: '125' });
	cancelled.compare.mockImplementationOnce(async () => {
		stop.abort();
		return { ok: true, version: await cancelled.version(), checks: [], failures: [] };
	});
	expect(await run(cancelled, undefined, stop)).toBeNull();
	expect(await pointer()).toBe(stable);
	expect((await readdir(dir)).filter((name) => /^\.(staging|next|work)-/.test(name))).toEqual([]);
	const fixed = verifier(await next.version());
	expect((await run(fixed))?.bake.state).toBe('ready');
	expect(fixed.compare).toHaveBeenCalledOnce();
	expect(await pointer()).not.toBe(stable);
	expect((await record())?.otherComparisons).toHaveLength(3);
	expect((await run(newer))?.bake.different).toEqual([1]);
	expect(newer.compare).toHaveBeenCalledOnce();
	expect(build).toHaveBeenCalledTimes(2);
});

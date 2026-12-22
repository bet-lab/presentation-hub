import { mkdir, readdir, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/slices/deck-catalog/index.server.ts';
import * as child from '../../src/slices/stage-build/auto-bake-process.server.ts';
import { withPublicationLock } from '../../src/slices/stage-build/bake-publish-lock.server.ts';
import { createLiveBakes, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import * as publishing from '../../src/slices/stage-build/live-publish.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';

afterEach(() => { vi.restoreAllMocks(); });

it.each(['시작 전', '대조 중'])('%s 게시 잠금에 막히면 다시 촬영하지 않고 한 번만 경고한 뒤 소유자가 풀면 게시한다', async (when) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-live-publish-lock-');
	onTestFinished(tmp.cleanup);
	const id = 'test';
	const contentRoot = content.root;
	const cacheDir = join(tmp.dir, 'cache');
	const dataDir = join(tmp.dir, 'data');
	const dir = join(dataDir, 'bakes', id);
	await mkdir(dir, { recursive: true });
	await rename(join(contentRoot, 'decks'), join(contentRoot, 'unused'));
	await putDeck(contentRoot, id, deckJson({
		id, title: '제목', segments: [{ id: 'one', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '제목' }, beats: [] }]
	}));

	const locked = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let holding: Promise<void | null> | undefined;
	const hold = () => {
		holding = withPublicationLock(dir, async () => {
			locked.resolve();
			await release.promise;
		});
		return locked.promise;
	};
	onTestFinished(async () => { release.resolve(); await holding; });
	const late = when === '대조 중';
	if (!late) await hold();
	// 같은 PID가 살아 있거나 권한이 없어도 소유자를 건드리지 않는다.
	const kill = process.kill.bind(process);
	const probe = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
		if (!late && pid === process.pid && signal === 0) throw Object.assign(new Error('권한 없음'), { code: 'EPERM' });
		return kill(pid, signal);
	});
	const version = { engine: 'chromium', browser: '123', comparator: '1' } as const;
	const compare = vi.fn<LiveVerifier['compare']>(async () => {
		if (late && !holding) await hold();
		const at = { stop: 0, segmentId: 'one', pixels: 0, channel: 0 };
		return {
			ok: true, version, failures: [], checks: [
				{ ...at, format: 'hub', phase: 'repaint' }, { ...at, format: 'inline', phase: 'repaint' },
				{ ...at, format: 'folder', phase: 'repaint' }, { ...at, format: 'inline', phase: 'compare' },
				{ ...at, format: 'folder', phase: 'compare' }
			]
		};
	});
	const build = vi.spyOn(child, 'runAutoBake');
	const publish = vi.spyOn(publishing, 'publishLive');
	const notices = vi.fn();
	const error = vi.spyOn(console, 'error').mockImplementation(() => {});
	const now = performance.now.bind(performance);
	let offset = 0;
	vi.spyOn(performance, 'now').mockImplementation(() => now() + offset);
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
	const wait = { timeout: 30_000 };
	const deck = async () => (await live.decks()).decks[0];
	await expect.poll(() => publish.mock.settledResults[0]?.value, wait).toBe('busy');
	expect(await deck()).toMatchObject({ bake: { state: 'checking' }, warnings: [] });
	const lock = join(dir, '.publish.lock');
	const owners = await readdir(lock);
	notices.mockClear();
	offset = 300_001;
	const warning = { bake: { state: 'failed' }, warnings: [{ rule: 'bake-lock', message: expect.stringContaining('데이터 폴더') }] };
	await expect.poll(deck, wait).toMatchObject(warning);
	await expect.poll(() => publish.mock.settledResults[2]?.value, wait).toBe('busy');
	expect(await deck()).toMatchObject(warning);
	expect(await readdir(lock)).toEqual(owners);
	expect(probe).toHaveBeenCalledWith(process.pid, 0);
	expect(error).toHaveBeenCalledOnce();
	expect(notices).toHaveBeenCalledOnce();
	for (const action of [build, compare]) expect(action).toHaveBeenCalledTimes(late ? 1 : 0);

	release.resolve();
	await holding;
	await expect.poll(deck, wait).toMatchObject({ bake: { state: 'ready' }, warnings: [] });
	for (const action of [build, compare]) expect(action).toHaveBeenCalledTimes(late ? 2 : 1);
	expect((await stat(join(dir, 'latest', 'deck.zip'))).size).toBeGreaterThan(0);
});

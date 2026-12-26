import { readFile, rename, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { openBakeDeck } from '../../src/apps/open-deck.server.ts';
import { listDecks } from '../../src/apps/decks.server.ts';
import { createLiveBakes } from '../../src/slices/stage-build/index.server.ts';
import { publicationStamp } from '../../src/slices/stage-build/bake-store.server.ts';
import * as inputs from '../../src/slices/stage-build/bake-watch.server.ts';
import * as publishing from '../../src/slices/stage-build/live-publish.server.ts';
import * as generations from '../../src/slices/stage-build/watch.server.ts';
import { BUILDER, copyExampleContent, HUB, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function options(contentRoot: string, cacheDir: string): Parameters<typeof createLiveBakes>[0] {
	return {
		contentRoot, cacheDir, cachePath: cacheDir, hubRoot: HUB, builderJs: BUILDER, watchMode: 'poll',
		dataDir: join(cacheDir, 'data'), origin: 'http://localhost', skipBake: false,
		list: (scenes) => listDecks({ contentRoot, scenes }), openDeck: openBakeDeck, publish() {},
		readCheckout: async () => null, deckSourcePaths: async () => [], mediaSourcePaths: async () => [],
		objectHomes: async () => [], candidates: async () => [], derived: async () => [],
		select: async () => ({ media: [], aliases: {} }), verified: async () => true,
		verifier: {
			async version() { throw new Error('검증기 호출'); },
			async compare() { throw new Error('화면 대조 호출'); },
			async close() {}
		}
	};
}

it('목록 요청 없이 새 세대가 처음부터 거절된 덱과 나중에 거절된 덱을 복구한다', async ({ onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const cache = await tempDir('ph-recover-');
	onTestFinished(cache.cleanup);
	const root = content.root;
	await rename(join(root, 'decks'), join(root, 'examples'));
	for (const [id, scene, field] of [
		['original', 'sample-card', 'title'], ['later', 'sample-card', 'caption'],
		['deleted', 'sample-card', 'caption'], ['other', 'title', 'title']
	]) {
		const segment = { id: 'one', scene, sceneVersion: 1, seed: 1, props: { [field]: '제목' }, beats: [] };
		await putDeck(root, id, deckJson({ id, title: id, segments: [segment] }));
	}
	const starts: string[] = [];
	vi.spyOn(publishing, 'publishLive').mockImplementation(async (options, job, source) => {
		starts.push(job.id);
		return { bake: { input: source.input, state: 'ready', different: [] }, stamp: publicationStamp(options, job.id) };
	});
	const open = vi.fn(openBakeDeck);
	const live = createLiveBakes({ ...options(root, cache.dir), openDeck: open });
	onTestFinished(live.close);
	const wait = { timeout: 15_000 };
	await expect.poll(() => starts.toSorted(), wait).toEqual(['original', 'other']);
	open.mockClear();
	await rename(join(root, 'decks/deleted'), join(root, 'removed'));
	await expect.poll(() => open.mock.calls.some(([{ id }]) => id === 'deleted'), wait).toBe(true);
	open.mockClear();
	const scene = join(root, 'scenes/sample-card/scene.ts');
	const preview = join(root, 'scenes/sample-card/preview.json');
	const source = await readFile(scene, 'utf8');
	const example = await readFile(preview, 'utf8');
	await writeFile(scene, source.replace('title:', 'caption:'));
	await writeFile(preview, example.replace('"title"', '"caption"'));
	await expect.poll(() => starts.slice(2), wait).toEqual(['later']);
	await writeFile(scene, source);
	await writeFile(preview, example);
	await expect.poll(() => starts.slice(2), wait).toEqual(['later', 'original']);
	expect(open.mock.calls.some(([{ id }]) => id === 'deleted')).toBe(false);
});

it.each(['native', 'poll'] as const)('%s 감시가 목록 요청 없이 링크 대상이 바뀐 덱만 다시 굽기에 넘긴다', async (watchMode) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const cache = await tempDir('ph-linked-');
	onTestFinished(cache.cleanup);
	const root = content.root;
	await rename(join(root, 'decks'), join(root, 'examples'));
	const text = (id: string, title: string) => deckJson({
		id, title, segments: [{ id: 'one', scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] }]
	});
	const direct = ['folder', 'file', 'other'];
	for (const id of direct) await putDeck(root, id, text(id, '처음'));
	const folder = join(root, 'decks/folder');
	const file = join(root, 'decks/file/deck.json');
	await rename(folder, join(root, 'external'));
	await symlink('../external', folder, 'dir');
	await rename(file, join(root, 'external.json'));
	await symlink('../../external.json', file);
	const starts: string[] = [];
	vi.spyOn(publishing, 'publishLive').mockImplementation(async (options, job, source) => {
		starts.push(job.id);
		return { bake: { input: source.input, state: 'ready', different: [] }, stamp: publicationStamp(options, job.id) };
	});
	const live = createLiveBakes({ ...options(root, cache.dir), watchMode });
	onTestFinished(live.close);
	const wait = { timeout: 15_000 };
	await expect.poll(() => starts.toSorted(), wait).toEqual(direct.toSorted());
	await writeFile(join(root, 'external/deck.json'), text('folder', '저장'));
	await writeFile(join(root, 'replace'), text('file', '교체'));
	await rename(join(root, 'replace'), join(root, 'external.json'));
	await expect.poll(() => starts.slice(3).toSorted(), wait).toEqual(['file', 'folder']);
});

function startup() {
	vi.useFakeTimers();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(generations, 'createGenerationWatch').mockReturnValue({
		generations: {
			current: async () => ({ generation: null, lastBuild: null }),
			withCommit: async () => ({ generation: null, lastBuild: null, commit: null }),
			idle: async () => {}, confirmSources: () => true, settled: () => true,
			file: async () => new Response(), rebuild() {}, close: async () => {}
		},
		snapshot: () => ({ generation: null, lastBuild: null }), pause: async () => {}, checkpoint() {}, resume() {}, adopt: vi.fn(), sourcesFor: vi.fn()
	});
	const close = vi.fn();
	const install = vi.spyOn(inputs, 'watchBakeInputs').mockReturnValue({ close, flush() {} });
	const objectHomes = vi.fn(async (): Promise<string[]> => []).mockRejectedValueOnce(new Error('경로 조회 실패'));
	const list = vi.fn(async () => ({ decks: [], unreadable: [] }));
	const live = createLiveBakes({ ...options('/content', '/cache'), objectHomes, list });
	return { live, close, install, objectHomes, list };
}

it('경로 조회, 감시 설치, 첫 목록 대조와 이후 대조가 각각 실패해도 다시 걸고 한 번만 닫는다', async () => {
	const { live, close, install, list } = startup();
	install.mockImplementationOnce(() => { throw new Error('설치 실패'); });
	list.mockRejectedValueOnce(new Error('첫 대조 실패'));
	await vi.advanceTimersByTimeAsync(10_000);
	expect(install).toHaveBeenCalledTimes(2);
	expect(list).toHaveBeenCalledTimes(2);
	list.mockRejectedValueOnce(new Error('재대조 실패'));
	install.mock.calls.at(-1)?.[0].onChange({ kind: 'rescan' });
	await vi.advanceTimersByTimeAsync(10_000);
	expect(list).toHaveBeenCalledTimes(4);
	expect(install).toHaveBeenCalledTimes(2);
	await Promise.all([live.close(), live.close()]);
	expect(close).toHaveBeenCalledTimes(1);
	expect(vi.getTimerCount()).toBe(0);
});

it('재시도 전에 닫으면 예약을 걷고, 재시도 도중 닫으면 뒤늦게 감시를 걸지 않는다', async () => {
	const { live, objectHomes, install } = startup();
	await vi.advanceTimersByTimeAsync(0);
	expect(vi.getTimerCount()).toBe(2); // 게시 상태 대조와 감시 설치 재시도
	await live.close();
	expect(vi.getTimerCount()).toBe(0);
	const waiting = Promise.withResolvers<string[]>();
	objectHomes.mockRejectedValueOnce(new Error('경로 조회 실패')).mockReturnValueOnce(waiting.promise);
	const next = createLiveBakes({ ...options('/content', '/cache'), objectHomes });
	await vi.advanceTimersByTimeAsync(10_000);
	expect(objectHomes).toHaveBeenCalledTimes(3);
	const closing = next.close();
	waiting.resolve([]);
	await closing;
	expect(install).not.toHaveBeenCalled();
	expect(vi.getTimerCount()).toBe(0);
});

it('감시를 설치하다 실패해도 앞서 건 감시의 타이머가 남지 않는다', async ({ onTestFinished }) => {
	const tmp = await tempDir('ph-watch-');
	onTestFinished(tmp.cleanup);
	vi.useFakeTimers();
	const objectHomes: string[] = [tmp.dir];
	Object.defineProperty(objectHomes, '0', { get() { throw new Error('경로 해석 실패'); } });
	expect(() => inputs.watchBakeInputs({
		contentRoot: tmp.dir, objectHomes, watchMode: 'poll', onChange() {}
	})).toThrow('경로 해석 실패');
	expect(vi.getTimerCount()).toBe(0);
});

import { createHash } from 'node:crypto';
import { mkdir, readFile, readlink, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/apps/decks.server.ts';
import { bakeCandidates, objectHomes, openMediaShelf } from '../../src/slices/media/index.server.ts';
import * as inputWatch from '../../src/slices/stage-build/bake-watch.server.ts';
import { createLiveBakes, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { themeCss } from '../helpers/theme.ts';

const version = { engine: 'chromium', browser: '123', comparator: '1' } as const;

/** 실제 굽기와 게시를 쓰고, 정지 자리 한 개의 화면 대조만 대신한다. */
const passed: LiveVerifier['compare'] = async () => {
	const at = { stop: 0, segmentId: 'one', pixels: 0, channel: 0 };
	return { version, ok: true, failures: [], checks: [
		{ ...at, format: 'hub', phase: 'repaint' }, { ...at, format: 'inline', phase: 'repaint' },
		{ ...at, format: 'folder', phase: 'repaint' }, { ...at, format: 'inline', phase: 'compare' },
		{ ...at, format: 'folder', phase: 'compare' }
	] };
};

it('공통 테마의 첫 판정 철회와 완료는 바로 알리고 중간 입력 갱신을 묶는다', { timeout: 90_000 }, async ({ onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-bake-notices-');
	onTestFinished(tmp.cleanup);
	const fast = ['fast-a', 'fast-b', 'fast-c'];
	const affected = [...fast, 'slow'];
	const original = affected.map((id) => [id, Promise.withResolvers<void>()] as const);
	const { root: contentRoot } = content;
	const cacheDir = join(tmp.dir, 'cache');
	const theme = join(contentRoot, 'themes/shared');
	const css = join(theme, 'theme.css');
	await rename(join(contentRoot, 'decks'), join(tmp.dir, 'unused'));
	await mkdir(theme, { recursive: true });
	await writeFile(css, themeCss('shared'));
	for (const id of [...affected, 'unrelated']) {
		const deck = deckJson({ id, title: id, segments: [
			{ id: 'one', scene: 'title', sceneVersion: 1, props: { title: id }, seed: 1, beats: [] }
		] });
		await putDeck(contentRoot, id, id === 'unrelated' ? deck : deck.replace('"theme": "default"', '"theme": "shared"'));
	}

	const compare = vi.fn(passed);
	const gates = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
	const notices: string[] = [];
	const live = createLiveBakes({
		...bakePorts, hubRoot: HUB, contentRoot, builderJs: BUILDER, cacheDir, cachePath: cacheDir, dataDir: join(tmp.dir, 'data'),
		origin: 'http://localhost', skipBake: false, watchMode: 'poll',
		objectHomes: async () => [], candidates: async () => [], derived: async () => [],
		select: async () => ({ media: [], aliases: {} }), verified: async () => true,
		verifier: { version: async () => version, compare, close: async () => {} },
		list: (scenes) => listDecks({ contentRoot, scenes }),
		publish: (event) => { if (event.event === 'decks') notices.push(event.data.revision); },
		openDeck: async (input) => {
			const opened = await bakePorts.openDeck(input);
			const gate = gates.get(input.id);
			gates.delete(input.id);
			await gate?.promise;
			return opened;
		}
	});
	onTestFinished(async () => {
		for (const [, gate] of original) gate.resolve();
		await live.close();
	});
	const status = async () => new Map((await live.decks()).decks.map(({ id, bake }) => [id, bake]));
	const wait = { timeout: 30_000 };
	await expect.poll(async () => [...(await status()).values()].map(({ state }) => state), wait).toEqual(Array(5).fill('ready'));
	const before = await status();
	for (const [id, gate] of original) gates.set(id, gate);
	const since = notices.length;
	await writeFile(css, themeCss('shared', '.ph-theme[data-theme="shared"] { color: #12636d; }'));
	await expect.poll(() => notices.length, wait).toBeGreaterThan(since);
	const withdrawn = await status();
	for (const id of affected) expect(withdrawn.get(id)).toEqual({ ...before.get(id), state: 'checking' });
	expect(withdrawn.get('unrelated')).toEqual(before.get('unrelated'));

	// 같은 빌드의 입력이 다른 이벤트 루프 차례에 끝난다. 마지막 조회는 계속 보류한다.
	await expect.poll(() => gates.size, wait).toBe(0);
	const beforeUpdates = notices.length;
	for (const [, gate] of original.slice(0, fast.length)) {
		gate.resolve();
		await setImmediate();
	}
	await expect.poll(() => notices.length, { timeout: 900, interval: 10 }).toBe(beforeUpdates + 1);
	const updated = await status();
	for (const id of fast) {
		expect(updated.get(id)?.input).not.toBe(before.get(id)?.input);
		expect(updated.get(id)?.state).toBe('checking');
	}
	expect(updated.get('slow')).toEqual(withdrawn.get('slow'));
	await expect.poll(async () => (await status()).get('fast-a')?.state, wait).toBe('ready');
	expect(notices.length).toBeGreaterThan(beforeUpdates + 1);
	original.at(-1)?.[1].resolve();
	await expect.poll(async () => [...(await status()).values()].map(({ state }) => state), wait).toEqual(Array(5).fill('ready'));
	const complete = await status();
	expect(complete.get('unrelated')).toEqual(before.get('unrelated'));
	expect(complete.get('slow')?.input).not.toBe(before.get('slow')?.input);
	await expect.poll(() => compare.mock.calls.length, wait).toBe(9);
});

it('공유 그림의 중복 알림을 건너뛰고 연속 변경으로 취소한 굽기는 게시하지 않는다', { timeout: 90_000 }, async ({ onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-shared-media-notices-');
	onTestFinished(tmp.cleanup);
	const { root: contentRoot } = content;
	const cacheDir = join(tmp.dir, 'cache');
	const dataDir = join(tmp.dir, 'data');
	const pages = JSON.parse(await readFile(join(contentRoot, 'decks/pages/deck.json'), 'utf8'));
	const image = pages.segments.find((segment: { scene: string }) => segment.scene === 'full-image');
	const hash: string = image.props.image.slice('media:'.length);
	const meta = join(contentRoot, 'media/meta', hash.slice(0, 2), hash + '.json');
	const metadata = await readFile(meta, 'utf8');
	const ids = ['first', 'second'];
	const save = (id: string, title: string) => putDeck(contentRoot, id, deckJson({ id, title, segments: [{ ...image, id: 'one' }] }));
	await rename(join(contentRoot, 'decks'), join(tmp.dir, 'unused'));
	for (const id of ids) await save(id, '기존');
	await putDeck(contentRoot, 'unrelated', deckJson({ id: 'unrelated', title: '독립', segments: [
		{ id: 'one', scene: 'title', sceneVersion: 1, props: { title: '독립' }, seed: 1, beats: [] }
	] }));

	const compare = vi.fn(passed);
	const notices: string[] = [];
	const watch = vi.spyOn(inputWatch, 'watchBakeInputs').mockReturnValue({ close() {}, flush() {} });
	const openDeck = vi.fn(bakePorts.openDeck);
	onTestFinished(() => watch.mockRestore());
	const roots = { hubRoot: HUB, contentRoot };
	const shelf = openMediaShelf(roots, { readCheckout });
	const live = createLiveBakes({
		...bakePorts, ...roots, openDeck, builderJs: BUILDER, cacheDir, cachePath: cacheDir, dataDir,
		origin: 'http://localhost', skipBake: false, watchMode: 'poll',
		objectHomes: () => objectHomes(roots, readCheckout),
		candidates: (uses) => bakeCandidates(contentRoot, uses),
		select: (uses) => shelf.selectForBake({ contentRoot, uses }),
		derived: (uses) => shelf.derived({ contentRoot, uses }), verified: shelf.verified,
		verifier: { version: async () => version, compare, close: async () => {} },
		list: (scenes) => listDecks({ contentRoot, scenes }),
		publish: (event) => { if (event.event === 'decks') notices.push(event.data.revision); }
	});
	const release = Promise.withResolvers<void>();
	const releaseFresh = Promise.withResolvers<void>();
	const releaseInput = Promise.withResolvers<void>();
	onTestFinished(async () => { release.resolve(); releaseFresh.resolve(); releaseInput.resolve(); await live.close(); });
	const status = async () => (await live.decks()).decks.map(({ bake }) => bake);
	const wait = { timeout: 30_000 };
	const ready = () => expect.poll(async () => (await status()).map(({ state }) => state), wait).toEqual(Array(3).fill('ready'));
	const pointers = () => Promise.all([...ids, 'unrelated'].map((id) => readlink(join(dataDir, 'bakes', id, '.current'))));
	await ready();
	const original = await status();
	const initialPointers = await pointers();
	const notify = watch.mock.calls[0][0].onChange;
	const mediaChanged = () => notify({ kind: 'media', hash });
	const initialNotices = notices.length;
	await writeFile(meta, metadata + '\n');
	mediaChanged();
	await expect.poll(() => notices.length, wait).toBeGreaterThan(initialNotices);
	expect(await status()).toEqual(original.map((bake, i) => ({ ...bake, state: i < 2 ? 'checking' : 'ready' })));
	// 입력을 다시 읽어도 판은 같다. 기존 두 파일을 복원한 완료 알림 두 개만 더 온다.
	await ready();
	expect(notices.length - initialNotices).toBe(3);
	expect(await pointers()).toEqual(initialPointers);
	expect(compare).toHaveBeenCalledTimes(3);

	const started = Promise.withResolvers<AbortSignal | undefined>();
	const freshStarted = Promise.withResolvers<void>();
	compare.mockImplementationOnce(async (...args) => {
		started.resolve(args[1]);
		await release.promise;
		return passed(...args);
	});
	compare.mockImplementationOnce(async (...args) => {
		freshStarted.resolve();
		await releaseFresh.promise;
		return passed(...args);
	});
	for (const id of ids) await save(id, '중간');
	mediaChanged();
	const signal = await started.promise;
	const beforeRapid = notices.length;
	for (const id of ids) await save(id, '최신');
	mediaChanged();
	await setImmediate();
	mediaChanged();
	expect(signal?.aborted).toBe(true);
	expect(await pointers()).toEqual(initialPointers);
	await expect.poll(() => notices.length, wait).toBeGreaterThan(beforeRapid);
	expect(notices.length - beforeRapid).toBe(1);
	release.resolve();
	await freshStarted.promise;
	expect(await pointers()).toEqual(initialPointers);
	releaseFresh.resolve();
	await ready();
	const finalPointers = await pointers();
	for (const [index, id] of ids.entries()) {
		expect(finalPointers[index]).not.toBe(initialPointers[index]);
		const html = await readFile(join(dataDir, 'bakes', id, 'latest/deck.html'), 'utf8');
		expect(html).toContain('"title":"최신"');
	}
	expect(finalPointers.at(-1)).toBe(initialPointers.at(-1));
	expect(compare).toHaveBeenCalledTimes(6);

	const error = vi.spyOn(console, 'error').mockImplementation(() => {});
	onTestFinished(() => error.mockRestore());
	openDeck.mockImplementation(async (input) => {
		if (input.id === 'first') throw new Error('입력 읽기 실패');
		await releaseInput.promise;
		return bakePorts.openDeck(input);
	});
	const beforeFailure = notices.length;
	mediaChanged();
	await expect.poll(() => notices.length, wait).toBe(beforeFailure + 2);
	expect((await status()).map(({ state }) => state)).toEqual(['failed', 'checking', 'ready']);
	expect(await pointers()).toEqual(finalPointers);
});

it('덱을 저장하면 그 덱과 파일의 태그를 한 번 알리고, 굽기가 나아간 알림에는 바뀐 덱을 적지 않는다', { timeout: 90_000 }, async ({ onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-deck-tags-');
	onTestFinished(tmp.cleanup);
	const { root: contentRoot } = content;
	const cacheDir = join(tmp.dir, 'cache');
	await rename(join(contentRoot, 'decks'), join(tmp.dir, 'unused'));
	const save = async (id: string, title: string) => {
		const text = deckJson({ id, title, segments: [{ id: 'one', scene: 'title', sceneVersion: 1, props: { title }, seed: 1, beats: [] }] });
		await putDeck(contentRoot, id, text);
		return '"' + createHash('sha256').update(await readFile(join(contentRoot, 'decks', id, 'deck.json'))).digest('hex') + '"';
	};
	await save('talk', '처음');
	const notices: (Record<string, string | null> | undefined)[] = [];
	const greetings: unknown[] = [];
	const live = createLiveBakes({
		...bakePorts, hubRoot: HUB, contentRoot, builderJs: BUILDER, cacheDir, cachePath: cacheDir, dataDir: join(tmp.dir, 'data'),
		origin: 'http://localhost', skipBake: false, watchMode: 'poll',
		objectHomes: async () => [], candidates: async () => [], derived: async () => [],
		select: async () => ({ media: [], aliases: {} }), verified: async () => true,
		verifier: { version: async () => version, compare: passed, close: async () => {} },
		list: (scenes) => listDecks({ contentRoot, scenes }),
		publish: (event) => { if (event.event === 'decks') notices.push(event.data.tags); },
		// 바뀐 덱을 읽는 사이마다 새 창이 구독한다. 그 창에 보내는 인사는 다음 알림에 적을 덱을 지우지 않는다.
		openDeck: async (input) => {
			greetings.push(...(await live.greeting()).flatMap(({ event, data }) => event === 'decks' ? [data] : []));
			return bakePorts.openDeck(input);
		}
	});
	onTestFinished(() => live.close());
	const bakes = async () => (await live.decks()).decks.map(({ id, bake }) => [id, bake.state]);
	const wait = { timeout: 30_000 };
	await expect.poll(bakes, wait).toEqual([['talk', 'ready']]);
	// 켤 때 전부 읽은 알림은 무엇이 바뀌었는지 말하지 않는다.
	expect(notices).toContain(undefined);

	/** 그 일로 온 알림. 굽기까지 끝난 뒤에 모은다. */
	const during = async (act: () => Promise<unknown>, after: string[][]) => {
		const from = notices.length;
		await act();
		await expect.poll(() => notices.length, wait).toBeGreaterThan(from);
		await expect.poll(bakes, wait).toEqual(after);
		await expect.poll(() => notices.slice(from).filter((tags) => tags && !Object.keys(tags).length).length, wait).toBeGreaterThan(0);
		return notices.slice(from);
	};
	let tag = '';
	for (const [id, title] of [['talk', '고침'], ['new', '새 덱']]) {
		const seen = await during(async () => { tag = await save(id, title); }, id === 'new' ? [['new', 'ready'], ['talk', 'ready']] : [['talk', 'ready']]);
		expect(seen.filter((tags) => !tags || Object.keys(tags).length)).toEqual([{ [id]: tag }]);
	}
	expect(greetings.length).toBeGreaterThan(2);
	expect(greetings).toEqual(greetings.map(() => ({ revision: expect.any(String) })));
	const from = notices.length;
	await rm(join(contentRoot, 'decks/new'), { recursive: true });
	await expect.poll(() => notices.slice(from), wait).toContainEqual({ new: null });
});

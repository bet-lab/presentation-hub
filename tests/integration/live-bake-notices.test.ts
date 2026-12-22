import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/slices/deck-catalog/index.server.ts';
import { createLiveBakes, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { themeCss } from '../helpers/theme.ts';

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

	const version = { engine: 'chromium', browser: '123', comparator: '1' } as const;
	const compare = vi.fn<LiveVerifier['compare']>(async () => {
		const at = { stop: 0, segmentId: 'one', pixels: 0, channel: 0 };
		return { version, ok: true, failures: [], checks: [
			{ ...at, format: 'hub', phase: 'repaint' }, { ...at, format: 'inline', phase: 'repaint' },
			{ ...at, format: 'folder', phase: 'repaint' }, { ...at, format: 'inline', phase: 'compare' },
			{ ...at, format: 'folder', phase: 'compare' }
		] };
	});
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

import { cp, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { openBakeDeck } from '../../src/apps/open-deck.server.ts';
import { listDecks } from '../../src/slices/deck-catalog/index.server.ts';
import { createLiveBakes } from '../../src/slices/stage-build/index.server.ts';
import { publicationStamp } from '../../src/slices/stage-build/bake-store.server.ts';
import * as builder from '../../src/slices/stage-build/builder-process.server.ts';
import * as publishing from '../../src/slices/stage-build/live-publish.server.ts';
import { BUILDER, copyExampleContent, HUB, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';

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

/** 실제 감시·빌더를 쓰고, 늦게 끝난 이전 비교만 임의로 풀어 준다. */
it('장면 밖 공통 모듈의 변경을 즉시 알리고 실패 뒤 같은 바이트와 새 판을 모두 복구한다', { timeout: 90_000 }, async ({ onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const cache = await tempDir('ph-live-shared-');
	onTestFinished(cache.cleanup);
	const root = content.root;
	await rename(join(root, 'decks'), join(root, 'examples'));
	const card = join(root, 'scenes/sample-card');
	const other = join(root, 'scenes/other');
	await cp(card, other, { recursive: true });
	const declaration = join(other, 'scene.ts');
	await writeFile(declaration, (await readFile(declaration, 'utf8')).replace('sample-card', 'other'));
	const shared = join(root, 'scenes/shared.ts');
	const original = "export const extra = '처음';\n";
	await writeFile(shared, original);
	const component = join(card, 'Scene.svelte');
	const code = (await readFile(component, 'utf8'))
		.replace('<script lang="ts">', '<script lang="ts">\n import { extra } from "../shared";')
		.replace('{title}</h2>', '{title} {extra}</h2>');
	await writeFile(component, code);
	for (const id of ['sample-card', 'other', 'title']) {
		const segment = { id: 'one', scene: id, sceneVersion: 1, seed: 1, props: { title: id }, beats: [] };
		await putDeck(root, id, deckJson({ id, title: id, segments: [segment] }));
	}

	const starts: string[] = [];
	const resume = Promise.withResolvers<void>();
	let pauseNext = false;
	let slow: AbortSignal | undefined;
	const publish = vi.spyOn(publishing, 'publishLive').mockImplementation(async (o, job, source) => {
		starts.push(job.id);
		if (pauseNext && job.id === 'sample-card') {
			pauseNext = false;
			slow = job.signal;
			await resume.promise;
		}
		return { bake: { input: source.input, state: 'ready', different: [] }, stamp: publicationStamp(o, job.id) };
	});
	const events: string[] = [];
	const live = createLiveBakes({
		...options(root, cache.dir), publish: (notice) => {
			events.push(notice.event === 'decks' ? 'decks' : notice.data.ok ? 'built' : 'failed');
		}
	});
	onTestFinished(async () => {
		resume.resolve();
		await live.close();
		publish.mockRestore();
	});
	const wait = { timeout: 18_000 };
	const sample = async () => (await live.decks()).decks.find(({ id }) => id === 'sample-card')?.bake;
	await expect.poll(async () => (await live.decks()).decks.map(({ bake }) => bake.state), wait)
		.toEqual(['ready', 'ready', 'ready']);
	const before = await live.decks();
	const inputs = (await live.generations.current()).generation?.manifest.sceneInputs;
	expect(inputs?.length).toBeGreaterThan(0);
	expect(JSON.stringify(inputs)).not.toContain('shared.ts');
	const first = await sample();
	const unchanged = before.decks.filter(({ id }) => id !== 'sample-card');
	events.length = 0;
	await writeFile(shared, 'export const extra = ;');
	await expect.poll(() => events.length, wait).toBeGreaterThan(0);
	expect(events[0]).toBe('decks');
	expect((await sample())?.state).not.toBe('ready');
	await expect.poll(async () => (await sample())?.state, wait).toBe('failed');
	expect(events).toContain('failed');
	const failed = await live.decks();
	expect(failed.generation).toBe(before.generation);
	expect(failed.decks.filter(({ id }) => id !== 'sample-card')).toEqual(unchanged);

	await writeFile(shared, original);
	await expect.poll(sample, wait).toEqual(first);
	expect((await live.decks()).generation).toBe(before.generation);
	pauseNext = true;
	await writeFile(shared, original.replace('처음', '둘째'));
	await expect.poll(() => slow?.aborted, wait).toBe(false);
	const second = await sample();
	expect(second?.input).not.toBe(first?.input);
	await writeFile(shared, 'export const extra = ;');
	await expect.poll(() => slow?.aborted, wait).toBe(true);
	await expect.poll(async () => (await sample())?.state, wait).toBe('failed');
	resume.resolve();
	await live.generations.idle();
	expect((await sample())?.state).toBe('failed');
	await writeFile(shared, original.replace('처음', '셋째'));
	await expect.poll(async () => (await sample())?.state, wait).toBe('ready');
	expect((await sample())?.input).not.toBe(second?.input);

	await writeFile(component, '<p></div>');
	await expect.poll(async () => (await sample())?.state, wait).toBe('failed');
	expect((await live.decks()).decks.filter(({ id }) => id !== 'sample-card')).toEqual(unchanged);
	await writeFile(component, code);
	await expect.poll(async () => (await sample())?.state, wait).toBe('ready');
	expect(starts.slice(3)).toEqual(['sample-card', 'sample-card', 'sample-card', 'sample-card']);

	// 변경 경로를 특정하지 못한 재빌드만 실패시킨다. 직전 세대는 계속 제공하지만 판정은 보류한다.
	const run = vi.spyOn(builder, 'runBuilder').mockResolvedValueOnce({
		reply: { ok: false, errors: [{ rule: 'compile-failed', scene: null, message: '실패' }] }, lingering: null
	});
	onTestFinished(() => { run.mockRestore(); });
	const states = async () => (await live.decks()).decks.map(({ bake }) => bake.state);
	live.generations.rebuild();
	await expect.poll(states, wait).toEqual(['failed', 'failed', 'failed']);
	live.generations.rebuild();
	await expect.poll(states, wait).toEqual(['ready', 'ready', 'ready']);
});

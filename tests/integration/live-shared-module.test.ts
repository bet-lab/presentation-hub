import { cp, mkdir, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { openBakeDeck } from '../../src/apps/open-deck.server.ts';
import { listDecks } from '../../src/slices/deck-catalog/index.server.ts';
import { createLiveBakes } from '../../src/slices/stage-build/index.server.ts';
import { publicationStamp } from '../../src/slices/stage-build/bake-store.server.ts';
import * as builder from '../../src/slices/stage-build/builder-process.server.ts';
import * as publishing from '../../src/slices/stage-build/live-publish.server.ts';
import { scenePathKey } from '../../src/slices/stage-build/scene-source.server.ts';
import { BUILDER, copyExampleContent, HUB, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { themeCss } from '../helpers/theme.ts';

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

it.for(['native', 'poll'] as const)('%s 감시가 기본 장면과 같은 이름의 새 폴더와 기존 자산 폴더에서 장면 충돌을 잡는다', { timeout: 90_000 }, async (watchMode, { onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const cache = await tempDir('ph-scene-collision-');
	onTestFinished(cache.cleanup);
	const root = content.root;
	await rename(join(root, 'decks'), join(root, 'examples'));
	for (const scene of ['sample-card', 'title']) {
		const segment = { id: 'one', scene, sceneVersion: 1, seed: 1, props: { title: scene }, beats: [] };
		await putDeck(root, scene, deckJson({ id: scene, title: scene, segments: [segment] }));
	}
	const theme = join(root, 'themes/unused/theme.css');
	await mkdir(join(root, 'themes/unused'));
	await writeFile(theme, themeCss('unused'));
	const card = join(root, 'scenes/sample-card');
	const incoming = join(root, 'incoming');
	const title = join(root, 'scenes/title');
	await cp(card, incoming, { recursive: true });
	const declaration = join(incoming, 'scene.ts');
	await writeFile(declaration, (await readFile(declaration, 'utf8')).replace('sample-card', 'title'));
	await symlink('_real', title, 'dir');

	const publish = vi.spyOn(publishing, 'publishLive').mockImplementation(async (o, job, source) =>
		({ bake: { input: source.input, state: 'ready', different: [] }, stamp: publicationStamp(o, job.id) }));
	onTestFinished(() => { publish.mockRestore(); });
	const live = createLiveBakes({ ...options(root, cache.dir), watchMode });
	onTestFinished(live.close);
	const wait = { timeout: 18_000 };
	const decks = async () => Object.fromEntries((await live.decks()).decks.map(({ id, bake }) => [id, bake]));
	const ready = async () => {
		await expect.poll(decks, wait).toMatchObject({ title: { state: 'ready' }, 'sample-card': { state: 'ready' } });
		return decks();
	};
	const collide = async (from: string, to: string) => {
		const { generation } = await live.decks();
		await rename(from, to);
		await expect.poll(async () => (await live.generations.current()).lastBuild, wait)
			.toMatchObject({ ok: false, errors: [{ rule: 'catalog-invalid' }] });
		await expect.poll(async () => (await decks()).title?.state, wait).toBe('failed');
		const failed = await decks();
		expect((await live.decks()).generation).toBe(generation);
		await rename(to, from);
		return failed;
	};
	const before = await ready();
	// 첫 빌드 때는 끊긴 링크다. 대상 폴더만 한 번에 들어와도 링크 이름의 장면만 거둔다.
	const initial = (await live.decks()).generation;
	const failed = await collide(incoming, join(root, 'scenes/_real'));
	expect(failed['sample-card']).toEqual(before['sample-card']);
	await expect.poll(decks, wait).toEqual(before);
	expect((await live.decks()).generation).toBe(initial);
	await rename(title, join(root, 'away'));
	await expect.poll(async () => (await live.decks()).generation, wait).not.toBe(initial);
	await expect.poll(decks, wait).toEqual(before);
	await collide(incoming, title);
	await expect.poll(decks, wait).toEqual(before);

	// 같은 이름의 폴더에 다른 장면이 쓰는 자산만 있을 때는 파일의 실제 사용자를 따른다.
	await rename(join(incoming, 'Scene.svelte'), join(root, 'entry'));
	await writeFile(join(incoming, 'base.css'), "@import './layout.css';");
	const style = '.card { padding: 12px; }';
	await writeFile(join(incoming, 'layout.css'), style);
	const component = join(card, 'Scene.svelte');
	const code = (await readFile(component, 'utf8')).replace('<script lang="ts">', '<script lang="ts">\n import "../title/base.css";');
	await rename(incoming, title);
	await writeFile(component, code);
	await expect.poll(async () => (await decks())['sample-card']?.input, wait).not.toBe(before['sample-card']?.input);
	const shared = await ready();
	await writeFile(join(title, 'layout.css'), '.card { invalid');
	await expect.poll(decks, wait).toMatchObject({ title: shared.title, 'sample-card': { state: 'failed' } });
	await writeFile(join(title, 'layout.css'), style);
	await expect.poll(decks, wait).toEqual(shared);

	await collide(join(root, 'entry'), join(title, 'Scene.svelte'));
	await expect.poll(decks, wait).toEqual(shared);
	await writeFile(theme, 'body { color: red; }');
	await expect.poll(async () => (await live.generations.current()).generation?.themeErrors, wait)
		.toContainEqual(expect.objectContaining({ theme: 'unused' }));
	expect(await decks()).toEqual(shared);
});

async function sharedInput(kind: string, card: string, other: string, component: string) {
	const source = await readFile(component, 'utf8');
	if (kind === 'TS') {
		return {
			shared: join(card, '../shared.ts'), original: "export const extra = '처음';\n", broken: 'export const extra = ;',
			code: source.replace('<script lang="ts">', '<script lang="ts">\n import { extra } from "../shared";')
				.replace('{title}</h2>', '{title} {extra}</h2>')
		};
	}
	const dir = join(other, 'styles');
	await mkdir(dir);
	await writeFile(join(card, 'local.css'), "/* @import '../other/unused.css'; */\n@import url('../other/styles/base.css');");
	await writeFile(join(dir, 'base.css'), "@import './layout.css';");
	for (const file of ['icon.svg', 'double.svg', 'embedded.svg']) {
		await writeFile(join(dir, file), '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
	}
	await symlink('icon.svg', join(dir, 'link.svg'));
	return {
		shared: join(dir, 'layout.css'), broken: '.card { invalid',
		original: `.card { background-image: image-set(url('./link.svg?inline') 1x, './double.svg' 2x); }
			.card::after { content: '처음'; }`,
		code: source.replace('<script lang="ts">', '<script lang="ts">\n import "./local.css";')
			.replace('padding: 64px;', "padding: 64px; mask: url('../other/styles/embedded.svg');")
	};
}

/** 실제 감시·빌더를 쓰고, 늦게 끝난 이전 비교만 임의로 풀어 준다. */
it.for(['TS', 'CSS'])('장면 밖 %s 변경을 즉시 알리고 실패 뒤 같은 바이트와 새 판을 모두 복구한다', { timeout: 90_000 }, async (kind, { onTestFinished }) => {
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
	const component = join(card, 'Scene.svelte');
	const { shared, original, broken, code } = await sharedInput(kind, card, other, component);
	await writeFile(shared, original);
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
	if (kind === 'CSS') {
		const owners = (file: string) => new Map(inputs).get(scenePathKey('content', 'scenes/other/' + file));
		for (const file of ['base.css', 'layout.css', 'link.svg', 'icon.svg', 'double.svg', 'embedded.svg']) {
			expect.soft(owners('styles/' + file), file).toEqual(['sample-card']);
		}
		expect(owners('unused.css')).toBeUndefined();
		expect(owners('Scene.svelte')).toEqual(['other']);
		expect(JSON.stringify(inputs)).not.toContain('layout.css');
	}
	const first = await sample();
	const unchanged = before.decks.filter(({ id }) => id !== 'sample-card');
	events.length = 0;
	await writeFile(shared, broken);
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
	await writeFile(shared, broken);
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
	if (kind === 'CSS') {
		for (const file of ['icon.svg', 'base.css']) {
			const target = join(other, 'styles', file);
			const passed = await sample();
			await rename(target, join(root, file));
			await expect.poll(async () => (await sample())?.state, wait).toBe('failed');
			expect((await live.decks()).decks.filter(({ id }) => id !== 'sample-card')).toEqual(unchanged);
			await rename(join(root, file), target);
			await expect.poll(sample, wait).toEqual(passed);
		}
	}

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

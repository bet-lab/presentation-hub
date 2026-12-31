import { createHash } from 'node:crypto';
import { cp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { FIXTURE_CONTENT, tempDir } from '../helpers/build.ts';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

let content: ContentRepo;
let hub: Hub;
let cache: Awaited<ReturnType<typeof tempDir>>;

const title = (id: string) => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: [] });
const sample = { ...title('same'), scene: 'sample-card', source: '책 1' };
const put = (segments: unknown[], h = 720) => putDeck(content.root, 'sample', JSON.stringify({
	v: 1, id: 'sample', title: '그림', canvas: { w: 1280, h }, theme: 'default', pageFrame: true, segments
}));
const css = () => join(content.root, 'themes/plain/theme.css');
const scene = () => join(content.root, 'scenes/sample-card/Scene.svelte');

test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await contentRepo();
	cache = await tempDir('ph-thumbnails-');
	const draft = await content.addWorktree('draft', 'draft');
	await putDeck(draft, 'demo', deckJson({ id: 'demo', title: '작업 공간', segments: [title('draft')] }));
	await putDeck(content.root, 'broken', '{');
	await cp(join(FIXTURE_CONTENT, 'themes/plain'), join(content.root, 'themes/plain'), { recursive: true });
	// 씨앗 차이를 눈으로 읽을 수 있는 장면을 쓴다.
	await writeFile(scene(), (await readFile(scene(), 'utf8')).replace('props, canvas', 'props, canvas, seed').replace('{title}</h2>', '{title} {seed}</h2>'));
	await put([sample]);
	hub = await startHub({ content: content.root, cacheDir: cache.dir });
});

test.afterAll(async () => {
	await hub?.close();
	await cache?.cleanup();
	await content?.cleanup();
});

const get = (path: string, headers?: Record<string, string>) => fetch(hub.url + path, { headers });
const read = async (path: string) => {
	const response = await get(path);
	const bytes = Buffer.from(await response.arrayBuffer());
	expect(response.status, hub.output() + bytes.subarray(0, 120).toString()).toBe(200);
	expect(response.headers.get('content-type')).toBe('image/png');
	expect(response.headers.get('cache-control')).toBe('private, no-cache');
	const png = PNG.sync.read(bytes);
	return {
		tag: response.headers.get('etag') ?? '', cache: response.headers.get('x-thumbnail-cache'), engine: response.headers.get('x-thumbnail-engine'),
		size: [png.width, png.height], pixels: createHash('sha256').update(png.data).digest('hex')
	};
};
const generation = async () => {
	const html = await (await get('/decks/demo/capture')).text();
	const id = /<base href="\/g\/([a-f0-9]+)\//.exec(html)?.[1];
	if (!id) throw new Error(html.slice(0, 200));
	return id;
};
const change = async (file: string, before: string, after: string) => {
	const old = await generation();
	const text = await readFile(file, 'utf8');
	expect(text).toContain(before);
	await writeFile(file, text.replace(before, after));
	await expect.poll(generation, { timeout: 45_000 }).not.toBe(old);
	return old;
};

test('두 덱의 모든 자리와 작업 공간을 따로 찍고 같은 자리의 동시 요청·재검증은 다시 찍지 않는다', async ({ browserName }) => {
	test.setTimeout(120_000);
	const path = '/decks/demo/thumbnails/0';
	const pending = await Promise.all([read(path), read(path), read(path)]);
	const first = pending[0];
	if (!first) throw new Error('첫 자리 응답이 없다');
	expect(pending.filter((item) => item.cache === 'miss')).toHaveLength(1);
	expect(new Set(pending.map((item) => item.pixels)).size).toBe(1);
	expect(first.engine).toContain(browserName + '/');
	expect(first.tag).toMatch(/^"[a-f0-9]{64}"$/);
	expect((await read(path)).cache).toBe('hit');
	// 다시 켠 허브는 실제 Chrome의 실행 파일이 그대로인지 이 기록과 대조한다.
	if (browserName === 'chromium') {
		const { executable, version } = JSON.parse(await readFile(join(cache.dir, 'capture-browser-chromium.json'), 'utf8'));
		expect((await stat(executable)).isFile()).toBe(true);
		expect(version).toBe(first.engine);
	}
	const fresh = await get(path, { 'if-none-match': first.tag });
	expect(fresh.status).toBe(304);
	expect((await fresh.arrayBuffer()).byteLength).toBe(0);
	expect(fresh.headers.get('etag')).toBe(first.tag);
	for (const [id, count] of [['demo', 9], ['pages', 11]] as const) {
		for (let index = 0; index < count; index++) {
			const item = await read('/decks/' + id + '/thumbnails/' + index);
			expect(item.size).toEqual([1280, 720]);
			if (id === 'demo' && index === 1) expect(item.pixels).not.toBe(first.pixels);
		}
		expect((await get('/decks/' + id + '/thumbnails/' + count)).status).toBe(404);
	}
	for (const live of [path, '/scenes/sample-card/thumbnail']) {
		const workspace = '/w/draft' + live;
		const picture = await read(workspace);
		expect(picture.pixels).not.toBe((await read(live)).pixels);
		const cached = await get(workspace, { 'if-none-match': picture.tag });
		expect(cached.status).toBe(304);
		expect(cached.headers.get('cache-control')).toBe('private, no-cache');
		expect(cached.headers.get('etag')).toBe(picture.tag);
		expect(cached.headers.get('x-thumbnail-cache')).toBe('hit');
		expect((await cached.arrayBuffer()).byteLength).toBe(0);
	}
	expect((await get('/w/no/decks/demo/thumbnails/0')).status).toBe(404);
	expect((await get('/scenes/nothing/thumbnail')).status).toBe(404);
	expect((await get('/decks/broken/thumbnails/0')).status).toBe(422);
	expect((await get('/decks/missing/thumbnails/0')).status).toBe(404);
	for (const suffix of ['-1', '00', '1.0', '0?theme=none', '0?theme=default&theme=plain']) {
		expect((await get('/decks/demo/thumbnails/' + suffix)).status).toBe(400);
	}
});

test('노트·무관한 장면은 재사용하고 코드·씨앗·쪽 번호·출처·캔버스·테마·매체에 따라 다른 픽셀을 돌려준다', async () => {
	test.setTimeout(120_000);
	const path = '/decks/sample/thumbnails/0';
	const first = await read(path);
	const stable = await read('/decks/pages/thumbnails/0');
	await put([{ ...sample, notes: '바뀐 노트' }]);
	expect(await read(path)).toMatchObject({ cache: 'hit', tag: first.tag, pixels: first.pixels });
	const old = await change(scene(), '56px', '88px');
	expect((await get(path + '?generation=' + old)).status).toBe(409);
	expect(await read('/decks/pages/thumbnails/0')).toMatchObject({ cache: 'hit', tag: stable.tag, pixels: stable.pixels });
	let previous = first;
	const different = async (url: string) => {
		const item = await read(url);
		expect(item.cache, url).toBe('miss');
		expect(item.pixels, url).not.toBe(previous.pixels);
		expect(item.tag).not.toBe(previous.tag);
		previous = item;
	};
	await different(path);
	await put([{ ...sample, seed: 41 }]);
	await different(path);
	await put([{ ...sample, seed: 41, source: '책 2' }]);
	await different(path);
	await put([title('front'), { ...sample, seed: 41, source: '책 2' }]);
	await different('/decks/sample/thumbnails/1');
	await put([title('front')], 800);
	await different(path);
	expect(previous.size).toEqual([1280, 800]);
	await different(path + '?theme=plain');
	await change(css(), '--color-slide-bg: #1d1d1f', '--color-slide-bg: #dd5500');
	await different(path + '?theme=plain');
	const file = join(cache.dir, 'thumbnails', previous.tag.slice(1, -1) + '.png');
	const png = await readFile(file);
	png.writeUInt8(png.readUInt8(40) ^ 1, 40);
	await writeFile(file, png);
	expect(await read(path + '?theme=plain')).toMatchObject({ cache: 'miss', pixels: previous.pixels });
	for (const hash of ['9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc', 'fffa7f97b54be645c45ec17f6dc9815413e777d6950e68372ca0dfcf6de50946']) {
		await put([{ ...title('image'), scene: 'full-image', sceneVersion: 3, props: { image: 'media:' + hash, caption: '', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } }]);
		await different(path);
	}
	// 매체 참조처럼 보이는 제목은 매체 칸이 아니다.
	await put([{ ...title('text'), props: { title: 'media:' + '0'.repeat(64) } }]);
	expect((await read(path)).size).toEqual([1280, 720]);
	await put([{ ...title('bad'), scene: 'full-image', sceneVersion: 3, props: { image: 'media:' + '0'.repeat(64), caption: '', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } }]);
	expect((await get(path)).status).toBe(422);
	expect((await readdir(join(cache.dir, 'thumbnails'))).every((name) => name.endsWith('.png'))).toBe(true);
});

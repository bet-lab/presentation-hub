import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, test, type Page } from '@playwright/test';
import { bake, offline, ready } from '../helpers/baked-deck.ts';
import { copyExampleContent, tempDir } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';

const hash = 'bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449';
const image = '9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc';
const title = (id: string) => ({ id, scene: 'title', sceneVersion: 1, seed: 9, props: { title: id }, beats: [] });
const later = {
	...title('second'), scene: 'later-video', props: { clip: 'media:' + hash },
	enter: { kind: 'push', ease: 'linear', dur: 1000 }
};

const movies = new Map<string, { hash: string; size: number; index: number }>();
let hub: Hub;
let log: string;
let content: Awaited<ReturnType<typeof copyExampleContent>>;
let work: Awaited<ReturnType<typeof tempDir>>;
test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	work = await tempDir('ph-preload-media-');
	const dir = join(content.root, 'scenes/later-video');
	await mkdir(dir);
	await writeFile(join(dir, 'scene.ts'), `import { defineScene, media } from '@presentation-hub/scene-kit';
export default defineScene({ id: 'later-video', version: 1, name: '영상', kind: 'slide',
	anchors: ['heading'], props: { clip: media({ label: '영상' }) } });`);
	await writeFile(join(dir, 'Scene.svelte'), `<script lang="ts">
	import { mediaUrl, mediaReady, useHold, type SceneInput } from '@presentation-hub/scene-kit';
	let { props, phase, mode, time }: SceneInput = $props();
	const hold = useHold();
	let video: HTMLVideoElement | null = $state(null);
	$effect(() => {
		const el = video;
		if (!el) return;
		const loaded = new Promise<void>((resolve, reject) => {
			el.addEventListener('loadeddata', () => { el.currentTime = 0.75; }, { once: true });
			el.addEventListener('seeked', () => resolve(), { once: true });
			el.addEventListener('error', () => reject(el.error), { once: true });
		});
		el.src = mediaUrl(String(props.clip));
		hold(mediaReady(loaded, mode).then(() => {}));
		return () => { el.pause(); el.removeAttribute('src'); el.load(); };
	});
</script>
<div data-phase={phase} data-time={time} data-anchor="heading">영상</div>
{#if phase === 'active'}<video muted playsinline preload="auto" bind:this={video}></video>{/if}
<style>
	div { animation: pulse 5s linear infinite; }
	@keyframes pulse { from { opacity: 0.1; } to { opacity: 1; } }
</style>`);
	const demo = JSON.parse(await readFile(join(content.root, 'decks/demo/deck.json'), 'utf8'));
	const board = { ...demo.segments[0], beats: [], part: undefined, range: undefined };
	for (const [id, first] of [['conditional', title('first')], ['shared', board]] as const) {
		const segments = [first, later, title('third'), title('fourth')];
		await putDeck(content.root, id, deckJson({ id, title: id, segments }));
	}
	const morph = { ...later, enter: { ...later.enter, kind: 'morph' } };
	await putDeck(content.root, 'conditional-morph', deckJson({
		id: 'conditional-morph', title: '조건부 영상과 모핑', segments: [title('first'), morph, title('third')]
	}));
	// 명령형 장면은 미리 기억한 주소를 비동기로 source 자식에 건다.
	const raw = join(content.root, 'scenes/raw-video');
	await mkdir(raw);
	await writeFile(join(raw, 'scene.ts'), `import { defineScene, media } from '@presentation-hub/scene-kit';
export default defineScene({ id: 'raw-video', version: 1, name: '영상과 배경', kind: 'slide',
	props: { clip: media({ label: '영상' }), picture: media({ label: '배경' }) } });`);
	await writeFile(join(raw, 'mount.ts'), `import { mediaUrl } from '@presentation-hub/scene-kit';
export function mount(root, input) {
	const clip = document.createElement('video');
	clip.muted = true;
	clip.playsInline = true;
	clip.preload = 'auto';
	const url = mediaUrl(input.props.clip);
	root.style.backgroundImage = 'url(' + mediaUrl(input.props.picture) + ')';
	root.append(clip);
	const ready = new Promise((resolve, reject) => {
		clip.onloadeddata = () => resolve();
		clip.onerror = reject;
		Promise.resolve().then(() => {
			const source = document.createElement('source');
			source.src = url;
			clip.append(source);
		});
	});
	return { ready, update() {}, destroy() { clip.remove(); } };
}`);
	const rawVideo = { ...title('first'), scene: 'raw-video', props: { clip: 'media:' + hash, picture: 'media:' + image } };
	await putDeck(content.root, 'source', deckJson({ id: 'source', title: '영상과 배경', segments: [rawVideo, later, title('third')] }));
	// 색인을 앞과 뒤에 둔다. 끝부분으로 탐색하려면 잘린 첫 프레임용 주소로는 부족하다.
	for (const id of ['long', 'tail']) {
		const movie = join(work.dir, id + '.mp4');
		await promisify(execFile)('ffmpeg', ['-loglevel', 'error', '-stream_loop', '31', '-i',
			join(content.root, 'media/objects', hash.slice(0, 2), hash), '-c', 'copy', ...(id === 'long' ? ['-movflags', '+faststart'] : []), movie]);
		const bytes = await readFile(movie);
		const large = { hash: createHash('sha256').update(bytes).digest('hex'), size: bytes.length, index: bytes.indexOf('moov') - 4 };
		movies.set(id, large);
		const prefix = large.hash.slice(0, 2);
		for (const folder of ['objects', 'meta']) await mkdir(join(content.root, 'media', folder, prefix), { recursive: true });
		await writeFile(join(content.root, 'media/objects', prefix, large.hash), bytes);
		await writeFile(join(content.root, 'media/meta', prefix, large.hash + '.json'), JSON.stringify({
			sha256: large.hash, type: 'video/mp4', size: large.size, source: '예제 영상 반복'
		}));
		const long = { ...later, props: { clip: 'media:' + large.hash } };
		await putDeck(content.root, id, deckJson({ id, title: '긴 영상', segments: [title('first'), long] }));
	}
	log = join(work.dir, 'media.jsonl');
	await writeFile(log, '');
	hub = await startHub({
		content: content.root, nodeArgs: ['--import', fileURLToPath(new URL('../helpers/media-transfers.ts', import.meta.url))],
		env: { PH_TEST_TRANSFERS: log }
	});
});

test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
	await work?.cleanup();
});

const seek = (page: Page, at: number) => page.evaluate(async (to) => {
	await window.__deck.seek(to);
	await window.__deck.ready();
}, at);

declare global {
	interface Window { videoUrls: { created: string[]; revoked: string[] } }
}

for (const id of ['conditional', 'shared']) {
	test(`구운 HTML ${id}의 마지막 구간이 떠나면 영상 주소를 놓고 돌아오면 다시 만든다`, async ({ page }) => {
		test.setTimeout(90_000);
		const baked = await bake(work.dir, id, 'inline', content.root);
		await page.addInitScript(() => {
			const urls = window.videoUrls = { created: [] as string[], revoked: [] as string[] };
			const make = URL.createObjectURL.bind(URL);
			const release = URL.revokeObjectURL.bind(URL);
			URL.createObjectURL = (blob) => {
				const url = make(blob);
				if (blob instanceof Blob && blob.type.startsWith('video/')) urls.created.push(url);
				return url;
			};
			URL.revokeObjectURL = (url) => {
				if (urls.created.includes(url)) urls.revoked.push(url);
				release(url);
			};
		});
		const check = await offline(page, baked);
		const urls = () => page.evaluate(() => window.videoUrls);
		const readable = (url: string) => page.evaluate(async (src) => {
			try { return (await (await fetch(src)).blob()).size; } catch { return 0; }
		}, url);
		const [first] = (await urls()).created;
		expect(await urls()).toEqual({ created: [first], revoked: [] });
		expect(await readable(first)).toBeGreaterThan(0);
		if (id === 'shared') {
			await seek(page, 1);
			expect(await page.locator('video').evaluateAll((clips) => clips.map((el) => (el as HTMLVideoElement).currentSrc))).toEqual([first, first]);
			await seek(page, 0);
			// 조건부 장면의 실제 요소는 사라졌고, 첫 장면은 같은 영상을 계속 쓰고 있다.
			expect(await page.locator('video').evaluate((el) => (el as HTMLVideoElement).currentSrc)).toBe(first);
			await seek(page, 2);
			expect(await urls()).toEqual({ created: [first], revoked: [] });
			expect(await readable(first)).toBeGreaterThan(0);
		}
		await seek(page, 3);
		expect(await urls()).toEqual({ created: [first], revoked: [first] });
		expect(await readable(first)).toBe(0);
		await seek(page, 1);
		const next = await page.locator('.ph-stage:not([inert]) video').evaluate((el) => (el as HTMLVideoElement).currentSrc);
		expect(next).not.toBe(first);
		expect(await urls()).toEqual({ created: [first, next], revoked: [first] });
		expect(await readable(next)).toBeGreaterThan(0);
		await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
		expect(await urls()).toEqual({ created: [first, next], revoked: [first, next] });
		expect(await readable(next)).toBe(0);
		check();
	});
}

type Transfer = { path: string; method: string; status: number; contentRange?: string; bytes: number; complete: boolean };

const transfers = async (): Promise<Transfer[]> =>
	(await readFile(log, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line));

test('조건부 영상이 보이는 자리로 열어도 같은 구간이 다시 만든 요소는 본문을 재사용한다', async ({ page }, info) => {
	const before = (await transfers()).length;
	const bytes = (await stat(join(content.root, 'media/objects', hash.slice(0, 2), hash))).size;
	await page.goto(hub.url + '/decks/conditional/present#s=0123456789abcdef0123456789abcdef&at=1');
	await ready(page);
	const clip = page.locator('video');
	await expect(clip).toHaveJSProperty('currentTime', 0.75);
	await seek(page, 0);
	await expect(clip).toHaveCount(0);
	await seek(page, 1);
	await expect(clip).toHaveJSProperty('currentTime', 0.75);
	await expect(clip).toHaveJSProperty('paused', true);
	const writes = (await transfers()).slice(before).filter((item) => item.path === '/media/' + hash && item.method === 'GET');
	await info.attach('transfers', { body: JSON.stringify(writes), contentType: 'application/json' });
	expect(writes).toEqual([expect.objectContaining({ complete: true, status: 206, bytes, contentRange: `bytes 0-${bytes - 1}/${bytes}` })]);
});

for (const id of ['conditional', 'shared', 'source']) {
	test(`허브 ${id}의 조건부 영상은 실제로 드러낸 뒤에도 같은 본문을 두 번 보내지 않는다`, async ({ page }, info) => {
		const before = (await transfers()).length;
		const bytes = (await stat(join(content.root, 'media/objects', hash.slice(0, 2), hash))).size;
		await page.goto(hub.url + '/decks/' + id + '/present');
		await ready(page);
		await expect(page.locator('[data-phase]')).toHaveAttribute('data-phase', 'idle');
		const sent = async () => (await transfers()).slice(before).filter((item) => item.method === 'GET');
		const videos = async () => (await sent()).filter((item) => item.path === '/media/' + hash);
		expect(await videos()).toEqual([expect.objectContaining({ complete: true, status: 206, bytes, contentRange: `bytes 0-${bytes - 1}/${bytes}` })]);
		await page.keyboard.press('ArrowRight');
		await ready(page);
		await expect(page.locator('[data-phase]')).toHaveAttribute('data-phase', 'active');
		const state = () => page.locator('video').evaluateAll((elements) => elements.map((el) => {
			if (!(el instanceof HTMLVideoElement)) throw new Error('영상이 없다');
			return { time: el.currentTime, muted: el.muted, paused: el.paused, ready: el.readyState >= 2 && !el.seeking };
		}));
		const active = { time: 0.75, muted: true, paused: true, ready: true };
		if (id === 'conditional') expect(await state()).toEqual([active]);
		else expect(await state()).toEqual([{ ...active, time: 0 }, active]);
		await seek(page, 0);
		await seek(page, 1);
		await info.attach('transfers', { body: JSON.stringify(await sent()), contentType: 'application/json' });
		expect((await videos()).reduce((sum, part) => sum + part.bytes, 0)).toBe(bytes);
		if (id === 'source') expect((await sent()).filter((item) => item.path === '/media/' + image)).toHaveLength(1);
	});
}

test('사용하지 않는 영상의 응답을 기다리는 동안에도 숨긴 장면은 멈추고 진입하면 흐른다', async ({ page }) => {
	const gate = Promise.withResolvers<void>();
	const seen = Promise.withResolvers<void>();
	await page.route('**/media/' + hash, async (route) => {
		if (route.request().method() === 'GET') {
			seen.resolve();
			await gate.promise;
		}
		await route.continue();
	});
	const clock = () => page.locator('[data-phase]').evaluate((el) => {
		const motion = el.getAnimations()[0];
		return { phase: el.getAttribute('data-phase'), play: motion.playState, time: Number(motion.currentTime) };
	});
	try {
		await page.goto(hub.url + '/decks/conditional/present', { waitUntil: 'domcontentloaded' });
		await seen.promise;
		await expect.poll(clock).toEqual({ phase: 'idle', play: 'paused', time: 0 });
		await page.keyboard.press('ArrowRight');
		await expect.poll(clock).toMatchObject({ phase: 'entering', play: 'running' });
		await expect.poll(async () => (await clock()).time).toBeGreaterThan(0);
	} finally {
		gate.resolve();
	}
	await ready(page);
	expect(await clock()).toMatchObject({ phase: 'active', play: 'running' });
});

test('느린 조건부 영상의 모핑을 취소하면 원본에 서고 다시 시작할 때 전체 전환 시간을 쓴다', async ({ page }) => {
	const gate = Promise.withResolvers<void>();
	const seen = Promise.withResolvers<void>();
	await page.addInitScript(() => { performance.now = () => 1000; });
	await page.route('**/media/' + hash, async (route) => {
		if (route.request().method() === 'GET') {
			seen.resolve();
			await gate.promise;
		}
		await route.continue();
	});
	const videoScene = page.locator('[data-phase][data-anchor="heading"]');
	const videoStage = page.locator('.ph-stage').filter({ has: videoScene });
	const layer = page.locator('.ph-morph');
	const original = page.locator('.ph-stage:not([inert]) h1[data-anchor="heading"]');
	const clock = () => videoScene.evaluate((el) => {
		const motion = el.getAnimations()[0];
		return { phase: el.getAttribute('data-phase'), play: motion.playState, time: Number(motion.currentTime) };
	});
	const advance = (ms: number) => page.evaluate(async (delta) => {
		const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
		await frame();
		await frame();
		const now = performance.now() + delta;
		performance.now = () => now;
		await frame();
		await frame();
	}, ms);
	try {
		await page.goto(hub.url + '/decks/conditional-morph/present', { waitUntil: 'domcontentloaded' });
		await seen.promise;
		await expect.poll(clock).toEqual({ phase: 'idle', play: 'paused', time: 0 });
		await page.keyboard.press('ArrowRight');
		await expect.poll(clock).toEqual({ phase: 'entering', play: 'paused', time: 0 });
		await advance(2000);
		await expect(layer).toHaveCount(0);
		await expect(videoStage).toHaveCSS('opacity', '0');
		await page.keyboard.press('ArrowLeft');
		await expect(original).toHaveText('first');
		await expect(original).toHaveCSS('opacity', '1');
	} finally {
		gate.resolve();
	}
	await ready(page);
	await expect(layer).toHaveCount(0);
	await page.keyboard.press('ArrowRight');
	await expect(layer).toHaveCount(1);
	await advance(500);
	await expect(videoStage).toHaveCSS('opacity', '0.5');
	await expect.poll(clock).toEqual({ phase: 'entering', play: 'paused', time: 0 });
	await advance(500);
	await ready(page);
	await expect(layer).toHaveCount(0);
	await expect(videoStage).toHaveCSS('opacity', '1');
	await expect.poll(clock).toMatchObject({ phase: 'active', play: 'running' });
});

for (const id of ['long', 'tail']) {
	test(`긴 조건부 영상 ${id}의 첫 프레임을 범위로 읽고, 실제 장면은 원래 주소로 끝부분까지 탐색한다`, async ({ page }, info) => {
		const large = movies.get(id);
		if (!large) throw new Error('시험용 영상이 없다');
		const path = '/media/' + large.hash;
		const before = (await transfers()).length;
		const ranges = async () => (await transfers()).slice(before).filter((row) => row.method === 'GET' && row.path === path);
		await page.goto(hub.url + '/decks/' + id + '/capture');
		await ready(page);
		const prefix = await ranges();
		const sent = (start: number, end: number) => expect.objectContaining({
			status: 206, complete: true, bytes: end - start + 1, contentRange: `bytes ${start}-${end}/${large.size}`
		});
		const expected = [sent(0, 524287)];
		if (id === 'tail') expected.push(sent(large.index, large.size - 1));
		expect(prefix).toEqual(expected);
		await seek(page, 1);
		const result = await page.locator('video').evaluate(async (el) => {
			if (!(el instanceof HTMLVideoElement)) throw new Error('영상이 없다');
			const end = el.duration - 1;
			await new Promise<void>((resolve, reject) => {
				el.addEventListener('seeked', () => resolve(), { once: true });
				el.addEventListener('error', () => reject(el.error), { once: true });
				el.currentTime = end;
			});
			return { path: new URL(el.currentSrc).pathname, duration: el.duration, time: el.currentTime, paused: el.paused, muted: el.muted };
		});
		expect(result).toMatchObject({ path, paused: true, muted: true });
		expect(result.duration).toBeGreaterThan(60);
		expect(result.time).toBeCloseTo(result.duration - 1, 2);
		await page.goto('about:blank');
		await info.attach('ranges', { body: JSON.stringify(await ranges()), contentType: 'application/json' });
	});
}

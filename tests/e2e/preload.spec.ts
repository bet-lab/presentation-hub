import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { bake, offline, ready } from '../helpers/baked-deck.ts';
import { copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { compareTransitionStops } from '../helpers/transition-stops.ts';

// 예제 그림과 영상을 목록에 두되 장면의 첫 화면에는 어느 쪽도 올리지 않는다.
// text에도 먼 구간의 그림 주소를 넣어, 선언을 무시하고 props 전체를 읽으면 잡는다.
const image = '9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc';
const video = 'bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449';
const far = 'fffa7f97b54be645c45ec17f6dc9815413e777d6950e68372ca0dfcf6de50946';
const title = (id: string) => ({ id, scene: 'title', sceneVersion: 1, seed: 9, props: { title: id }, beats: [] });
const deck = (id: string, height: number, hash = image) => JSON.stringify({
	v: 1, id, title: id, theme: 'default', canvas: { w: 1280, h: height }, pageFrame: true,
	segments: [
		title('first'),
		{
			...title('second'), scene: 'later', source: '둘째 출처',
			props: { files: [[hash, hash, video].map((item) => 'media:' + item)], label: 'media:' + far },
			enter: { kind: 'push', ease: 'linear', dur: 1000 }
		},
		{ ...title('third'), enter: { kind: 'zoom', ease: 'linear', dur: 1000 } },
		{ ...title('last'), scene: 'full-image', sceneVersion: 3, props: { image: 'media:' + far, caption: '', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } }
	]
});

let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;
test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	const dir = join(content.root, 'scenes/later');
	await mkdir(dir);
	await writeFile(join(dir, 'scene.ts'), `import { defineScene, media, list, text } from '@presentation-hub/scene-kit';
export default defineScene({ id: 'later', version: 1, name: '다음', kind: 'slide',
	props: { files: list(list(media({ label: '그림과 영상' }))), label: text({ label: '설명' }) } });`);
	await writeFile(join(dir, 'Scene.svelte'), `<script lang="ts">
	import { mediaUrl, type SceneInput } from '@presentation-hub/scene-kit';
	let { props, phase }: SceneInput = $props();
</script>
<button type="button" data-phase={phase}>둘째</button>
{#if phase === 'active' && Array.isArray(props.files)}
	<img alt="" src={mediaUrl(props.files[0][0])} />
{/if}`);
	await putDeck(content.root, 'wide', deck('wide', 720));
	await putDeck(content.root, 'tall', deck('tall', 800));
	await putDeck(content.root, 'broken', deck('broken', 720, '0'.repeat(64)));
	// 너비 1,280px 그림을 단의 너비 528px로 줄여 첫 화면에 바로 올린다.
	await putDeck(content.root, 'opening', deckJson({
		id: 'opening', title: '첫 화면의 그림',
		segments: [{ ...title('picture'), scene: 'two-column', props: { title: '그림', points: ['설명'], image: 'media:' + far, caption: '' } }]
	}));
	hub = await startHub({ content: content.root });
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

declare global {
	interface Window {
		__elapsed: number;
		__decoded: HTMLImageElement[];
		__clips: HTMLVideoElement[];
	}
}

// 플레이어의 시계만 멈춘다. 실제 브라우저의 해독·글꼴·프레임은 기다린다.
async function instrument(page: Page) {
	await page.addInitScript(() => {
		window.__elapsed = 1000;
		performance.now = () => window.__elapsed;
		window.__decoded = [];
		window.__clips = [];
		const decode = HTMLImageElement.prototype.decode;
		HTMLImageElement.prototype.decode = async function () {
			await decode.call(this);
			window.__decoded.push(this);
		};
		const set = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
		if (!set?.set) throw new Error('영상 주소를 관찰할 수 없다');
		Object.defineProperty(HTMLMediaElement.prototype, 'src', {
			...set, set(value: string) {
				if (this instanceof HTMLVideoElement) window.__clips.push(this);
				set.set?.call(this, value);
			}
		});
	});
}

const frames = (page: Page) => page.evaluate(() =>
	new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const advance = async (page: Page, ms: number) => {
	await frames(page);
	await page.evaluate((delta) => { window.__elapsed += delta; }, ms);
	await frames(page);
};

const active = '.ph-stage:not([inert])';
async function cross(page: Page, height: number) {
	const button = page.locator('.ph-stage button');
	await expect(button).toHaveAttribute('data-phase', 'idle');
	const node = await button.elementHandle();
	if (!node) throw new Error('뒤 구간이 없다');
	expect(await node.evaluate((el) => { el.focus(); return document.activeElement === el; })).toBe(false);
	expect(await page.evaluate(() => ({
		decoded: window.__decoded.map((el) => el.naturalWidth > 0),
		clips: window.__clips.map((el) => el.readyState >= 2 && el.muted && el.paused)
	}))).toEqual({ decoded: [true], clips: [true] });
	const start = PNG.sync.read(await page.screenshot()).data;
	await page.keyboard.press('ArrowRight');
	await advance(page, 500);
	await expect(button).toHaveAttribute('data-phase', 'entering');
	expect(await node.evaluate((el) => { el.focus(); return document.activeElement === el; })).toBe(true);
	// 단추에 초점이 있으면 키는 단추의 것이다. 이제 발표 문서가 다시 받는다.
	await node.evaluate((el) => el.blur());
	const rect = async (selector: string) => page.locator(selector).evaluate((el) => {
		const { x, y, width, height } = el.getBoundingClientRect();
		return [x, y, width, height];
	});
	expect(await rect(active)).toEqual([640, 0, 1280, height]);
	expect(await rect('.ph-stage[inert][style*="z-index: 1"]')).toEqual([-640, 0, 1280, height]);
	expect(await rect(active + ' .ph-page-frame')).toEqual([640, 0, 1280, height]);
	await expect(page.locator(active + ' .ph-page-source')).toHaveText('둘째 출처');
	await page.setViewportSize({ width: 960, height: height / 2 });
	await frames(page);
	expect(await rect(active)).toEqual([480, 0, 640, height / 2]);
	const shot = PNG.sync.read(await page.screenshot({ scale: 'css' }));
	for (const x of [0, 150, 810, 959]) {
		const offset = (height / 4 * shot.width + x) * 4;
		expect([...shot.data.subarray(offset, offset + 4)]).toEqual([17, 17, 17, 255]);
	}
	await page.setViewportSize({ width: 1280, height });
	await page.keyboard.press('ArrowLeft');
	await ready(page);
	expect(PNG.sync.read(await page.screenshot()).data.equals(start)).toBe(true);
	await page.keyboard.press('ArrowRight');
	await advance(page, 1000);
	await ready(page);
	expect(await node.evaluate((el) => el.isConnected && el.dataset.phase === 'active')).toBe(true);
	await expect(page.locator(active + ' img')).toHaveJSProperty('complete', true);
	await page.keyboard.press('ArrowRight');
	await advance(page, 500);
	const box = await rect(active);
	for (const [i, value] of [32, height / 40, 1216, height * 0.95].entries()) expect(box[i]).toBeCloseTo(value, 3);
	await expect(page.locator(active)).toHaveCSS('opacity', '0.5');
	await expect(page.locator(active + ' .ph-page-number')).toHaveText('3');
	await page.keyboard.press('ArrowRight');
	await ready(page);
	await expect(page.locator(active + ' .ph-page-number')).toHaveText('4');
	await expect(page.locator('.ph-stage')).toHaveCount(2);
	expect(await node.evaluate((el) => el.isConnected)).toBe(false);
	expect(await page.evaluate(() => [window.__decoded[0], window.__clips[0]].every((el) => !el?.hasAttribute('src')))).toBe(true);
	expect(await rect(active)).toEqual([0, 0, 1280, height]);
}

for (const [id, height, ratio] of [['wide', 720, 1], ['tall', 800, 2]] as const) {
	test.describe(id, () => {
		test.use({ viewport: { width: 1280, height }, deviceScaleFactor: ratio });
		test('다음 구간의 매체를 미리 해독한 뒤 밀기와 확대를 그린다', async ({ page }) => {
			await instrument(page);
			const requests: string[] = [];
			page.on('request', (request) => { if (request.url().includes('/media/')) requests.push(request.method() + ' ' + request.url()); });
			await page.goto(`${hub.url}/decks/${id}/present`);
			await ready(page);
			expect(requests.filter((item) => item.startsWith('GET ') && item.endsWith(image))).toHaveLength(1);
			expect(requests.some((item) => item.endsWith(far))).toBe(false);
			await cross(page, height);
		});
	});
}

test('조건부 매체를 못 읽은 구간의 실패도 캡처에 남는다', async ({ page }) => {
	await page.goto(hub.url + '/decks/broken/capture');
	expect(await page.evaluate(() => window.__deck.ready().then(() => '', (error: Error) => [error.name, error.message])))
		.toEqual(['ready-failed', '뒤 구간 second(장면 later): 매체를 읽지 못했다']);
});

test('그림이 도착하기 전에도 다음과 이전이 작동하고, 같은 구간의 해독은 한 번이다', async ({ page }) => {
	await instrument(page);
	const gate = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	let count = 0;
	await page.route('**/media/' + image, async (route) => {
		if (route.request().method() === 'GET') {
			count++;
			started.resolve();
			await gate.promise;
		}
		await route.continue();
	});
	try {
		await page.goto(hub.url + '/decks/wide/present', { waitUntil: 'domcontentloaded' });
		await started.promise;
		await page.keyboard.press('ArrowRight');
		await expect(page.locator(active + ' button')).toHaveAttribute('data-phase', 'entering');
		await page.keyboard.press('ArrowLeft');
		await expect(page.locator(active + ' h1')).toHaveText('first');
		expect(await page.evaluate(() => window.__decoded.length)).toBe(0);
	} finally {
		gate.resolve();
	}
	await ready(page);
	expect(count).toBe(1);
	expect(await page.evaluate(() => window.__decoded.length)).toBe(1);
});

for (const mode of ['inline', 'folder'] as const) {
	test(`구운 ${mode}도 네트워크 없이 매체 준비·밀기·취소·확대·연타가 동작한다`, async ({ page }) => {
		test.setTimeout(90_000);
		const work = await tempDir('ph-preload-');
		try {
			const exported = await bake(work.dir, 'wide', mode, content.root);
			const source = await readFile(new URL(exported.url), 'utf8');
			expect(source).toContain('translateX(');
			await instrument(page);
			await page.setViewportSize({ width: 1280, height: 720 });
			const check = await offline(page, exported);
			await cross(page, 720);
			check();
		} finally {
			await work.cleanup();
		}
	});
}

test('나눈 장면의 뒤 구간은 원본을 다시 올리지 않고 같은 영상으로 첫 시각을 준비한다', async ({ page }) => {
	await instrument(page);
	await page.goto(hub.url + '/decks/demo/present#s=0123456789abcdef0123456789abcdef&at=5');
	await ready(page);
	// 여섯째 자리에서 보드 앞부분은 구간 셋 밖이다. 뒷부분의 시각 2.7초(900ms 세 번)를 2초 영상에 맞춘다.
	await expect(page.locator('.ph-stage')).toHaveCount(3);
	await expect(page.locator('video')).toHaveCount(1);
	const clip = await page.locator('.ph-stage[inert] video').elementHandle();
	if (!clip) throw new Error('나눈 장면의 뒤 구간에 영상이 없다');
	const state = await clip.evaluate((el) => {
		if (!(el instanceof HTMLVideoElement)) throw new Error('영상 요소가 아니다');
		return {
			time: el.currentTime, paused: el.paused, seeking: el.seeking, decoded: el.readyState >= 2,
			only: window.__clips.length === 1 && window.__clips[0] === el
		};
	});
	expect(state).toMatchObject({ paused: true, seeking: false, decoded: true, only: true });
	expect(state.time).toBeCloseTo(0.7, 2);
	await page.keyboard.press('ArrowRight');
	await advance(page, 500);
	await ready(page);
	expect(await clip.evaluate((el) => el.isConnected && el.closest('[inert]') === null && window.__clips.length === 1)).toBe(true);
});

for (const [id, height] of [['wide', 720], ['tall', 800]] as const) {
	test(id + ' 밀기·확대 덱의 모든 정지 자리에서 두 완성본의 RGBA가 허브와 같다', async ({ browserName }, info) => {
		await compareTransitionStops(info, browserName, hub.url, content.root, id, height, ['first', 'second', 'third', 'last']);
	});
}

// 구운 파일은 통신 없이 바로 떠서 문서의 첫 프레임보다 먼저 그림을 풀 수 있다. Chrome은 그때 푼 그림을 쓰지 않고 화면에 그릴 때 줄인
// 크기로 다시 풀어, 허브의 캡처와 화소가 달라진다.
test('첫 화면에서 크게 줄여 보이는 그림도 두 완성본의 RGBA가 허브와 같다', async ({ browserName }, info) => {
	await compareTransitionStops(info, browserName, hub.url, content.root, 'opening', 720, ['picture']);
});

// 보이는 문서인데도 프레임을 받지 못할 때가 있다(다른 페이지에 넣은 틀이 창 밖에 있을 때). 캡처 문서는 첫 프레임을 기다리지만 한도를
// 넘기면 장면을 올려, 틀이 화면에 들어왔을 때 비어 있지 않다. Chrome은 그런 틀에도 프레임을 하나씩 줄 때가 있어 프레임을 막아 본다.
test('프레임이 오지 않는 문서에서도 구운 파일의 첫 장면을 올린다', async ({ page }) => {
	const work = await tempDir('ph-frameless-bake-');
	try {
		const { url } = await bake(work.dir, 'opening', 'inline', content.root);
		await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
		await page.goto(url + '#capture');
		await expect(page.locator('.ph-stage img')).toHaveCount(1, { timeout: 12_000 });
		expect(await page.evaluate(() => document.visibilityState)).toBe('visible');
	} finally {
		await work.cleanup();
	}
});

import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { repaintInPage } from '../../src/platform/capture-browser.server.ts';
import { FIXTURE_CONTENT } from '../helpers/build.ts';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

let content: ContentRepo;
let hub: Hub;

const title = (id: string) => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: [] });
const wait = (id: string) => ({ ...title(id), scene: 'wait', props: {} });
const broken = { ...title('bad-image'), scene: 'full-image', sceneVersion: 3, props: { caption: '', image: `media:${'0'.repeat(64)}`, fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } };

test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await contentRepo();
	const draft = await content.addWorktree('draft', 'draft');
	await putDeck(draft, 'demo', deckJson({ id: 'demo', title: '작업 공간', segments: [title('draft')] }));
	await cp(join(FIXTURE_CONTENT, 'themes/plain'), join(draft, 'themes/plain'), { recursive: true });
	await cp(join(FIXTURE_CONTENT, 'scenes/css-motion'), join(content.root, 'scenes/css-motion'), { recursive: true });
	await putDeck(content.root, 'spin', deckJson({
		id: 'spin', title: '움직임', canvas: { w: 1280, h: 800 },
		segments: [{ ...title('dial'), scene: 'css-motion', beats: [{ at: 0.5, dur: 1000, auto: 0 }, { at: 1, dur: 0 }] }]
	}));
	const scene = join(content.root, 'scenes/wait');
	await mkdir(scene);
	await writeFile(join(scene, 'scene.ts'), `import { defineScene } from '@presentation-hub/scene-kit';
export default defineScene({ id: 'wait', version: 1, name: '기다림', kind: 'slide', props: {} });`);
	await writeFile(join(scene, 'Scene.svelte'), `<script lang="ts">
	import { useHold } from '@presentation-hub/scene-kit';
	const hold = useHold();
	$effect(() => { hold(new Promise<void>(() => {})); });
</script>
<div>기다림</div>`);
	await putDeck(content.root, 'waiting', deckJson({
		id: 'waiting', title: '기다림', segments: [title('one'), title('two'), wait('left'), title('center'), wait('right')]
	}));
	await putDeck(content.root, 'missing', deckJson({
		id: 'missing', title: '빠진 그림', segments: [title('one'), title('two'), broken, title('four')]
	}));
	hub = await startHub({ content: content.root });
});

test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

const ready = (page: Page) => page.evaluate(() => window.__deck.ready());
// 서로 다른 문서나 이동 경로를 거쳐도 합성기가 화면 전체를 다시 그린 뒤 같은 조건에서 비교한다.
const repainted = async (page: Page) => {
	await page.evaluate(repaintInPage);
	return PNG.sync.read(await page.screenshot());
};
const seek = (page: Page, at: number) => page.evaluate(async (index) => {
	await window.__deck.seek(index);
	await window.__deck.ready();
}, at);

test('작업 공간의 덱과 테마만 읽고 라이브와 섞이지 않는다', async ({ page }) => {
	test.setTimeout(90_000);
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto(`${hub.url}/w/draft/decks/demo/capture?theme=plain`);
	await ready(page);
	expect(await page.evaluate(() => window.__deck.stops())).toBe(1);
	await expect(page.locator('.ph-theme')).toHaveAttribute('data-theme', 'plain');
	await expect(page.locator('.ph-theme')).toContainText('draft');
	expect((await page.request.get(`${hub.url}/decks/demo/capture?theme=plain`)).status()).toBe(400);
	expect((await page.request.get(`${hub.url}/w/absent/decks/demo/capture`)).status()).toBe(404);
	await page.goto(`${hub.url}/decks/demo/capture`);
	await ready(page);
	expect(await page.evaluate(() => window.__deck.stops())).toBe(9);
	await expect(page.locator('.ph-stage:not([inert]) .ph-theme')).toHaveAttribute('data-theme', 'default');
});

test('같은 덱의 첫 자리에서 발표와 캡처가 같은 화면을 그린다', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 720 });
	const pixels = async (mode: 'present' | 'capture') => {
		await page.goto(`${hub.url}/decks/demo/${mode}`);
		await ready(page);
		return (await repainted(page)).data;
	};
	const presentation = await pixels('present');
	expect((await pixels('capture')).equals(presentation)).toBe(true);
});

test('해시·키·자동 넘김을 무시하고 두 번째 자리에서 CSS 움직임을 기준 시각에 멈춘다', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	const url = `${hub.url}/decks/spin/capture#s=0123456789abcdef0123456789abcdef&at=2`;
	await page.goto(url);
	await ready(page);
	const motion = () => page.locator('[data-motion="spin"]').evaluate((el) => {
		const animation = el.getAnimations()[0];
		return { time: animation?.currentTime, state: animation?.playState };
	});
	expect(await motion()).toEqual({ time: 0, state: 'paused' });
	await expect(page.locator('.ph-stage')).toHaveCSS('print-color-adjust', 'exact');
	await expect(page.locator('.ph-fullscreen, iframe, [data-slot="sidebar"]')).toHaveCount(0);
	expect(await page.evaluate(() => window.__deck.stops())).toBe(3);
	await seek(page, 1);
	await page.keyboard.press('End');
	await page.keyboard.press('ArrowRight');
	await page.evaluate(() => new Promise<void>((resolve) =>
		requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	expect(await motion()).toEqual({ time: 1000, state: 'paused' });
	const first = await repainted(page);
	expect([first.width, first.height]).toEqual([1280, 800]);
	for (const invalid of [-1, 1.5, 3]) {
		expect(await page.evaluate((at) => window.__deck.seek(at).then(() => '', (e: Error) => e.name), invalid)).toBe('seek-out-of-range');
	}
	await seek(page, 2);
	await seek(page, 1);
	expect((await repainted(page)).data.equals(first.data)).toBe(true);
	expect(page.url()).toBe(url);
});

test('같은 실패를 지금·앞·뒤 구간의 id와 함께 알린다', async ({ page }) => {
	for (const [at, role] of [[1, '뒤'], [2, '지금'], [3, '앞']] as const) {
		await page.goto(`${hub.url}/decks/missing/capture`);
		await ready(page);
		const error = await page.evaluate((index) => window.__deck.seek(index).then(() => window.__deck.ready()).then(
			() => null, (e: Error) => ({ name: e.name, message: e.message })
		), at);
		expect(error).toEqual({ name: 'ready-failed', message: `${role} 구간 bad-image(장면 full-image): 매체를 읽지 못했다` });
	}
});

test('한도에서 아직 기다리던 앞뒤 구간만 알린다', async ({ page }) => {
	test.setTimeout(45_000);
	await page.goto(`${hub.url}/decks/waiting/capture`);
	await ready(page);
	const error = await page.evaluate(() => window.__deck.seek(3).then(() => window.__deck.ready()).then(
		() => null, (e: Error) => ({ name: e.name, message: e.message })
	));
	expect(error?.name).toBe('ready-timeout');
	expect(error?.message).toContain('앞 구간 left(장면 wait)');
	expect(error?.message).toContain('뒤 구간 right(장면 wait)');
	expect(error?.message).not.toContain('center');
});

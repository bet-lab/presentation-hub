import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { ready } from '../helpers/baked-deck.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 흰 바탕 둘 사이에 창 바탕이 비치면 한 열이라도 잡는다. 들어오는 쪽 단추는 밀기 중 아직 창 밖에 있다.
let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;
test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	const dir = join(content.root, 'scenes/edge');
	await mkdir(dir);
	await writeFile(join(dir, 'scene.ts'), `import { defineScene } from '@presentation-hub/scene-kit';
export default defineScene({ id: 'edge', version: 1, name: '가장자리', kind: 'slide', props: {} });`);
	await writeFile(join(dir, 'Scene.svelte'), `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	let { phase }: SceneInput = $props();
	let pressed = $state(false);
</script>
<button type="button" data-phase={phase} aria-pressed={pressed} onclick={() => pressed = !pressed}>표시</button>
<style>button { position: absolute; right: 20px; top: 20px; }</style>`);
	const first = { id: 'first', scene: 'edge', sceneVersion: 1, seed: 9, props: {}, beats: [] };
	const second = { ...first, id: 'second', enter: { kind: 'push', dur: 1000, ease: 'linear' } };
	for (const h of [720, 800]) {
		const id = 'push-' + h;
		await putDeck(content.root, id, deckJson({ id, title: '밀기', canvas: { w: 1280, h }, segments: [first, second] }));
	}
	hub = await startHub({ content: content.root });
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

/** 플레이어 시계만 고정하고 실제 브라우저의 그리기와 초점 처리를 기다린다. */
async function advance(page: Page, ms: number) {
	await page.evaluate(async (delta) => {
		const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
		await frame();
		await frame();
		const now = performance.now() + delta;
		performance.now = () => now;
		await frame();
		await frame();
	}, ms);
}

/** 같은 흰 바탕 두 장을 1초 동안 선형으로 민다. */
async function start(page: Page, height: number) {
	await page.addInitScript(() => { performance.now = () => 1000; });
	await page.goto(hub.url + '/decks/push-' + height + '/present');
	await ready(page);
	await page.keyboard.press('ArrowRight');
}

/** 두 무대와 문서가 함께 밀려도, 한쪽만 밀려도 잡는다. */
const positions = (page: Page) => page.evaluate(() => ({
	scroll: [scrollX, scrollY, document.documentElement.scrollWidth, document.documentElement.scrollHeight],
	stages: [...document.querySelectorAll('.ph-stage')].map((stage) => {
		const { x, y } = stage.getBoundingClientRect();
		return [x, y, stage.scrollLeft, stage.scrollTop];
	})
}));

/** 단추 아래의 가로 한 줄을 기기 픽셀 그대로 읽는다. */
async function row(page: Page) {
	const size = page.viewportSize();
	if (!size) throw new Error('창 크기를 읽지 못했다');
	const shot = PNG.sync.read(await page.screenshot({ clip: { x: 0, y: Math.floor(size.height / 2), width: size.width, height: 2 } }));
	return shot.data.subarray(0, 4 * shot.width);
}

/** 흰 바탕과 양쪽 여백의 모든 채널을 확인한다. */
async function checkRow(page: Page, ratio: number, width: number, margin: number) {
	const pixels = await row(page);
	const expected = Buffer.alloc(width * ratio * 4, 255);
	const dark = Buffer.from([17, 17, 17, 255]);
	expected.fill(dark, 0, margin * ratio * 4);
	expected.fill(dark, (width - margin) * ratio * 4);
	expect(pixels.length).toBe(expected.length);
	const mismatch = pixels.findIndex((value, i) => value !== expected[i]);
	expect(mismatch, `창 너비 ${width}, 기기 픽셀 x=${Math.floor(mismatch / 4)}`).toBe(-1);
}

test('밀기 351ms에 창 밖 단추로 Tab을 보내도 화면은 그대로이고 도착 후에도 초점과 입력이 남는다', async ({ page, browserName }) => {
	// Safari(WebKit)는 Tab 이 단추를 건너뛰지 않게 Option+Tab 을 누른다
	const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
	await page.setViewportSize({ width: 1280, height: 720 });
	await start(page, 720);
	await advance(page, 351);
	const button = page.locator('[data-phase="entering"]');
	expect(await button.evaluate((el) => el.getBoundingClientRect().left)).toBeGreaterThan(1280);
	const before = await positions(page);
	await page.keyboard.press(tab);
	// 장면보다 앞에 발표 화면의 단추가 있으면 지나간다
	const controls = await page.locator('.ph-control').count();
	for (let i = 0; i < controls && (await page.locator('.ph-control:focus').count()) > 0; i++) await page.keyboard.press(tab);
	await expect(button).toBeFocused();
	await advance(page, 0);
	expect(await positions(page)).toEqual(before);
	expect(before.scroll).toEqual([0, 0, 1280, 720]);
	expect(before.stages).toEqual([[-449, 0, 0, 0], [831, 0, 0, 0]]);
	await checkRow(page, 1, 1280, 0);
	await page.keyboard.press('Enter');
	await expect(button).toHaveAttribute('aria-pressed', 'true');
	await advance(page, 649);
	await ready(page);
	const active = page.locator('[data-phase="active"]');
	await expect(active).toBeFocused();
	await expect(active).toHaveAttribute('aria-pressed', 'true');
	await active.click();
	await expect(active).toHaveAttribute('aria-pressed', 'false');
});

for (const [height, ratio] of [[720, 1], [720, 3], [800, 1.25]] as const) {
	test.describe('높이 ' + height + ', 기기 배율 ' + ratio, () => {
		test.use({ viewport: { width: 1280, height }, deviceScaleFactor: ratio });
		test('밀기 중 창을 바꿔도 소수 경계가 흰색이고 좌우 여백에 그림이 새지 않는다', async ({ page }) => {
			await start(page, height);
			await advance(page, 351);
			await checkRow(page, ratio, 1280, 0);
			if (height === 720) {
				// 캔버스 자체의 폭도 919.11…px다. 두 이동량을 따로 반올림하면 가운데가 빈다.
				await page.setViewportSize({ width: 1111, height: 517 });
				await advance(page, 0);
				const pixels = await row(page);
				expect(pixels.subarray(680 * ratio * 4, 704 * ratio * 4).every((value) => value === 255)).toBe(true);
			}
			// 720판은 0.7125배, 800판은 0.7배. 창을 바꾸기 전의 반올림을 그대로 쓰면 이음선이 생긴다.
			await page.setViewportSize({ width: 1120, height: height === 720 ? 513 : 560 });
			const margin = height === 720 ? 104 : 112;
			await advance(page, 0);
			await checkRow(page, ratio, 1120, margin);
			await advance(page, 1);
			await checkRow(page, ratio, 1120, margin);
			await page.keyboard.press('ArrowLeft');
			await ready(page);
			await expect(page.locator('[data-phase="idle"]')).toHaveCount(1);
			await checkRow(page, ratio, 1120, margin);
		});
	});
}

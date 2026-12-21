/** 선언 짝이 없을 때의 교차 시계와 실제 모핑이 끝날 때의 장면·CSS·영상 시계를 구별한다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ready } from '../helpers/baked-deck.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { morphContent } from '../helpers/morph.ts';

let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;
test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	await morphContent(content.root);
	const put = (id: string, segments: unknown[]) => putDeck(content.root, id, deckJson({ id, title: id, segments }));
	const demo = JSON.parse(await readFile(join(content.root, 'decks/demo/deck.json'), 'utf8'));
	const title = { id: 'intro', scene: 'title', sceneVersion: 1, seed: 9, props: { title: '첫 화면' }, beats: [] };
	const enter = { kind: 'morph', dur: 1000, ease: 'linear' };
	const left = { ...title, scene: 'orbit-dom', props: { side: 'left', state: 'still' } };
	const right = { ...left, id: 'next', props: { side: 'right', state: 'motion' }, enter };
	const unpaired = { ...title, scene: 'placeholder', props: { name: '궤도', note: '회전과 이동' } };
	await put('no-pair', [unpaired, { ...right, scene: 'orbit-canvas', props: { side: 'right', state: 'delay' } }]);
	await put('arrival', [left, right]);
	await put('arrival-default', [left, { ...right, enter: { kind: 'morph' } }]);
	await put('arrival-video', [title, { ...demo.segments[0], enter }]);
	hub = await startHub({ content: content.root });
});

test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

declare global {
	interface Window {
		__sceneClock: number;
	}
}

/** 장면 애니메이션과 영상은 브라우저 시계를 그대로 쓴다. 재생에 주는 시각만 움직인다. */
async function advance(page: Page, ms: number) {
	await page.evaluate(async (delta) => {
		const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
		await frame();
		await frame();
		window.__sceneClock += delta;
		await frame();
		await frame();
	}, ms);
}

async function enter(page: Page, id: string) {
	await page.addInitScript(() => {
		window.__sceneClock = 1000;
		performance.now = () => window.__sceneClock;
	});
	await page.goto(hub.url + '/decks/' + id + '/present');
	await ready(page);
	await page.keyboard.press('ArrowRight');
}

test('선언 짝이 없으면 들어오는 그림이 아직 준비되지 않아도 일반 교차로 진행한다', async ({ page }) => {
	await enter(page, 'no-pair');
	const canvas = page.locator('canvas[data-waiting]');
	await expect(canvas).toHaveAttribute('data-phase', 'entering');
	await advance(page, 500);
	await expect(page.locator('.ph-stage:has(canvas)')).toHaveCSS('opacity', '0.5');
	await expect(canvas).toHaveAttribute('data-time', '0.5');
	await expect(page.locator('.ph-morph')).toHaveCount(0);
	await canvas.dispatchEvent('release');
	await advance(page, 500);
	await ready(page);
	await expect(page.locator('canvas[data-phase="active"]')).toHaveAttribute('data-time', '1');
});

for (const [id, duration] of [['arrival', 1000], ['arrival-default', 500]] as const) {
	test('모핑 ' + duration + 'ms 뒤 첫 장면 시각에서 CSS와 함께 흐른다', async ({ page }) => {
		await enter(page, id);
		await expect(page.locator('.ph-morph')).toHaveCount(1);
		await advance(page, duration * 0.99);
		const incoming = page.locator('.board.right');
		await expect(incoming).toHaveAttribute('data-phase', 'entering');
		await expect(incoming).toHaveAttribute('data-time', '0');
		const motion = () => incoming.locator('.orbit').evaluate((el) => {
			const animation = el.getAnimations()[0];
			return { time: Number(animation?.currentTime), state: animation?.playState, clock: Number(document.timeline.currentTime) };
		});
		const held = await motion();
		expect(held).toMatchObject({ time: 0, state: 'paused' });
		await advance(page, duration * 0.01 + 1);
		await ready(page);
		await expect(incoming).toHaveAttribute('data-phase', 'active');
		await expect(incoming).toHaveAttribute('data-time', '0');
		const resumed = await motion();
		expect(resumed.state).toBe('running');
		// CSS가 흐른 시간은 정지 상태를 확인한 뒤 실제 브라우저 시계가 흐른 시간보다 클 수 없다.
		expect(resumed.time).toBeLessThanOrEqual(resumed.clock - held.clock);
		await advance(page, 250);
		await expect(incoming).toHaveAttribute('data-time', '0.25');
		expect((await motion()).time).toBeGreaterThan(resumed.time);
	});
}

test('모핑에서 판을 펼칠 때 실제 영상도 첫 프레임에서 시작한다', async ({ page }) => {
	await enter(page, 'arrival-video');
	await expect(page.locator('.ph-morph')).toHaveCount(1);
	const video = page.locator('video');
	await advance(page, 990);
	await expect(video).toHaveJSProperty('paused', true);
	await expect(video).toHaveJSProperty('currentTime', 0);
	await advance(page, 11);
	await ready(page);
	await expect(page.locator('.ph-morph')).toHaveCount(0);
	await expect(video).toHaveJSProperty('currentTime', 0);
	await advance(page, 250);
	await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
});

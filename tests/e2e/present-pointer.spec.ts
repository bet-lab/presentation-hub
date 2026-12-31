import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { bake, offline, ready } from '../helpers/baked-deck.ts';
import { copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const AUTO = 2200;
const chart = {
	id: 'plot', scene: 'chart', sceneVersion: 4, seed: 1, beats: [{ at: 0.5, dur: 0, auto: AUTO }, { at: 1, dur: 0 }],
	props: {
		title: '켜진 칸의 비율', form: 'line', categories: ['0세대', '20세대', '40세대'],
		series: ['규칙 30'], values: [[49.4, 52.7, 50.2]], showValues: false, focus: 0,
		xName: '', yName: '', unit: '%', yNamePlace: 'auto', legendPlace: 'top'
	}
};
let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;

test.describe.configure({ timeout: 120_000 });
test.beforeAll(async () => {
	content = await copyExampleContent();
	await putDeck(content.root, 'ink', deckJson({ id: 'ink', title: '세포 자동자', segments: [chart] }));
	await putDeck(content.root, 'motion', deckJson({ id: 'motion', title: '움직임', segments: [
		{ ...chart, beats: [{ at: 0.5, dur: 1600, auto: AUTO }, { at: 1, dur: 0 }] }
	] }));
	hub = await startHub({ content: content.root });
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

const dot = (page: Page) => page.locator('.ph-laser-dot');
const layer = (page: Page) => page.locator('.ph-drawing');
const laser = (page: Page) => page.locator('.ph-laser');
const stage = (page: Page) => page.locator('.ph-stage:not([inert])');
const now = (page: Page) => page.locator('.ph-presenter-now .ph-presenter-frame');
const point = async (target: Locator, x = 0.5, y = 0.5): Promise<[number, number]> => {
	const box = await target.boundingBox();
	if (!box) throw new Error('그림이 없다');
	return [box.x + box.width * x, box.y + box.height * y];
};
async function open(page: Page, token: string) {
	await page.setViewportSize({ width: 900, height: 1000 });
	await page.goto(`${hub.url}/decks/pages/present#s=${token.repeat(32)}&at=0`);
	await ready(page);
	const desk = await page.context().newPage();
	await desk.setViewportSize(DESK);
	await desk.goto(`${hub.url}/decks/pages/presenter#presenter&s=${token.repeat(32)}`);
	await expect(desk.locator('main')).toHaveAttribute('data-link', 'linked', { timeout: 15000 });
	return desk;
}

test('두 창에서 레이저를 켜고 끄고, 지금 그림 밖과 가림·닫기에서 지운다', async ({ page }) => {
	const desk = await open(page, '1');
	await desk.keyboard.press('l');
	await expect(laser(page)).toHaveAttribute('aria-pressed', 'true');
	await desk.mouse.move(...await point(now(desk), 0.35, 0.6));
	await expect(dot(page)).toBeVisible();
	const check = () => expect.poll(async () => {
		const [x, y] = await point(stage(page), 0.35, 0.6);
		const [a, b] = await point(dot(page));
		return Math.hypot(x - a, y - b);
	}).toBeLessThan(3);
	await check();
	await page.setViewportSize(DESK);
	await check();
	for (const target of ['.ph-presenter-notes', '.ph-presenter-next', '.ph-presenter-nav']) {
		await desk.mouse.move(...await point(desk.locator(target)));
		await expect(dot(page)).toBeHidden();
		await desk.mouse.move(...await point(now(desk)));
		await expect(dot(page)).toBeVisible();
	}
	await page.keyboard.press('l');
	await expect(laser(desk)).toHaveAttribute('aria-pressed', 'false');
	await expect(dot(page)).toBeHidden();
	await page.keyboard.press('l');
	await page.mouse.move(...await point(stage(page)));
	await expect(dot(desk)).toBeVisible();
	await desk.keyboard.press('b');
	await expect(dot(page)).toBeHidden();
	await desk.keyboard.press('b');
	await expect(page.locator('.ph-cover')).toBeHidden();
	await expect(dot(page)).toBeHidden();
	await expect(layer(desk)).toHaveAttribute('data-tool', 'laser');
	await desk.mouse.move(...await point(now(desk), 0.7));
	await expect(dot(page)).toBeVisible();
	await desk.close();
	await expect(dot(page)).toBeHidden();
});

const strokes = (page: Page) => layer(page).locator('svg g');
const pen = (page: Page) => page.locator('.ph-pen');
const waitForTool = (page: Page, tool: string) => expect(layer(page)).toHaveAttribute('data-tool', tool);
async function draw(page: Page) {
	await page.mouse.move(...await point(layer(page), 0.25, 0.3));
	await page.mouse.down();
	await page.mouse.move(...await point(layer(page), 0.68, 0.65), { steps: 8 });
	await page.mouse.up();
}

test('펜이 켜져 있는 동안만 장면의 단추 대신 펜이 누름을 받는다', async ({ page }) => {
	const desk = await open(page, '7');
	await stage(page).evaluate((slide) => {
		const button = document.createElement('button');
		button.id = 'probe';
		button.style.cssText = 'position:absolute;top:48%;left:48%;width:80px;height:40px;pointer-events:auto';
		button.addEventListener('click', () => (button.dataset.clicked = ''));
		slide.append(button);
	});
	const probe = page.locator('#probe');
	await desk.keyboard.press('d');
	await waitForTool(page, 'pen');
	await page.mouse.click(...await point(probe));
	await expect(strokes(desk)).toHaveCount(1);
	await expect(probe).not.toHaveAttribute('data-clicked');
	await page.keyboard.press('Escape');
	await probe.click();
	await expect(probe).toHaveAttribute('data-clicked');
});

test('긋는 동안 두 창의 크기를 바꾸고, 선 하나와 모두를 지우고, 가렸다가 걷고, 넘긴다', async ({ page }) => {
	const desk = await open(page, '2');
	const deck = join(content.root, 'decks', 'pages', 'deck.json');
	const before = await readFile(deck, 'utf8');
	const writes: string[] = [];
	page.context().on('request', (request) => {
		if (request.method() !== 'GET' && request.url().includes('requests')) writes.push(request.method());
	});
	await pen(desk).click();
	await waitForTool(page, 'pen');
	await desk.mouse.move(...await point(layer(desk), 0.3, 0.4));
	await desk.mouse.down();
	await desk.mouse.move(...await point(layer(desk)), { steps: 8 });
	await page.setViewportSize(DESK);
	await desk.setViewportSize({ width: 1280, height: 800 });
	// 창이 줄면 ResizeObserver가 분할선과 지금 그림을 다시 놓는다. 놓인 뒤의 그림에서 끝점을 잡는다.
	await desk.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	await desk.mouse.move(...await point(layer(desk), 0.72, 0.6), { steps: 8 });
	await desk.mouse.up();
	await expect(strokes(page)).toHaveCount(1);
	const line = strokes(page).locator('polyline').first();
	await expect.poll(() => line.evaluate((p) => p.getAttribute('points')?.split(' ').length ?? 0)).toBeGreaterThan(10);
	const [start, end] = await line.evaluate((p: SVGPolylineElement) => [p.points[0], p.points[p.points.length - 1]].map(({ x, y }) => [x, y]));
	expect(Math.hypot(start[0] - 0.3 * 1280, start[1] - 0.4 * 720)).toBeLessThan(4);
	expect(Math.hypot(end[0] - 0.72 * 1280, end[1] - 0.6 * 720)).toBeLessThan(4);
	await draw(page);
	await expect(strokes(desk)).toHaveCount(2);
	await desk.locator('.ph-undo-line').click();
	await expect(strokes(page)).toHaveCount(1);
	await page.keyboard.press('w');
	await expect(layer(desk)).toBeHidden();
	await expect(layer(page)).toBeHidden();
	await page.keyboard.press('w');
	await expect(strokes(page)).toBeVisible();
	await desk.reload();
	await expect(strokes(desk)).toHaveCount(1);
	await page.keyboard.press('d');
	await waitForTool(desk, 'pen');
	await draw(desk);
	await expect(strokes(page)).toHaveCount(2);
	await desk.locator('.ph-clear-lines').click();
	await expect(strokes(page)).toHaveCount(0);
	await draw(page);
	await expect(strokes(desk)).toHaveCount(1);
	await desk.keyboard.press('Escape');
	await waitForTool(page, 'off');
	await page.keyboard.press('PageDown');
	await expect(page).toHaveURL(/&at=1$/);
	await expect(strokes(desk)).toHaveCount(0);
	await desk.keyboard.press('PageUp');
	await expect(page).toHaveURL(/&at=0$/);
	await expect(strokes(page)).toHaveCount(0);
	expect(await readFile(deck, 'utf8')).toBe(before);
	expect(writes).toEqual([]);
});

for (const [key, tool] of [['l', 'laser'], ['d', 'pen']]) {
	test(tool + ' 사용 중 다른 창이 확대·요청·넘김을 시작하면 그림을 내주고 늦게 뗀 손을 무시한다', async ({ page }) => {
		const desk = await open(page, key === 'l' ? '3' : '4');
		for (const action of ['z', 'r', 'PageDown']) {
			await desk.keyboard.press(key);
			await waitForTool(desk, tool);
			await desk.mouse.move(...await point(layer(desk)));
			await desk.mouse.down();
			await desk.mouse.move(...await point(layer(desk), 0.6, 0.6), { steps: 4 });
			await expect(tool === 'pen' ? strokes(page) : dot(page)).toBeVisible();
			await page.keyboard.press(action);
			await waitForTool(desk, action === 'PageDown' ? tool : 'off');
			await desk.mouse.up();
			await expect(dot(page)).toBeHidden();
			await expect(strokes(page)).toHaveCount(0);
			if (action === 'z') {
				await page.mouse.click(450, 500);
				await expect(desk.locator('.ph-presenter-zoom')).toHaveText(/원래 크기/);
				await desk.keyboard.press(key);
				await waitForTool(page, 'off');
				await desk.keyboard.press('z');
				await expect(desk.locator('.ph-presenter-zoom')).toHaveText('확대');
			} else if (action === 'r') {
				await expect(page.locator('.ph-pointing')).toBeVisible();
				await expect(page.locator('.ph-mark')).toHaveCount(0);
				await desk.keyboard.press(key);
				await expect(page.locator('.ph-pointing')).toBeHidden();
				await waitForTool(desk, tool);
				await desk.keyboard.press(key);
				await waitForTool(desk, 'off');
			} else await expect(page).toHaveURL(/&at=1$/);
		}
	});
}

test('많은 점을 그리면서 넘긴 뒤 청중 창을 닫았다 다시 열어도 옛 필기가 없다', async ({ page, context }) => {
	const desk = await open(page, '5');
	await desk.keyboard.press('d');
	await waitForTool(desk, 'pen');
	await desk.mouse.move(...await point(layer(desk), 0.2));
	await desk.mouse.down();
	for (let i = 0; i < 4; i++) {
		await desk.mouse.move(...await point(layer(desk), i % 2 ? 0.2 : 0.8), { steps: 24 });
	}
	await expect(strokes(page)).toHaveCount(1);
	const start = Date.now();
	await desk.keyboard.press('PageDown');
	await page.waitForFunction(() => location.hash.endsWith('&at=1'));
	console.log('연속 필기 중 PageDown 입력부터 청중 화면의 자리 변경을 확인할 때까지(ms)', Date.now() - start);
	await desk.mouse.up();
	await expect(strokes(page)).toHaveCount(0);
	await expect(strokes(desk)).toHaveCount(0);
	await waitForTool(desk, 'pen');
	await desk.mouse.move(...await point(layer(desk)));
	await desk.mouse.down();
	await desk.mouse.move(...await point(layer(desk), 0.65, 0.7), { steps: 4 });
	await expect(strokes(page)).toHaveCount(1);
	await page.close();
	const reopen = desk.getByRole('button', { name: '발표 화면 다시 열기' });
	await expect(reopen).toBeVisible({ timeout: 15000 });
	await desk.mouse.up();
	const [next] = await Promise.all([context.waitForEvent('page'), reopen.click()]);
	await next.waitForFunction(() => window.__deck !== undefined);
	await ready(next);
	await expect(reopen).toBeHidden();
	for (const p of [next, desk]) {
		await expect(strokes(p)).toHaveCount(0);
		await waitForTool(p, 'off');
	}
});

test('좁은 발표자 창에서 도구를 놓아도 지금 그림이 줄거나 밀리지 않는다', async ({ browser }) => {
	const context = await browser.newContext({ isMobile: true, hasTouch: true });
	try {
		const desk = await open(await context.newPage(), 'a');
		await desk.keyboard.press('d');
		await waitForTool(desk, 'pen');
		for (const size of [PHONE, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
			await desk.setViewportSize(size);
			const tools = desk.locator('.ph-presenter-head .ph-ink-tools');
			await expect(tools).toBeVisible();
			for (const item of await tools.locator('button').all()) {
				await expect(item).toBeInViewport({ ratio: 1 });
				expect(await item.evaluate((el) => {
					const { x, y, width, height } = el.getBoundingClientRect();
					return Math.min(width, height) >= 44 && el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
				})).toBe(true);
			}
			const [withTools, withoutTools] = await now(desk).evaluate((frame) => {
				const group = document.querySelector('.ph-presenter-head .ph-ink-tools')!;
				const placeholder = document.createComment('');
				const before = frame.getBoundingClientRect().toJSON();
				group.replaceWith(placeholder);
				const after = frame.getBoundingClientRect().toJSON();
				placeholder.replaceWith(group);
				return [before, after];
			});
			expect(withTools).toEqual(withoutTools);
		}
		await desk.setViewportSize({ width: 320, height: 568 });
		await desk.getByRole('combobox', { name: '화면 배치' }).selectOption('pair');
		const zoom = await desk.locator('.ph-presenter-zoom').boundingBox();
		const pointer = await laser(desk).boundingBox();
		if (!zoom || !pointer) throw new Error('확대나 레이저 단추가 없다');
		expect(zoom.x + zoom.width).toBeLessThanOrEqual(pointer.x);
	} finally {
		await context.close();
	}
});

test('휴대폰 두 창의 도구는 44px 이상이고 손가락으로 그을 때만 쓸어 넘기지 않는다', async ({ browser }) => {
	const context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
	try {
		const page = await context.newPage();
		const desk = await open(page, '6');
		await page.setViewportSize(PHONE);
		await desk.setViewportSize(PHONE);
		await page.touchscreen.tap(195, 420);
		await pen(page).tap();
		await waitForTool(desk, 'pen');
		for (const p of [page, desk]) {
			const buttons = p.locator('.ph-ink-tools button');
			await expect(buttons).toHaveCount(4);
			for (const item of await buttons.all()) {
				await expect(item).toBeInViewport({ ratio: 1 });
				const b = await item.boundingBox();
				const slide = await layer(p).boundingBox();
				if (!b || !slide) throw new Error('도구나 그림이 없다');
				expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
				expect(b.y + b.height <= slide.y || b.y >= slide.y + slide.height).toBe(true);
			}
		}
		const cdp = await context.newCDPSession(page);
		const swipe = async () => {
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 300, y: 420 }] });
			for (let x = 280; x >= 80; x -= 20) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: 420 }] });
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		};
		await swipe();
		await expect(strokes(desk)).toHaveCount(1);
		await expect(page).toHaveURL(/&at=0$/);
		await desk.keyboard.press('PageDown');
		await expect(page).toHaveURL(/&at=1$/);
		await expect(pen(page)).toHaveCSS('opacity', '1');
		await pen(page).tap();
		await waitForTool(desk, 'off');
		await desk.keyboard.press('PageUp');
		await expect(page).toHaveURL(/&at=0$/);
		await swipe();
		await expect(page).toHaveURL(/&at=1$/);
	} finally {
		await context.close();
	}
});

test('오프라인 HTML 전체화면에서 차트의 점을 짚고 필기한다. 자동 넘김은 획을 긋는 동안만 멈춘다', async ({ page }) => {
	const work = await tempDir('ph-ink-');
	try {
		const baked = await bake(work.dir, 'ink', 'inline', content.root);
		const file = new URL(baked.url);
		const original = await readFile(file);
		const check = await offline(page, baked);
		await page.keyboard.press('f');
		await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
		const [desk] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
		await expect(desk.locator('main')).toHaveAttribute('data-link', 'linked', { timeout: 15000 });
		await page.keyboard.press('l');
		const [x, y] = await point(stage(page).locator('circle').first());
		await page.mouse.move(x, y);
		await expect(dot(desk)).toBeVisible();
		await page.keyboard.press('d');
		await draw(page);
		await draw(page);
		await expect(strokes(desk)).toHaveCount(2);
		await page.keyboard.press('e');
		await expect(strokes(desk)).toHaveCount(1);
		await page.keyboard.press('c');
		await expect(strokes(desk)).toHaveCount(0);
		await page.keyboard.press('PageDown');
		await expect(page).toHaveURL(/&at=1$/);
		await waitForTool(desk, 'pen');
		await desk.mouse.move(...await point(layer(desk)));
		await desk.mouse.down();
		await desk.mouse.move(...await point(layer(desk), 0.7), { steps: 4 });
		await expect(strokes(page)).toHaveCount(1);
		await page.waitForTimeout(AUTO + 300);
		await expect(page).toHaveURL(/&at=1$/);
		await desk.mouse.up();
		await expect(page).toHaveURL(/&at=2$/, { timeout: 10000 });
		await expect(strokes(page)).toHaveCount(0);
		await page.keyboard.press('PageUp');
		await expect(page).toHaveURL(/&at=1$/);
		await ready(page);
		await page.keyboard.press('l');
		await waitForTool(desk, 'laser');
		await expect(page).toHaveURL(/&at=2$/, { timeout: 10000 });
		expect(original.equals(await readFile(file))).toBe(true);
		check();
	} finally {
		await work.cleanup();
	}
});

test('요청 목록을 닫거나 휴대폰을 돌려도 필기 층이 무대와 일치한다', async ({ browser }) => {
	const context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
	try {
		const page = await context.newPage();
		await page.goto(`${hub.url}/decks/pages/present#s=${'a'.repeat(32)}&at=0`);
		await ready(page);
		const tab = page.getByRole('complementary', { name: '요청' });
		const aligned = async () => {
			const slide = await stage(page).boundingBox();
			const ink = await layer(page).boundingBox();
			if (!slide || !ink) throw new Error('무대나 필기 층이 없다');
			for (const k of ['x', 'y', 'width', 'height'] as const) expect.soft(Math.abs(slide[k] - ink[k]), k).toBeLessThan(1);
		};
		for (const rotate of [false, true]) {
			await page.keyboard.press('r');
			await page.locator('[data-request-act="list"]').tap();
			await expect(tab).toBeVisible();
			await page.keyboard.press('d');
			await waitForTool(page, 'pen');
			await aligned();
			if (rotate) {
				await page.setViewportSize({ width: 844, height: 390 });
				await expect(tab).not.toHaveAttribute('data-below');
				await aligned();
			}
			await tab.getByRole('button', { name: '닫기' }).tap();
			await expect(tab).toBeHidden();
			await aligned();
		}
	} finally {
		await context.close();
	}
});

test('움직임 도중 시작한 획을 마칠 때까지 자동 넘김을 기다린다', async ({ page }) => {
	await page.goto(`${hub.url}/decks/motion/present#s=${'b'.repeat(32)}&at=0`);
	await ready(page);
	await page.keyboard.press('PageDown');
	await expect(page).toHaveURL(/&at=1$/);
	await page.keyboard.press('d');
	await waitForTool(page, 'pen');
	await page.mouse.move(...await point(layer(page)));
	await page.mouse.down();
	await expect(strokes(page)).toHaveCount(1);
	await ready(page);
	await page.waitForTimeout(AUTO + 300);
	await expect(page).toHaveURL(/&at=1$/);
	await expect(strokes(page)).toHaveCount(1);
	await page.mouse.up();
	await expect(page).toHaveURL(/&at=2$/);
});

test('같은 차례에 세 번 지우면 세 획을 모두 지운다', async ({ page }) => {
	const desk = await open(page, '8');
	await desk.keyboard.press('d');
	await waitForTool(desk, 'pen');
	for (let i = 0; i < 3; i++) await draw(desk);
	await expect(strokes(desk)).toHaveCount(3);
	await desk.evaluate(() => {
		for (let i = 0; i < 3; i++) for (const type of ['keydown', 'keyup']) {
			document.dispatchEvent(new KeyboardEvent(type, { code: 'KeyE', key: 'e', bubbles: true }));
		}
	});
	await expect(strokes(page)).toHaveCount(0);
	await expect(strokes(desk)).toHaveCount(0);
});

test('레이저를 켠 창이 그림 밖에서 닫히면 청중이 장면을 직접 조작할 수 있다', async ({ page }) => {
	const desk = await open(page, '9');
	await desk.keyboard.press('l');
	await waitForTool(desk, 'laser');
	await desk.mouse.move(...await point(now(desk)));
	await expect(dot(page)).toBeVisible();
	await desk.mouse.move(...await point(desk.locator('.ph-presenter-notes')));
	await expect(dot(page)).toBeHidden();
	await desk.close();
	await waitForTool(page, 'off');
});

test('가렸다가 걷거나 넘겨도 도구 선택은 남고 넘기기 전의 점과 선은 사라진다', async ({ page }) => {
	const desk = await open(page, 'c');
	await desk.keyboard.press('l');
	await waitForTool(desk, 'laser');
	await desk.mouse.move(...await point(now(desk)));
	await expect(dot(page)).toBeVisible();
	await page.keyboard.press('PageDown');
	await expect(page).toHaveURL(/&at=1$/);
	await waitForTool(desk, 'laser');
	await expect(dot(page)).toBeHidden();
	await desk.mouse.move(...await point(now(desk), 0.7));
	await expect(dot(page)).toBeVisible();
	await desk.keyboard.press('d');
	await waitForTool(page, 'pen');
	await draw(page);
	await expect(strokes(desk)).toHaveCount(1);
	await page.keyboard.press('b');
	await expect(layer(desk)).toBeHidden();
	await page.keyboard.press('b');
	await waitForTool(desk, 'pen');
	await expect(strokes(desk)).toBeVisible();
	await page.keyboard.press('PageUp');
	await expect(page).toHaveURL(/&at=0$/);
	await expect(strokes(desk)).toHaveCount(0);
	await waitForTool(desk, 'pen');
});

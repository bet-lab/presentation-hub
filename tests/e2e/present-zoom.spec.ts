import { expect, test, type Locator, type Page } from '@playwright/test';
import type { DeckWindow } from '../../src/slices/stage/index.ts';
import { bake, offline, ready } from '../helpers/baked-deck.ts';
import { copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { pixelsUnlikeCorner } from '../helpers/png.ts';

// 발표 중의 확대. 보는 자리만 바꾸는 상태라 멈춤점과 전체화면은 그대로이고, 끌기는 보이는 자리를 옮기는 데만 쓴다.
// 허브의 두 창은 크기를 다르게 두고, 내보낸 파일은 네트워크 없이 자동 넘김과 함께 본다.

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

const TIME = { timeout: 15_000 };
const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
/** 자동으로 넘어가기까지의 시간(ms) */
const AUTO = 3500;

const chart = (beats: unknown[]) => ({
	id: 'chart', scene: 'chart', sceneVersion: 4, seed: 1, beats,
	props: {
		title: '세대가 지나도 켜진 칸은 절반 근처에 머문다', form: 'line', categories: ['0세대', '20세대', '40세대', '60세대', '80세대'],
		series: ['규칙 30', '규칙 110'], values: [[49.4, 52.7, 50.2, 44.8, 53.9], [49.4, 57.7, 58.5, 56.4, 57.7]],
		showValues: false, focus: 0, xName: '', yName: '', unit: '%', yNamePlace: 'auto', legendPlace: 'top'
	}
});
const table = {
	id: 'table', scene: 'table', sceneVersion: 1, seed: 1, beats: [],
	props: {
		title: '규칙마다 다음 칸을 정한다', columns: ['규칙', '왼쪽만', '가운데만', '오른쪽만'],
		rows: [['30', '켜짐', '켜짐', '켜짐'], ['90', '켜짐', '꺼짐', '켜짐'], ['110', '꺼짐', '켜짐', '켜짐']],
		focusRow: 0, focusColumn: 0, caption: ''
	}
};
const cover = { id: 'cover', scene: 'title', sceneVersion: 1, seed: 1, beats: [], props: { title: '세포 자동자' } };

let content: { root: string; cleanup(): Promise<void> };
let hub: Hub;

test.describe.configure({ timeout: 120_000 });
test.beforeAll(async () => {
	content = await copyExampleContent();
	// 자리는 표지 0, 도표 1·2, 표 3 이다
	await putDeck(content.root, 'zoom', deckJson({ id: 'zoom', title: '확대', segments: [cover, chart([{ at: 1, dur: 0 }]), table] }));
	// 도표의 자리 2 는 때가 되면 저절로 3 으로 가고, 자리 3 에서는 스스로 넘어가지 않는다. 표는 4 다
	await putDeck(content.root, 'auto', deckJson({ id: 'auto', title: '자동', segments: [cover, chart([{ at: 0.5, dur: 0, auto: AUTO }, { at: 1, dur: 0 }]), table] }));
	hub = await startHub({ content: content.root });
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

const live = (page: Page): Locator => page.locator('.ph-stage:not([inert])');
const back = (page: Page): Locator => page.locator('.ph-zoom-back');
const zoomed = (page: Page): Promise<string | null> => page.evaluate(() => document.documentElement.dataset.zoom ?? null);
/** 무대가 놓인 자리와 배율 */
const placed = async (page: Page) => {
	const box = await live(page).boundingBox();
	if (box === null) throw new Error('무대가 없다');
	return { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width) };
};
const boxOf = async (target: Locator) => {
	const box = await target.boundingBox();
	if (box === null) throw new Error('그 요소가 화면에 없다');
	return box;
};
/** 그 요소가 화면 안에 다 들어 있다 */
const inside = async (page: Page, target: Locator): Promise<boolean> => {
	const box = await boxOf(target);
	const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
	return box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height;
};
const stop = (page: Page, at: number): Promise<void> => expect(page).toHaveURL(new RegExp(`[&]at=${at}$`), TIME);
async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
	await page.mouse.move(...from);
	await page.mouse.down();
	await page.mouse.move(...to, { steps: 6 });
	await page.mouse.up();
}
/** 확대한 그림을 끌어 그 요소의 가운데를 화면 안으로 데려온다 */
async function bring(page: Page, target: Locator): Promise<void> {
	const middle = async (): Promise<[number, number]> => {
		const { x, y, width, height } = await boxOf(target);
		return [x + width / 2, y + height / 2];
	};
	const step = (gap: number): number => Math.max(-300, Math.min(300, gap));
	for (let i = 0; i < 12; i++) {
		const [x, y] = await middle();
		if (Math.abs(720 - x) < 5 && Math.abs(450 - y) < 5) break;
		await drag(page, [720, 450], [720 + step(720 - x), 450 + step(450 - y)]);
	}
	const [x, y] = await middle();
	expect(x > 0 && x < 1440 && y > 0 && y < 900, `가운데 ${x}, ${y}`).toBe(true);
}
/** 요소의 둘레를 끌어 둘러 고른다 */
async function around(page: Page, target: Locator, pad = 24): Promise<void> {
	const { x, y, width, height } = await boxOf(target);
	await drag(page, [x - pad, y - pad], [x + width + pad, y + height + pad]);
}
async function open(page: Page, at: number, token: string, size = DESK, deck = 'zoom'): Promise<void> {
	await page.setViewportSize(size);
	await page.goto(`${hub.url}/decks/${deck}/present#s=${token.repeat(32)}&at=${at}`);
	await ready(page);
}
async function desk(page: Page, token: string, size: { width: number; height: number }, deck = 'zoom'): Promise<Page> {
	const presenter = await page.context().newPage();
	await presenter.setViewportSize(size);
	await presenter.goto(`${hub.url}/decks/${deck}/presenter#presenter&s=${token.repeat(32)}`);
	await expect(presenter.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', TIME);
	return presenter;
}

test('두 번째 멈춤점의 범례를 확대해 옮겨 본 뒤 같은 멈춤점과 전체화면으로 돌아오고, 다음 슬라이드는 원래 크기다', async ({ page }) => {
	await open(page, 2, 'a');
	await page.keyboard.press('f');
	await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
	const whole = await placed(page);
	const legend = live(page).locator('.legend li').first();
	const small = await boxOf(legend);

	await page.keyboard.press('z');
	await expect(page.locator('.ph-zoom-hint')).toHaveText('확대할 곳을 누르거나 끌어서 고르세요');
	await around(page, legend);
	expect(await zoomed(page)).toBe('on');
	expect((await boxOf(legend)).width / small.width).toBeGreaterThan(2);
	expect(await inside(page, legend)).toBe(true);
	await expect(back(page)).toBeVisible();
	await expect(back(page)).toHaveText(/^\d+%원래 크기$/);
	await stop(page, 2);

	// 다른 곳으로 옮겨 본다. 끌기는 넘기지도, 장면을 누르지도 않는다
	const last = live(page).getByText('80세대');
	await bring(page, last);
	await stop(page, 2);

	await back(page).click();
	expect(await placed(page)).toEqual(whole);
	await expect(back(page)).toBeHidden();
	expect(await page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
	await stop(page, 2);

	// 확대한 채로 넘기면 새 슬라이드는 원래 크기다
	await page.keyboard.press('z');
	await page.mouse.click(720, 450);
	expect(await zoomed(page)).toBe('on');
	await page.keyboard.press('ArrowRight');
	await stop(page, 3);
	await ready(page);
	expect(await zoomed(page)).toBeNull();
	expect(await placed(page)).toEqual(whole);

	// 표의 한 칸에서 다른 칸으로 옮긴다
	const cells = live(page).locator('td');
	await page.keyboard.press('z');
	await around(page, cells.first(), 10);
	expect(await inside(page, cells.first())).toBe(true);
	await bring(page, cells.last());
	await page.keyboard.press('Escape');
	expect(await placed(page)).toEqual(whole);
	await stop(page, 3);
});

test('확대와 가리켜 요청하기는 그림의 누름과 끌기를 함께 받지 않는다', async ({ page }) => {
	await open(page, 1, 'b');
	await page.keyboard.press('z');
	await page.mouse.click(720, 450);
	await page.keyboard.press('r');
	await expect(page.locator('.ph-pointing')).toBeVisible();
	expect(await zoomed(page)).toBeNull();
	await page.keyboard.press('Escape');
	await expect(page.locator('.ph-pointing')).toBeHidden();
	await page.keyboard.press('r');
	await expect(page.locator('.ph-pointing')).toBeVisible();
	// 글을 적는 칸에서는 Z 가 글자다. 단추로 켠다
	await page.mouse.move(700, 500);
	await page.locator('.ph-zoom-open').click();
	await expect(page.locator('.ph-pointing')).toBeHidden();
	expect(await zoomed(page)).toBe('pick');
	await page.mouse.click(720, 450);
	await drag(page, [900, 500], [600, 400]);
	await expect(page.locator('.ph-mark')).toHaveCount(0);
	expect(await zoomed(page)).toBe('on');
});

test('크기가 다른 두 창에서 고른 영역이 같고, 가림이 그 위를 덮으며, 다시 이어져도 남는다', async ({ page }) => {
	await open(page, 2, 'c', { width: 900, height: 1000 });
	const presenter = await desk(page, 'c', DESK);
	const layer = await boxOf(presenter.locator('.ph-zoom-layer'));
	const at = (x: number, y: number): [number, number] => [layer.x + layer.width * x, layer.y + layer.height * y];
	await presenter.keyboard.press('z');
	await drag(presenter, at(0.1, 0.2), at(0.4, 0.5));
	const frame = presenter.locator('.ph-zoom-box');
	await expect(presenter.locator('.ph-presenter-zoom')).toHaveText(/^\d+% 원래 크기$/);
	await expect.poll(() => zoomed(page)).toBe('on');
	// 같은 확대를 두 창이 같은 배율과 같은 차례로 적는다
	const words = async (at: Locator): Promise<string> => (await at.textContent())?.replace(/\s/g, '') ?? '';
	expect(await words(presenter.locator('.ph-presenter-zoom'))).toBe(await words(back(page)));

	/** 발표자 창의 틀을 캔버스의 비로 읽어, 청중 화면에서 그 네 변이 밖으로 나가지 않는지 본다 */
	const shown = async (): Promise<void> => {
		const [box, stage] = [await boxOf(frame), await boxOf(live(page))];
		const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
		const left = stage.x + stage.width * (box.x - layer.x) / layer.width;
		const top = stage.y + stage.height * (box.y - layer.y) / layer.height;
		expect(left).toBeGreaterThan(-2);
		expect(top).toBeGreaterThan(-2);
		expect(left + stage.width * box.width / layer.width).toBeLessThan(width + 2);
		expect(top + stage.height * box.height / layer.height).toBeLessThan(height + 2);
	};
	await shown();
	const first = await boxOf(frame);
	expect(first.x).toBeLessThanOrEqual(at(0.1, 0)[0] + 3);
	expect(first.x + first.width).toBeGreaterThanOrEqual(at(0.4, 0)[0] - 3);
	// 발표자 창에서 한 확대는 청중 화면에 단추를 띄우지 않는다
	await expect(back(page)).not.toHaveAttribute('data-shown');

	await drag(presenter, at(0.25, 0.35), at(0.5, 0.6));
	await expect.poll(async () => (await boxOf(frame)).x).toBeGreaterThan(first.x + layer.width * 0.2);
	// 청중 화면이 새 영역과 크기를 발표자 창에 알릴 때까지 기다린다
	await expect(shown).toPass(TIME);
	await page.setViewportSize({ width: 1600, height: 700 });
	await expect(shown).toPass(TIME);

	const kept = await boxOf(frame);
	const before = await placed(page);
	await presenter.keyboard.press('b');
	await expect(page.locator('.ph-cover')).toBeVisible();
	await page.mouse.move(400, 300);
	expect(pixelsUnlikeCorner(await page.screenshot())).toBeLessThan(5000);
	await expect(page.locator('.ph-zoom-open')).toBeHidden();
	await expect(back(page)).toBeHidden();
	await expect(frame).toBeHidden();
	await expect(presenter.locator('.ph-presenter-zoom')).toBeDisabled();
	// 가린 채로 다시 이어진 창은 가림만 보인다. 걷으면 같은 자리와 영역이 돌아온다
	await presenter.reload();
	await expect(presenter.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', TIME);
	await expect(presenter.locator('.ph-presenter-covered')).toHaveText('청중 화면을 검게 가렸습니다');
	await expect(frame).toBeHidden();
	await presenter.keyboard.press('b');
	await expect(page.locator('.ph-cover')).toHaveCount(0);
	await expect(frame).toBeVisible();
	expect(await placed(page)).toEqual(before);
	const again = await boxOf(frame);
	for (const side of ['x', 'y', 'width', 'height'] as const) expect(again[side]).toBeCloseTo(kept[side], 0);
	await expect(presenter.locator('.ph-presenter-stop[aria-current="step"]')).toHaveAttribute('data-at', '2');
	await stop(page, 2);

	// 발표자 창에서 되돌리고, 확대한 채로 넘기면 새 자리는 두 창 모두 원래 크기다
	await presenter.keyboard.press('Escape');
	await expect.poll(() => zoomed(page)).toBeNull();
	await expect(frame).toBeHidden();
	await presenter.keyboard.press('z');
	await presenter.mouse.click(...at(0.5, 0.5));
	await expect.poll(() => zoomed(page)).toBe('on');
	await presenter.keyboard.press('ArrowRight');
	await stop(page, 3);
	expect(await zoomed(page)).toBeNull();
	await expect(presenter.locator('.ph-presenter-zoom')).toHaveText('확대');

	// 청중 화면을 다시 불러오면 두 창 모두 같은 자리를 원래 크기로 연다
	await presenter.keyboard.press('z');
	await presenter.mouse.click(...at(0.5, 0.5));
	await expect.poll(() => zoomed(page)).toBe('on');
	await page.goto('about:blank');
	await page.goto(`${hub.url}/decks/zoom/present#s=${'c'.repeat(32)}&at=3`);
	await ready(page);
	await expect(presenter.locator('.ph-presenter-zoom')).toHaveText('확대', TIME);
	await expect(presenter.locator('.ph-presenter-zoom')).toBeEnabled(TIME);
	expect(await zoomed(page)).toBeNull();
});

test('발표자 창에서 고르는 동안 자동으로 넘어가지 않고, 그만두거나 창이 사라지면 이어서 넘어간다', async ({ page }) => {
	await open(page, 1, 'e', DESK, 'auto');
	const presenter = await desk(page, 'e', DESK, 'auto');
	const pick = async (): Promise<void> => {
		await presenter.keyboard.press('z');
		await expect(presenter.locator('.ph-presenter-zoom')).toHaveText('확대 취소');
	};
	await presenter.keyboard.press('ArrowRight');
	await stop(page, 2);
	await expect(presenter.locator('.ph-presenter-stop[aria-current="step"]')).toHaveAttribute('data-at', '2');
	await pick();
	await page.waitForTimeout(AUTO + 500);
	await stop(page, 2);
	expect(await zoomed(page)).toBeNull();
	await presenter.keyboard.press('Escape');
	const resumed = Date.now();
	await stop(page, 3);
	expect(Date.now() - resumed).toBeLessThan(AUTO + 500);

	// 고르던 창을 닫으면 청중 화면이 스스로 잇는다
	await presenter.keyboard.press('ArrowLeft');
	await stop(page, 2);
	await expect(presenter.locator('.ph-presenter-stop[aria-current="step"]')).toHaveAttribute('data-at', '2');
	await pick();
	await page.waitForTimeout(AUTO + 500);
	await stop(page, 2);
	await presenter.close();
	await stop(page, 3);
});

test('휴대폰에서는 단추로 고르고 쓸어서 옮긴다. 쓸기가 슬라이드를 넘기지 않는다', async ({ browser }) => {
	const context = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
	const page = await context.newPage();
	try {
		await open(page, 1, 'd', PHONE);
		const whole = await placed(page);
		await page.touchscreen.tap(195, 420);
		const lens = page.locator('.ph-zoom-open');
		await expect(lens).toHaveAttribute('data-shown');
		await lens.tap();
		await page.touchscreen.tap(120, 420);
		expect(await zoomed(page)).toBe('on');
		const near = await placed(page);
		expect(near.w).toBe(whole.w * 2);
		for (const target of [lens, back(page)]) {
			const { width, height } = await boxOf(target);
			expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
			expect(await inside(page, target)).toBe(true);
		}
		const cdp = await context.newCDPSession(page);
		const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number) =>
			cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 420 }] });
		await touch('touchStart', 300);
		for (let x = 280; x >= 160; x -= 20) await touch('touchMove', x);
		await touch('touchEnd', 160);
		await expect.poll(async () => (await placed(page)).x).toBe(near.x - 140);
		await stop(page, 1);
		await back(page).tap();
		await expect.poll(() => placed(page)).toEqual(whole);
		await stop(page, 1);
	} finally {
		await context.close();
	}
});

test('확대한 장면의 단추 위에서 끌어도 넘기는 키와 되돌리는 키가 그대로 듣는다', async ({ page }) => {
	await open(page, 1, 'f');
	await page.keyboard.press('z');
	await page.mouse.click(720, 450);
	await live(page).evaluate((stage) => {
		const button = document.createElement('button');
		button.id = 'probe';
		button.style.cssText = 'position:absolute;top:48%;left:48%;width:80px;height:40px;z-index:99;pointer-events:auto';
		button.addEventListener('click', () => (button.dataset.clicked = ''));
		stage.append(button);
	});
	const probe = page.locator('#probe');
	const { x, y, width, height } = await boxOf(probe);
	await drag(page, [x + width / 2, y + height / 2], [x + width / 2 + 120, y + height / 2 + 20]);
	expect((await boxOf(probe)).x).toBeCloseTo(x + 120, 0);
	await expect(probe).not.toBeFocused();
	await page.keyboard.press('z');
	expect(await zoomed(page)).toBeNull();
	await page.keyboard.press('PageDown');
	await stop(page, 2);
	await expect(probe).not.toHaveAttribute('data-clicked');
});

test('두 발표자 창 가운데 하나가 그만둬도 다른 창이 고르는 동안에는 넘어가지 않는다', async ({ page }) => {
	await open(page, 1, '1', DESK, 'auto');
	const first = await desk(page, '1', DESK, 'auto');
	const second = await desk(page, '1', DESK, 'auto');
	await first.keyboard.press('ArrowRight');
	await stop(page, 2);
	// 남은 대기가 고르는 창의 다음 소식(1초마다)보다 짧아야, 잘못 놓았을 때 그 소식이 오기 전에 넘어간다
	await page.waitForTimeout(AUTO - 700);
	for (const window of [first, second]) {
		await window.keyboard.press('z');
		await expect(window.locator('.ph-presenter-zoom')).toHaveText('확대 취소');
	}
	await second.keyboard.press('Escape');
	await expect(second.locator('.ph-presenter-zoom')).toHaveText('확대');
	await page.waitForTimeout(AUTO + 500);
	await stop(page, 2);
	await expect(first.locator('.ph-presenter-zoom')).toHaveText('확대 취소');
	await first.keyboard.press('Escape');
	await stop(page, 3);
});

/** 발표자 창에서 고르기 시작해 네모를 끄는 데까지 한다. 손은 떼지 않는다 */
async function hold(presenter: Page): Promise<void> {
	await presenter.keyboard.press('z');
	const { x, y, width, height } = await boxOf(presenter.locator('.ph-zoom-layer'));
	await presenter.mouse.move(x + width * 0.1, y + height * 0.1);
	await presenter.mouse.down();
	await presenter.mouse.move(x + width * 0.3, y + height * 0.35, { steps: 4 });
	await expect(presenter.locator('.ph-zoom-box')).toBeVisible();
}

test('발표자 창에서 네모를 끄는 동안 다른 곳에서 확대했다 되돌리면, 손을 떼도 확대가 되살아나지 않는다', async ({ page }) => {
	await open(page, 1, '4');
	const first = await desk(page, '4', DESK);
	const second = await desk(page, '4', DESK);
	for (const other of [second, page]) {
		await hold(first);
		await other.keyboard.press('z');
		if (other === page) await page.mouse.click(720, 450);
		else await other.locator('.ph-zoom-layer').click();
		await expect(first.locator('.ph-presenter-zoom')).toHaveText('200% 원래 크기');
		// 끌던 네모가 아니라 청중이 보는 영역을 두른다
		expect((await boxOf(first.locator('.ph-zoom-box'))).width).toBeCloseTo((await boxOf(first.locator('.ph-zoom-layer'))).width / 2, -1);
		await other.keyboard.press('Escape');
		await expect(first.locator('.ph-presenter-zoom')).toHaveText('확대');
		await expect(first.locator('.ph-zoom-box')).toBeHidden();
		await first.mouse.up();
		await page.waitForTimeout(300);
		expect(await zoomed(page)).toBeNull();
		await expect(first.locator('.ph-presenter-zoom')).toHaveText('확대');
	}
});

test('발표자 창에서 처음 고르는 중에 청중 화면에서 요청 칸을 열면 고르기가 끝나고, 손을 떼도 요청 칸이 남는다', async ({ page }) => {
	await open(page, 1, '5', DESK, 'auto');
	const presenter = await desk(page, '5', DESK, 'auto');
	await hold(presenter);
	await page.keyboard.press('r');
	await expect(page.locator('.ph-pointing')).toBeVisible();
	await expect(presenter.locator('.ph-presenter-zoom')).toHaveText('확대');
	await expect(presenter.locator('.ph-zoom-box')).toBeHidden();
	await presenter.mouse.up();
	await page.waitForTimeout(300);
	await expect(page.locator('.ph-pointing')).toBeVisible();
	expect(await zoomed(page)).toBeNull();
	// 그 뒤에 새로 고르면 확대가 그림을 받는다
	await presenter.keyboard.press('z');
	await presenter.locator('.ph-zoom-layer').click();
	await expect.poll(() => zoomed(page)).toBe('on');
	await expect(page.locator('.ph-pointing')).toBeHidden();
});

test('발표자 창에서 끌던 손을 떼도 그사이 청중 화면에 연 요청 칸이 닫히지 않는다', async ({ page }) => {
	await open(page, 1, '2');
	const presenter = await desk(page, '2', DESK);
	await page.keyboard.press('z');
	await page.mouse.click(720, 450);
	await expect(presenter.locator('.ph-zoom-box')).toBeVisible();
	const layer = await boxOf(presenter.locator('.ph-zoom-layer'));
	const [x, y] = [layer.x + layer.width / 2, layer.y + layer.height / 2];
	await presenter.mouse.move(x, y);
	await presenter.mouse.down();
	await presenter.mouse.move(x + 35, y);
	await page.keyboard.press('r');
	await expect(page.locator('.ph-pointing')).toBeVisible();
	await expect(presenter.locator('.ph-zoom-box')).toBeHidden();
	await presenter.mouse.up();
	await page.waitForTimeout(300);
	await expect(page.locator('.ph-pointing')).toBeVisible();
	expect(await zoomed(page)).toBeNull();
});

test('발표자 창의 안내는 슬라이드 밖에 있고, 휴대폰의 확대 단추는 누를 높이가 44px 이상이다', async ({ browser }) => {
	const context = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
	try {
		const page = await context.newPage();
		await open(page, 1, '3', PHONE);
		const presenter = await desk(page, '3', PHONE);
		const button = presenter.locator('.ph-presenter-zoom');
		const tip = presenter.locator('.ph-zoom-tip');
		/** 단추 가운데를 세로로 훑어, 실제로 그 단추가 받는 높이 */
		const reach = (): Promise<number> => button.evaluate((el) => {
			const { x, y, width, height } = el.getBoundingClientRect();
			let hits = 0;
			for (let at = Math.floor(y) - 20; at < y + height + 20; at++) if (document.elementFromPoint(x + width / 2, at)?.closest('button') === el) hits++;
			return hits;
		});
		for (const layout of ['cue', 'pair']) {
			await presenter.goto(`${hub.url}/decks/zoom/presenter?layout=${layout}#presenter&s=${'3'.repeat(32)}`);
			await expect(presenter.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', TIME);
			for (const size of [PHONE, { width: 320, height: 700 }, DESK]) {
				await presenter.setViewportSize(size);
				const phone = size !== DESK;
				await expect(presenter.locator('main[data-wide]')).toHaveCount(phone ? 0 : 1);
				if (phone) expect(await reach(), `${layout} ${size.width}`).toBeGreaterThanOrEqual(44);
				await button.click();
				await expect(tip).toHaveText('확대할 곳을 누르거나 끌어서 고르세요');
				if (phone) expect(await reach(), `${layout} ${size.width} 고르는 중`).toBeGreaterThanOrEqual(44);
				const [words, slide] = [await boxOf(tip), await boxOf(presenter.locator('.ph-presenter-now .ph-presenter-frame'))];
				expect(words.y + words.height, `${layout} ${size.width} 안내`).toBeLessThanOrEqual(slide.y);
				expect(await inside(presenter, tip)).toBe(true);
				await button.click();
				await expect(tip).toBeHidden();
			}
		}

		// 가장 좁은 청중 화면에서도 배율과 되돌리는 단추가 다 보인다
		await page.bringToFront();
		await page.setViewportSize({ width: 320, height: 700 });
		await page.keyboard.press('z');
		await page.touchscreen.tap(160, 350);
		await expect(back(page)).toHaveAttribute('data-shown');
		for (const target of [back(page), page.locator('.ph-zoom-scale')]) expect(await inside(page, target)).toBe(true);
	} finally {
		await context.close();
	}
});

test('좁은 청중 화면에서 확대한 동안 주소를 복사하면 결과가 되돌리는 단추와 겹치지 않는다', async ({ browser }) => {
	const context = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
	try {
		const page = await context.newPage();
		await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } }));
		await open(page, 1, '6', { width: 320, height: 700 });
		await page.keyboard.press('z');
		await page.touchscreen.tap(160, 350);
		await page.locator('.ph-slide-reference').tap();
		const note = page.locator('.ph-control-note');
		await expect(note).toHaveText('2번 슬라이드의 주소를 복사했습니다');
		for (const width of [320, 360, 361, 390]) {
			await page.setViewportSize({ width, height: 700 });
			const [a, b] = [await boxOf(note), await boxOf(back(page))];
			const apart = a.y + a.height <= b.y || b.y + b.height <= a.y || a.x + a.width <= b.x || b.x + b.width <= a.x;
			expect([width, apart, await inside(page, note)]).toEqual([width, true, true]);
		}
	} finally {
		await context.close();
	}
});

test('내보낸 파일에서 자동 넘김 도중에 확대하면 멈췄다가 남은 시간을 잇고, 직접 넘기면 원래 크기다', async ({ page }) => {
	const work = await tempDir('ph-zoom-');
	try {
		const baked = await bake(work.dir, 'auto', 'inline', content.root);
		await page.setViewportSize(DESK);
		const checked = await offline(page, baked);
		await page.keyboard.press('ArrowRight');
		await stop(page, 1);
		await page.keyboard.press('ArrowRight');
		await stop(page, 2);
		const arrived = Date.now();
		await page.waitForTimeout(1200);
		await page.keyboard.press('z');
		const held = Date.now() - arrived;
		await page.mouse.click(720, 450);
		await page.waitForTimeout(AUTO);
		await stop(page, 2);
		expect(await zoomed(page)).toBe('on');
		const resumed = Date.now();
		await page.keyboard.press('z');
		expect(await zoomed(page)).toBeNull();
		await stop(page, 3);
		const total = held + Date.now() - resumed;
		expect(total).toBeGreaterThan(AUTO - 300);
		expect(total).toBeLessThan(AUTO + 1000);

		// 스스로 넘어가지 않는 자리는 확대했다 되돌려도 멈춰 있다
		await page.keyboard.press('z');
		await page.mouse.click(720, 450);
		await page.keyboard.press('Escape');
		await page.waitForTimeout(AUTO + 500);
		await stop(page, 3);

		// 자동 넘김을 세던 자리에서 확대한 채 직접 넘긴다
		await page.keyboard.press('ArrowLeft');
		await stop(page, 2);
		const whole = await placed(page);
		await page.keyboard.press('z');
		await page.mouse.click(720, 450);
		await page.keyboard.press('ArrowRight');
		await stop(page, 3);
		expect(await zoomed(page)).toBeNull();
		await page.keyboard.press('ArrowRight');
		await stop(page, 4);
		await ready(page);
		expect(await placed(page)).toEqual(whole);
		checked();
	} finally {
		await work.cleanup();
	}
});

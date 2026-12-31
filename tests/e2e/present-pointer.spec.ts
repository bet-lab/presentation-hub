import { expect, test, type Locator, type Page } from '@playwright/test';
import { ready } from '../helpers/baked-deck.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

const DESK = { width: 1440, height: 900 };
let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;

test.describe.configure({ timeout: 120_000 });
test.beforeAll(async () => {
	content = await copyExampleContent();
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
	const check = async () => {
		const [x, y] = await point(stage(page), 0.35, 0.6);
		const [a, b] = await point(dot(page));
		expect(Math.hypot(x - a, y - b)).toBeLessThan(3);
	};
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
	await desk.keyboard.press('l');
	await expect(layer(desk)).toHaveAttribute('data-tool', 'laser');
	await desk.mouse.move(...await point(now(desk), 0.7));
	await expect(dot(page)).toBeVisible();
	await desk.close();
	await expect(dot(page)).toBeHidden();
});

import { expect, test } from '@playwright/test';
import { closeAllHubs, startHub, type Hub } from '../helpers/hub.ts';

let hub: Hub;

test.beforeAll(async () => {
	hub = await startHub();
});

// 띄우다 제한 시간에 걸려 hub 를 받지 못했어도 그 허브를 닫는다
test.afterAll(() => closeAllHubs());

test('home page names the hub', async ({ page }) => {
	await page.goto(hub.url);
	await expect(page).toHaveTitle('발표 허브');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('발표 허브');
});

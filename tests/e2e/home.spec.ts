import { expect, test } from '@playwright/test';
import { startHub, type Hub } from '../helpers/hub.ts';

let hub: Hub;

test.beforeAll(async () => {
	hub = await startHub();
});

test.afterAll(async () => {
	await hub.close();
});

test('home page names the hub', async ({ page }) => {
	await page.goto(hub.url);
	await expect(page).toHaveTitle('발표 허브');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('발표 허브');
});

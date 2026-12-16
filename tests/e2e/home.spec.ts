import { expect, test } from '@playwright/test';

test('루트 주소는 덱 목록으로 보내고, 덱 목록은 200 으로 열리며 h1 이 덱 이다', async ({ page }) => {
	const response = await page.goto('/');
	expect(response?.status()).toBe(200);
	expect(new URL(page.url()).pathname).toBe('/decks/');
	await expect(page.locator('h1')).toHaveText('덱');
});

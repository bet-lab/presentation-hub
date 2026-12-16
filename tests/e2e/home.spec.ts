import { expect, test } from '@playwright/test';

test('뿌리 주소는 덱 목록으로 보내고, 덱 목록은 200 으로 열리며 h1 이 덱 이다', async ({ page }) => {
	const response = await page.goto('/');
	expect(response?.status()).toBe(200);
	expect(new URL(page.url()).pathname).toBe('/decks');
	expect(response?.request().redirectedFrom()?.url()).toMatch(/\/$/);
	await expect(page.locator('h1')).toHaveText('덱');
});

test('뿌리 주소의 첫 답은 307 이고 덱 목록을 가리킨다', async ({ request }) => {
	const response = await request.get('/', { maxRedirects: 0 });
	expect(response.status()).toBe(307);
	expect(response.headers()['location']).toBe('/decks/');
});

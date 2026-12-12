import { expect, test } from '@playwright/test';

test('홈 화면은 200 으로 열리고 h1 이 Presentation Hub 다', async ({ page }) => {
	const response = await page.goto('/');
	expect(response?.status()).toBe(200);
	await expect(page.locator('h1')).toHaveText('Presentation Hub');
});

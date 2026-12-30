import { expect, type Page } from '@playwright/test';

/** 실제 키를 누른 뒤 두 창이 브라우저에 넘긴 기본 동작을 확인한다. */
export async function checkPresentKeys(stage: Page, presenter: Page): Promise<void> {
	const address = stage.url();
	for (const page of [presenter, stage]) {
		await page.bringToFront();
		await page.evaluate(() => {
			window.addEventListener('keydown', (e) => {
				if (e.code === 'F5') document.body.dataset.prevented = String(e.defaultPrevented);
			});
		});
		await page.keyboard.press('F5');
		await expect(page.locator('body')).toHaveAttribute('data-prevented', 'true');
		await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(page === stage);
		expect(await page.evaluate(() => [{ ctrlKey: true }, { metaKey: true }].every((modifier) =>
			document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', cancelable: true, ...modifier }))
		))).toBe(true);
	}
	await stage.keyboard.press('F5');
	expect(await stage.evaluate(() => document.fullscreenElement !== null)).toBe(true);
	await expect(stage).toHaveURL(address);
	await expect(presenter.locator('.ph-presenter')).toHaveAttribute('data-link', 'linked');
}

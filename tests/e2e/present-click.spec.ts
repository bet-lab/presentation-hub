import { expect, test } from '@playwright/test';
import type { DeckWindow } from '../../src/slices/stage/index.ts';

// 발표 화면을 마우스 왼쪽으로 누르면 다음으로 간다. 단추와 끌기는 넘기지 않는다. 자세한 갈림은 단위 시험(present-click)이 본다.

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

test('마우스로 누르면 한 자리씩 넘어가고, 끌거나 화면의 단추를 누르면 그대로다', async ({ page }) => {
	await page.goto('/decks/demo/present');
	await page.evaluate(() => window.__deck.ready());
	await expect(page).toHaveURL(/&at=0$/);
	await page.mouse.click(400, 300);
	await expect(page).toHaveURL(/&at=1$/);
	await page.evaluate(() => window.__deck.ready());

	await page.mouse.move(300, 300);
	await page.mouse.down();
	await page.mouse.move(500, 320, { steps: 5 });
	await page.mouse.up();
	const [presenter] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: /발표자 보기/ }).click()]);
	await presenter.close();
	await expect(page).toHaveURL(/&at=1$/);

	// 가린 화면은 걷기만 한다
	await page.keyboard.press('b');
	await page.mouse.click(400, 300);
	await expect(page).toHaveURL(/&at=1$/);
	await page.mouse.click(400, 300);
	await expect(page).toHaveURL(/&at=2$/);
});

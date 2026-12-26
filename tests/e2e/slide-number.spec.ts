import { expect, test } from '@playwright/test';
import type { DeckWindow } from '../../src/slices/stage/index.ts';

// 숫자를 누르고 Enter 를 누르면 그 번호의 슬라이드로 간다. 예제 덱(demo)의 정지 자리 아홉은 1·1·1·1·2·3·4·4·4번 슬라이드다.

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

test('발표 화면과 발표자 보기에서 번호를 누르고 Enter 를 누르면 두 창이 그 슬라이드의 도착 화면에 선다', async ({ page }) => {
	await page.goto('/decks/demo/present');
	await page.evaluate(() => window.__deck.ready());
	await page.keyboard.type('4');
	await expect(page).toHaveURL(/&at=0$/);
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/&at=6$/);

	const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	const place = presenter.locator('.ph-presenter-place-now');
	const status = presenter.getByRole('status');
	await expect(place).toHaveText('4');
	await presenter.keyboard.type('12');
	await expect(status).toHaveText('12번 슬라이드는 없습니다. 모두 4장입니다');
	await expect(status).toBeEmpty();
	await presenter.keyboard.type('2');
	await expect(status).toHaveText('2번 슬라이드로 가려면 Enter를 누르세요');
	await presenter.keyboard.press('Enter');
	await expect(place).toHaveText('2');
	await expect(status).toBeEmpty();
	await expect(page).toHaveURL(/&at=4$/);
});

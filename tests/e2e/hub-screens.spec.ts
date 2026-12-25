import { expect, test } from '@playwright/test';

// 여러 허브 화면이 함께 지키는 것. 공유 허브(예제 내용)를 읽기만 한다.

const SCREENS = ['/decks', '/scenes', '/library', '/assets', '/themes', '/requests'];

test('화면마다 1단계 제목은 머리줄의 하나뿐이다', async ({ page }) => {
	for (const path of SCREENS) {
		await page.goto(path);
		await expect(page.getByRole('status').first()).toBeAttached();
		await expect(page.getByRole('heading', { level: 1 }), path).toHaveCount(1);
	}
});

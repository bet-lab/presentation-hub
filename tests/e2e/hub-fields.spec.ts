import { expect, test, type Locator } from '@playwright/test';
import { hydrated } from '../helpers/hub-screen.ts';

// 허브 화면의 입력 칸. 공유 허브는 읽기 전용이라 검색 칸은 쓸 수 있고 테마의 메모 칸은 꺼져 있다.

/** 칸의 바탕과 본문의 바탕 */
const surface = (field: Locator) => field.evaluate((el) => ({
	field: getComputedStyle(el).backgroundColor, page: getComputedStyle(document.body).backgroundColor
}));

for (const colorScheme of ['light', 'dark'] as const) {
	test(`쓸 수 있는 칸은 본문과 같은 면이고 꺼진 칸만 회색이다 (${colorScheme})`, async ({ page }) => {
		await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
		await page.goto('/requests');
		await hydrated(page);
		const search = await surface(page.getByRole('searchbox', { name: '요청 검색' }));
		expect(search.field).toBe(search.page);

		await page.goto('/themes');
		await hydrated(page);
		const note = page.getByRole('textbox', { name: '메모' });
		await expect(note).toBeDisabled();
		const off = await surface(note);
		expect(off.field).not.toBe(off.page);
	});
}

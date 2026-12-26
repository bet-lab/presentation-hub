import { expect, test, type Locator, type Page } from '@playwright/test';
import { hydrated } from '../helpers/hub-screen.ts';
import { unfoldReview } from '../helpers/theme-e2e.ts';

// 허브 화면의 입력 칸. 공유 허브는 읽기 전용이라 검색 칸은 쓸 수 있고 테마의 메모 칸은 꺼져 있다.

/** 테두리와 바탕을 가진 검색 칸 */
const searchField = (page: Page) => page.locator('[data-slot="input-group"]').filter({ has: page.getByRole('searchbox', { name: '요청 검색' }) });
/** 칸의 바탕과 본문의 바탕 */
const surface = (field: Locator) => field.evaluate((el) => ({
	field: getComputedStyle(el).backgroundColor, page: getComputedStyle(document.body).backgroundColor
}));

for (const colorScheme of ['light', 'dark'] as const) {
	test(`쓸 수 있는 칸은 본문과 같은 면이고 꺼진 칸만 회색이다 (${colorScheme})`, async ({ page }) => {
		await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
		await page.goto('/requests');
		await hydrated(page);
		const search = await surface(searchField(page));
		expect(search.field).toBe(search.page);

		await page.goto('/themes');
		await hydrated(page);
		await unfoldReview(page);
		const note = page.getByRole('textbox', { name: '메모' });
		await expect(note).toBeDisabled();
		const off = await surface(note);
		expect(off.field).not.toBe(off.page);
	});
}

test('고르기 칸은 화면이 달라도 입력 칸과 높이, 테두리, 바탕이 같다', async ({ page }) => {
	await page.goto('/requests');
	const field = searchField(page);
	await expect(field).toBeVisible();
	const shape = (el: Element) => {
		const style = getComputedStyle(el);
		return { height: el.getBoundingClientRect().height, border: style.borderTopColor, radius: style.borderRadius, background: style.backgroundColor };
	};
	const expected = await field.evaluate(shape);
	for (const [path, name] of [['/library', '태그'], ['/themes', '비교할 덱'], ['/themes', '정지 자리 선택']] as const) {
		await page.goto(path);
		const select = page.getByRole('combobox', { name });
		await expect(select).toBeEnabled();
		expect(await select.evaluate(shape), path + ' ' + name).toEqual(expected);
	}
});

// 화면은 떴지만 코드가 아직 실리지 않았을 때 누른 틀의 단추. 코드 파일의 응답을 붙들어 그 사이를 만든다.
import { expect, test, type Page } from '@playwright/test';
import { hydrated, hydratedNarrow } from '../helpers/hub-screen.ts';

const palette = (page: Page) => page.getByRole('dialog', { name: '명령 팔레트' });
const find = (page: Page) => page.locator('[data-shell-item="find"]');

/** 첫 그림만 보이고 단추는 듣지 않는 화면을 연다. 돌려준 함수를 부르면 코드가 실린다 */
async function openEarly(page: Page, path: string): Promise<() => void> {
	const gate = Promise.withResolvers<void>();
	await page.route('**/_app/immutable/**/*.js', async (route) => {
		await gate.promise;
		await route.continue();
	});
	await page.goto(path, { waitUntil: 'commit' });
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('슬라이드');
	return gate.resolve;
}

test('코드가 실리기 전에 누른 찾기는 실린 뒤 한 번 열리고, 다른 화면으로 옮겨도 다시 열리지 않는다', async ({ page }) => {
	const load = await openEarly(page, '/scenes');
	await find(page).click();
	await expect(palette(page)).toHaveCount(0);
	load();
	await expect(palette(page).getByRole('combobox')).toBeFocused({ timeout: 45_000 });
	await page.keyboard.press('Escape');
	await expect(palette(page)).toHaveCount(0);
	await page.locator('a[data-shell-item="themes"]').click();
	await expect(page).toHaveURL((url) => url.pathname === '/themes');
	await expect(palette(page)).toHaveCount(0);
});

test('작업 공간 메뉴와 밝기 단추도 이어지고, 누른 뒤 다른 곳을 눌렀거나 키를 쳤으면 하지 않는다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, colorScheme: 'dark' });
	try {
		const menu = await context.newPage();
		let load = await openEarly(menu, '/scenes');
		await menu.getByTestId('workspace-menu').click();
		load();
		await expect(menu.getByRole('menuitem', { name: '새 실험' })).toBeVisible({ timeout: 45_000 });

		const mode = await context.newPage();
		load = await openEarly(mode, '/scenes');
		await mode.locator('[data-shell-item="mode"]').click();
		load();
		await hydrated(mode);
		await expect(mode.locator('html')).not.toHaveClass(/\bdark\b/);

		for (const next of [(page: Page) => page.getByRole('heading', { level: 1 }).click(), (page: Page) => page.keyboard.press('Shift')]) {
			const page = await context.newPage();
			load = await openEarly(page, '/scenes');
			await find(page).click();
			await next(page);
			load();
			await hydrated(page);
			await expect(palette(page)).toHaveCount(0);
		}
	} finally {
		await context.close();
	}
});

test('휴대폰에서 코드가 실리기 전에 누른 사이드바 단추는 실린 뒤 시트를 연다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
	try {
		const page = await context.newPage();
		const load = await openEarly(page, '/scenes');
		await page.locator('header').getByRole('button', { name: /^사이드바/ }).tap();
		load();
		await hydratedNarrow(page);
		await expect(page.getByRole('dialog', { name: '사이드바' })).toBeVisible();
	} finally {
		await context.close();
	}
});

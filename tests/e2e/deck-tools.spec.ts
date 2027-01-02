import { expect, test } from '@playwright/test';
import { test as writable } from './editor-list-fixture.ts';

test('카드와 표는 메뉴 앞에 복제와 내보내기를 두고, 좁으면 메뉴에서 쓴다', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/decks');
	for (const form of ['deck-card', 'deck-row']) {
		if (form === 'deck-row') await page.getByRole('radio', { name: '표로 보기' }).click();
		const item = page.locator(`[data-testid="${form}"][data-deck-id="demo"]`);
		const menu = item.locator('[data-deck-menu]');
		const buttons = menu.locator('..').getByRole('button');
		await expect(buttons.nth(0)).toHaveAccessibleName(/ 복제$/);
		await expect(buttons.nth(1)).toHaveAccessibleName(/ 내보내기$/);
		await expect(buttons.nth(2)).toHaveAccessibleName(/ 메뉴$/);
		await expect(buttons.first()).toHaveAccessibleDescription('현재 이 목록에서 덱을 만들 수 없습니다.');
		await expect(buttons.first()).toBeDisabled();
		await buttons.first().hover();
		await expect(buttons.first()).toHaveAttribute('title', '복제 · 현재 이 목록에서 덱을 만들 수 없습니다.');
		await menu.click();
		const duplicate = page.getByRole('menuitem', { name: '복제' });
		await expect(duplicate).toBeDisabled();
		await duplicate.hover();
		await expect(duplicate).toHaveAttribute('title', '현재 이 목록에서 덱을 만들 수 없습니다.');
		await expect(duplicate).toHaveAccessibleDescription('현재 이 목록에서 덱을 만들 수 없습니다.');
		await page.keyboard.press('Escape');
		await buttons.nth(1).click();
		await expect(page.getByRole('dialog', { name: /내보내기/ })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(buttons.nth(1)).toBeFocused();
		for (const width of [1100, 390, 1440]) {
			await page.setViewportSize({ width, height: 844 });
			await expect(menu).toBeInViewport();
			if (form === 'deck-row' && width === 390) await expect(buttons).toHaveCount(1);
			else await expect(buttons).toHaveCount(3);
			await expect.poll(() => item.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
		}
	}
});

writable('쓸 수 있는 덱은 복제 단추에서 창을 열고 닫으면 그 단추로 돌아온다', async ({ page, site }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(site.url + '/decks');
	const copy = page.getByRole('button', { name: '책 복제', exact: true });
	// 목록을 읽는 동안에는 자리만 보인다
	await expect(copy).toBeEnabled({ timeout: 30_000 });
	await copy.click();
	const dialog = page.getByRole('dialog', { name: '덱 복제' });
	await expect(dialog).toBeVisible();
	await expect(dialog).toContainText('「책」');
	await dialog.getByRole('button', { name: '취소' }).click();
	await expect(copy).toBeFocused();
});

import { expect } from '@playwright/test';
import { button, test } from './editor-list-fixture.ts';
import { hydrated } from '../helpers/hub-screen.ts';

// 명령 팔레트의 「동작」. 저장할 수 있는 허브에서 다른 화면에 있다가 새 덱 창을 연다. 작업 공간의 동작은 workspaces.spec.ts 가 본다.
test('팔레트의 새 덱은 어느 화면에서나 덱 목록의 새 덱 창을 열고, 주소에 표시를 남기지 않는다', async ({ page, site }) => {
	const palette = page.getByRole('dialog', { name: '명령 팔레트' });
	const dialog = page.getByRole('dialog', { name: '새 덱을 어떻게 시작할까요?' });
	const search = palette.getByRole('combobox');
	await page.goto(site.url + '/scenes');
	await hydrated(page);
	await page.keyboard.press('ControlOrMeta+k');
	await expect(search).toBeFocused();
	await page.keyboard.type('새 덱');
	await expect(palette.getByRole('option', { name: '새 덱' })).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(dialog.getByRole('button', { name: '에이전트용 요청문 만들기' })).toBeFocused({ timeout: 45_000 });
	await expect(page).toHaveURL(site.url + '/decks');
	await page.keyboard.press('Escape');
	await expect(button(page, '새 덱')).toBeFocused();

	// 이미 덱 목록에 있으면 보던 꼴과 거르개를 지킨다
	await page.goto(site.url + '/decks?view=table&q=book');
	await hydrated(page);
	await page.keyboard.press('ControlOrMeta+k');
	await expect(search).toBeFocused();
	await page.keyboard.type('덱 만들기');
	await page.keyboard.press('Enter');
	await expect(dialog).toBeVisible({ timeout: 45_000 });
	await expect(page).toHaveURL(site.url + '/decks?view=table&q=book');

	// 덱 목록 아래에 있는 화면에서는 목록으로 옮겨 가 연다. 뒤로 가면 보던 화면이다
	for (const [path, body] of [['/decks/book/edit', '[data-editor-list]'], ['/decks/finals', '[data-testid=final-list]']]) {
		await page.goto(site.url + path);
		await hydrated(page);
		await page.keyboard.press('ControlOrMeta+k');
		await expect(search).toBeFocused();
		await page.keyboard.type('새 덱');
		await expect(palette.getByRole('option', { name: '새 덱' })).toHaveAttribute('aria-selected', 'true');
		await page.keyboard.press('Enter');
		await expect(dialog.getByRole('button', { name: '에이전트용 요청문 만들기' })).toBeFocused({ timeout: 45_000 });
		await expect(page).toHaveURL(site.url + '/decks');
		await page.keyboard.press('Escape');
		await expect(dialog).toHaveCount(0);
		await page.goBack();
		await expect(page).toHaveURL((url) => url.pathname === path);
		// 주소와 제목이 먼저 바뀌고 본문은 자료를 받은 뒤에 열린다. 받는 도중에 다음 주소로 가면 화면이 이 주소를 다시 열어 그 이동을 끊는다
		await expect(page.locator(body)).toBeVisible({ timeout: 45_000 });
	}

	await page.keyboard.press('ControlOrMeta+k');
	await expect(search).toBeFocused();
	await page.keyboard.type('최종본');
	await palette.getByRole('option', { name: '최종본 목록' }).click();
	await expect(page).toHaveURL(site.url + '/decks/finals');
});

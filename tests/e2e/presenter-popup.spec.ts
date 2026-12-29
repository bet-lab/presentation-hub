import { expect } from '@playwright/test';
import { tag, test } from '../helpers/editor-save.ts';

test('한 화면에서 발표 사본의 노트를 저장한 뒤 P를 눌러도 다음 초안을 그대로 편집한다', async ({ page, site }) => {
	test.setTimeout(150_000);
	// 원문과 일치하는 발표 사본이므로 첫 노트부터 저장할 수 있다.
	const response = await page.request.post(site.url + '/api/decks/demo/present', {
		headers: { origin: site.url, 'if-match': tag(site.original) }, data: site.original
	});
	expect(response.status()).toBe(201);
	const { copy } = await response.json();
	await page.goto(site.url + '/decks/demo/present?copy=' + copy);
	await page.evaluate(() => window.__deck.ready());
	const [view] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	const edit = view.getByRole('button', { name: '노트 편집' });
	const note = view.getByRole('textbox', { name: '슬라이드 노트' });
	await expect(view).toHaveURL(/\?copy=/);
	await edit.click();
	await note.fill('첫 저장');
	await view.getByRole('button', { name: '저장', exact: true }).click();
	await expect(view.locator('.ph-presenter-note')).toHaveText('첫 저장', { timeout: 60_000 });
	await expect(view).not.toHaveURL(/copy=/);
	await expect(page).toHaveURL(/\?copy=/);

	await edit.click();
	await note.fill('두 번째 초안');
	const original = await view.evaluateHandle(() => document);
	const dialogs: string[] = [];
	view.on('dialog', async (dialog) => {
		dialogs.push(dialog.type());
		await dialog.accept();
	});
	await page.bringToFront();
	await page.keyboard.press('p');
	await view.keyboard.type('!');
	expect(dialogs).toEqual([]);
	expect(page.context().pages()).toHaveLength(2);
	expect(await original.evaluate((before) => before === document)).toBe(true);
	await expect(note).toHaveValue('두 번째 초안!');
});

/** 추가·삭제되는 내용 테마가 지금 편집 중인 대상을 바꾸지 않도록 한다. */
import { cp, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { copyExampleContent } from '../helpers/build.ts';
import { startHub } from '../helpers/hub.ts';
import { choose, NIGHT, PAPER, review, row, unfoldReview, WAIT } from '../helpers/theme-e2e.ts';

test('자동 선택에 새 후보가 끼어도 메모와 초점이 남고, 명시한 선택·삭제·뒤로가기를 따른다', async ({ page }) => {
	test.setTimeout(120_000);
	const data = await copyExampleContent();
	const { root } = data;
	const hub = await startHub({ content: root }).catch(async (error: unknown) => {
		await data.cleanup();
		throw error;
	});
	try {
		const writes: string[] = [];
		page.on('request', (request) => { if (request.method() === 'PUT') writes.push(request.url()); });
		// 감시 빌드는 실제 예제 사본을 쓴다. 목록에서 메모 입력만 열고 저장 요청이 없었는지 본다.
		await page.route(hub.url + '/api/themes', async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...await response.json(), writable: true } });
		});
		await page.goto(hub.url + '/themes');
		await unfoldReview(page);
		const note = review(page).getByRole('textbox', { name: '메모' });
		await expect(note).toBeEditable({ timeout: WAIT });
		await expect(choose(page, PAPER)).toHaveAttribute('aria-pressed', 'true');
		await expect(page).toHaveURL(hub.url + '/themes');
		const length = await page.evaluate(() => history.length);
		await note.fill('메모 편집 중');
		await note.press('Shift+ArrowLeft');
		const selection = () => note.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd, el.selectionDirection]);
		const range = await selection();
		const temporary = join(root, 'next');
		const added = join(root, 'themes/zz-new');
		await cp(join(root, 'themes', PAPER), temporary, { recursive: true });
		for (const name of ['theme.css', 'theme.json', 'tokens.ts']) {
			const path = join(temporary, name);
			const text = (await readFile(path, 'utf8')).replaceAll(PAPER, 'zz-new').replaceAll('종이 색인', '새 후보');
			await writeFile(path, text);
		}
		await rename(temporary, added);
		await expect(row(page, 'zz-new')).toBeVisible({ timeout: WAIT });
		await expect(page).toHaveURL((url) => url.searchParams.get('theme') === PAPER);
		await expect(note).toBeFocused();
		await expect(note).toHaveValue('메모 편집 중');
		expect(await selection()).toEqual(range);
		await choose(page, 'zz-new').click();
		await expect(review(page, 'zz-new')).toBeVisible();
		await rename(added, temporary);
		await expect(row(page, 'zz-new')).toHaveCount(0, { timeout: WAIT });
		await expect(page).toHaveURL((url) => url.searchParams.get('theme') === PAPER);
		await expect(note).toHaveValue('메모 편집 중');
		await choose(page, NIGHT).click();
		await expect(review(page, NIGHT)).toBeVisible();
		await rename(temporary, added);
		await expect(row(page, 'zz-new')).toBeVisible({ timeout: WAIT });
		await expect(choose(page, NIGHT)).toHaveAttribute('aria-pressed', 'true');
		expect(await page.evaluate(() => history.length)).toBe(length);
		await page.goto(hub.url + '/themes');
		await expect(review(page, 'zz-new')).toBeVisible({ timeout: WAIT });
		await page.goBack();
		await expect(choose(page, NIGHT)).toHaveAttribute('aria-pressed', 'true', { timeout: WAIT });
		expect(writes).toEqual([]);
	} finally {
		await hub.close();
		await data.cleanup();
	}
});

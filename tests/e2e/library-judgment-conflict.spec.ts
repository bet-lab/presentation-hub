/** 두 방향 모두 허용하는 까닭도 사용자가 고른 방향에만 들어가야 한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { button, judgment, SITE, test } from '../helpers/library-e2e.ts';

test('내 초안 저장으로 반대 판정을 바꾸면 남은 까닭을 확인한 뒤 별도로 저장한다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const { repo } = library;
	const file = 'library/items/' + SITE + '.json';
	const path = join(repo.root, file);
	const item = JSON.parse(await readFile(path, 'utf8'));
	await writeFile(path, JSON.stringify({ ...item, marks: { like: true } }));
	const book = join(repo.root, 'library/reasons.json');
	const reasons = JSON.parse(await readFile(book, 'utf8'));
	await writeFile(book, JSON.stringify({ ...reasons, dislike: [...reasons.dislike, '여백'] }));
	await repo.git('commit', '-qam', '양쪽 판정에서 여백을 고를 수 있는 자료');
	const hub = await library.start();
	const address = hub.url + '/library?item=' + SITE;
	const url = hub.url + '/api/library/items/' + SITE;
	const panel = judgment(page);
	const reason = button(panel, '여백');
	const choose = button(panel, '내 초안 저장');
	const save = button(panel, '판정 저장');
	const writes: string[] = [];
	page.on('request', (request) => {
		if (request.url() === url && request.method() === 'PUT') writes.push(request.headers()['if-match']);
	});
	await page.goto(address);
	await reason.click();

	const other = await page.context().newPage();
	await other.goto(address);
	const theirs = judgment(other);
	await button(theirs, '싫어요').click();
	await button(theirs, '즐겨찾기').click();
	await theirs.getByRole('textbox', { name: '메모' }).fill('다른 탭의 메모');
	await button(theirs, '판정 저장').click();
	await expect(choose).toHaveAccessibleDescription(/먼저.*좋아요.*여백.*초안/, { timeout: 60_000 });
	await expect(panel.getByRole('alert')).toContainText('다른 탭의 메모');
	expect(writes).toEqual([]);

	const before = await page.request.get(url);
	await choose.press('Enter');
	await expect(save).toHaveAccessibleDescription(/좋아요.*여백.*초안.*판정 저장/, { timeout: 60_000 });
	await expect(save).toBeEnabled();
	await expect(reason).toHaveAttribute('aria-pressed', 'true');
	await expect(panel.getByText('저장됨', { exact: true })).toHaveCount(0);
	const middle = await page.request.get(url);
	expect(await middle.json()).toMatchObject({ favorite: true, marks: { like: true, reasons: [], note: '다른 탭의 메모' } });
	expect(writes).toEqual([before.headers().etag]);

	await save.press('Enter');
	await expect(panel.getByText('저장됨', { exact: true })).toBeVisible({ timeout: 60_000 });
	expect(writes).toEqual([before.headers().etag, middle.headers().etag]);
	expect(writes[1]).not.toBe(writes[0]);
	const stored = await repo.git('show', 'HEAD:' + file);
	expect(JSON.parse(stored)).toMatchObject({ favorite: true, marks: { like: true, reasons: ['여백'], note: '다른 탭의 메모' } });
	expect(await (await page.request.get(url)).text()).toBe(stored);
	await expect(button(theirs, '좋아요')).toHaveAttribute('aria-pressed', 'true');
	await expect(button(theirs, '여백')).toHaveAttribute('aria-pressed', 'true');
});

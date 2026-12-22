/** 진술 수에 비례해 파일을 다시 읽지 않고, 처음 받은 태그로 그 파일만 고친다. */
import { createHash } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { button, test } from '../helpers/library-e2e.ts';

test('진술 40개를 더해도 목록으로 편집을 시작하고 저장한 파일만 개별 재조회한다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const { repo } = library;
	await unlink(join(repo.root, 'scenes/sample-card/preview.json'));
	const dir = join(repo.root, 'library/statements');
	const source = JSON.parse(await readFile(join(dir, 'image.json'), 'utf8'));
	const expected = [];
	for (let i = 0; i < 40; i++) {
		const id = 'sample-' + i;
		// 직렬화한 목록 본문과 다른 공백까지 포함한 파일 태그여야 한다.
		const bytes = '  ' + JSON.stringify({ ...source, id, text: '비교할 진술 ' + i }) + '\n\n';
		await writeFile(join(dir, id + '.json'), bytes);
		expected.push({ id, tag: '"' + createHash('sha256').update(bytes).digest('hex') + '"' });
	}
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '진술별 원문 태그 확인');
	const hub = await library.start();
	const api = hub.url + '/api/library';
	const target = api + '/statements/sample-39';
	const gets: string[] = [];
	page.on('request', (r) => {
		if (r.method() === 'GET' && r.url().startsWith(api + '/statements/')) gets.push(r.url());
	});
	const listing = page.waitForResponse((r) => r.url() === api && r.ok());
	await page.goto(hub.url + '/library');
	const row = page.getByRole('article', { name: /비교할 진술 39/ });
	await expect(button(row, '확인')).toBeEnabled();
	expect(gets).toEqual([]);
	const catalog = await listing;
	expect(catalog.headers()['cache-control']).toBe('no-store');
	expect((await catalog.json()).statementTags).toEqual(expect.arrayContaining(expected));
	const file = await page.request.get(target);
	expect(file.headers().etag).toBe(expected[39].tag);

	const put = page.waitForResponse((r) => r.url() === target && r.request().method() === 'PUT', { timeout: 60_000 });
	await button(row, '확인').click();
	const result = await put;
	expect(result.status()).toBe(204);
	expect(result.request().headers()['if-match']).toBe(expected[39].tag);
	await expect(row.getByText('저장됨', { exact: true })).toBeVisible({ timeout: 60_000 });
	expect(gets).toEqual([target]);
	const updated = await page.request.get(target);
	expect(updated.headers().etag).not.toBe(expected[39].tag);
	expect(await updated.json()).toMatchObject({ id: 'sample-39', state: 'confirmed' });
	const latest = await page.request.get(api);
	expect((await latest.json()).statementTags).toContainEqual({ id: 'sample-39', tag: updated.headers().etag });
});

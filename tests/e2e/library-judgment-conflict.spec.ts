/** 두 방향 모두 허용하는 까닭도 사용자가 고른 방향에만 들어가야 한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { button, detail, judgment, SITE, test, tile } from '../helpers/library-e2e.ts';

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
	const choose = button(panel, '내가 쓴 값 저장');
	const save = button(panel, '평가 저장');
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
	await button(theirs, '평가 저장').click();
	await expect(choose).toHaveAccessibleDescription(/먼저.*좋아요.*여백.*저장하지 않은 채/, { timeout: 60_000 });
	await expect(panel.getByRole('alert')).toContainText('다른 탭의 메모');
	expect(writes).toEqual([]);

	await page.bringToFront();
	const before = await page.request.get(url);
	await choose.press('Enter');
	await expect(save).toHaveAccessibleDescription(/좋아요.*여백.*아직 저장하지 않았습니다.*평가 저장/, { timeout: 60_000 });
	await expect(panel).toBeFocused();
	await expect(save).toBeEnabled();
	await expect(reason).toHaveAttribute('aria-pressed', 'true');
	await expect(panel.getByText('저장됨', { exact: true })).toHaveCount(0);
	const middle = await page.request.get(url);
	expect(await middle.json()).toMatchObject({ favorite: true, marks: { like: true, reasons: [], note: '다른 탭의 메모' } });
	expect(writes).toEqual([before.headers().etag]);

	await save.press('Enter');
	await expect(panel.getByText('저장됨', { exact: true })).toBeVisible({ timeout: 60_000 });
	await expect(panel).toBeFocused();
	expect(writes).toEqual([before.headers().etag, middle.headers().etag]);
	expect(writes[1]).not.toBe(writes[0]);
	const stored = await repo.git('show', 'HEAD:' + file);
	expect(JSON.parse(stored)).toMatchObject({ favorite: true, marks: { like: true, reasons: ['여백'], note: '다른 탭의 메모' } });
	expect(await (await page.request.get(url)).text()).toBe(stored);
	await expect(button(theirs, '좋아요')).toHaveAttribute('aria-pressed', 'true');
	await expect(button(theirs, '여백')).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Escape');
	await expect(detail(page)).toHaveCount(0);
	await expect(tile(page, SITE)).toBeFocused();
});

test('메모만 고치면 저장될 판정을 미리 보고, 충돌 중 서버가 거절해도 메모와 진단이 남는다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const hub = await library.start();
	const panel = judgment(page);
	const field = panel.getByRole('textbox', { name: '메모' });
	const url = hub.url + '/api/library/items/' + SITE;
	const entry = tile(page, SITE);
	await page.goto(hub.url + '/library');
	await entry.press('Enter');
	await expect(button(panel, '좋아요')).toBeEnabled({ timeout: 60_000 });
	await button(panel, '좋아요').press('Space');
	await button(panel, '평가 저장').press('Enter');
	await expect(panel.getByText('저장됨', { exact: true })).toBeVisible({ timeout: 60_000 });
	await expect(panel).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(entry).toBeFocused();
	await page.keyboard.press('Enter');
	await field.fill('처음 쓴 메모');
	await page.keyboard.press('Escape');
	await expect(field).toBeFocused();
	const latest = await page.request.get(url);
	const response = await page.request.put(url, {
		headers: { origin: hub.url, 'if-match': latest.headers().etag },
		data: { marks: { like: false }, favorite: true }
	});
	expect(response.status()).toBe(204);
	const choose = button(panel, '내가 쓴 값 저장');
	await expect(choose).toBeVisible({ timeout: 60_000 });
	await expect(field).toHaveValue('처음 쓴 메모');
	await expect(button(panel, '싫어요')).toHaveAttribute('aria-pressed', 'true');
	await expect(button(panel, '즐겨찾기')).toHaveAttribute('aria-pressed', 'true');
	await field.fill('수정한 메모');

	// 첫 요청의 까닭만 잘못된 입력으로 바꿔 실제 서버의 422와 충돌 안내를 함께 확인한다.
	let invalid = true;
	const release = Promise.withResolvers<void>();
	await page.route(url, async (route) => {
		if (route.request().method() !== 'PUT') return route.continue();
		if (invalid) {
			invalid = false;
			await route.continue({ postData: JSON.stringify({ marks: { reasons: ['여백'] } }) });
		} else {
			await release.promise;
			await route.continue();
		}
	});
	const rejection = page.waitForResponse((r) => r.url() === url && r.request().method() === 'PUT');
	await choose.press('Enter');
	expect((await rejection).status()).toBe(422);
	await expect(panel.getByRole('alert')).toContainText('참고 자료를 확인해 주세요.');
	await expect(panel.getByRole('alert')).toContainText('싫어요');
	await expect(field).toHaveValue('수정한 메모');
	const request = page.waitForRequest((r) => r.url() === url && r.method() === 'PUT');
	try {
		await choose.press('Enter');
		expect((await request).postDataJSON()).toEqual({ marks: { note: '수정한 메모' } });
		await entry.focus();
	} finally {
		release.resolve();
	}
	await expect(panel.getByText('저장됨', { exact: true })).toBeVisible({ timeout: 60_000 });
	await expect(entry).toBeFocused();
	expect(await (await page.request.get(url)).json()).toMatchObject({
		marks: { like: false, note: '수정한 메모', reasons: [] }, favorite: true
	});
});

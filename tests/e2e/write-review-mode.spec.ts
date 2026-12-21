import { chmod, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

const endpoint = '/api/hub/write-review';
const deckPath = 'decks/demo/deck.json';
const modePath = 'write-tests/mode.json';
const addedPath = 'write-tests/added.json';
const deletedPath = 'write-tests/deleted.json';
const modifiedPath = 'write-tests/modified.json';
const title = '실행 권한도 바꾼 덱';

async function readReview(request: APIRequestContext, url: string) {
	const response = await request.get(url + endpoint);
	expect(response.status()).toBe(200);
	const body = await response.json();
	return { body, tag: response.headers().etag };
}

const row = (page: Page, path: string) => page.getByRole('list', { name: '변경 파일', exact: true })
	.locator('details').filter({ hasText: path });

test('실제 라이브 GET과 화면에서 본문과 실행 권한을 대조하고 확인한 판을 커밋한다', async ({ page, request }, info) => {
	info.setTimeout(180_000);
	const repo = await contentRepo();
	let server: Hub | undefined;
	try {
		const file = (path: string) => join(repo.root, path);
		const put = (path: string, title: string) => writeFile(file(path), JSON.stringify({ title }));
		await mkdir(file('write-tests'));
		for (const path of [modePath, deletedPath, modifiedPath]) await put(path, '원래 값');
		await chmod(file(modePath), 0o755);
		await chmod(file(deletedPath), 0o755);
		await repo.git('config', 'user.name', 'hub-test');
		await repo.git('config', 'user.email', 'hub-test@example.invalid');
		await repo.git('add', 'write-tests');
		await repo.git('commit', '-qm', '검토 전');
		const head = (await repo.git('rev-parse', 'HEAD')).trim();
		const home = dirname(repo.root);
		server = await startHub({ content: repo.root, env: { HOME: home, XDG_CONFIG_HOME: home, HUB_TEST_WRITE_RESOURCES: '1' } });
		const url = server.url;
		await page.goto(url + '/decks');
		const original = JSON.parse(await readFile(file(deckPath), 'utf8'));
		const updated = JSON.stringify({ ...original, title });
		await writeFile(file(deckPath), updated);
		const text = await readReview(request, url);
		expect(text.body.changes).toEqual([{
			path: deckPath, kind: 'modified', before: JSON.stringify({ title: original.title }),
			after: JSON.stringify({ title }), modes: { before: '100644', after: '100644' }
		}]);

		await chmod(file(deckPath), 0o755);
		const mixed = await readReview(request, url);
		expect(mixed.tag).not.toBe(text.tag);
		expect(mixed.body.changes).toEqual([{
			...text.body.changes[0], modes: { before: '100644', after: '100755' }
		}]);
		const stale = await request.post(url + endpoint, {
			headers: { origin: url, 'if-match': text.tag }, data: { action: 'accept' }
		});
		expect(stale.status()).toBe(412);
		expect((await repo.git('rev-parse', 'HEAD')).trim()).toBe(head);

		await chmod(file(modePath), 0o644);
		await unlink(file(deletedPath));
		await put(addedPath, '추가한 파일');
		await chmod(file(addedPath), 0o755);
		await put(modifiedPath, '본문만 바꾼 파일');
		const current = await readReview(request, url);
		expect(current.body.changes).toHaveLength(5);
		expect(current.body.changes).toEqual(expect.arrayContaining([
			mixed.body.changes[0],
			expect.objectContaining({ path: modePath, kind: 'mode', modes: { before: '100755', after: '100644' } }),
			expect.objectContaining({ path: addedPath, kind: 'added', before: null, modes: { before: null, after: '100755' } }),
			expect.objectContaining({ path: deletedPath, kind: 'deleted', after: null, modes: { before: '100755', after: null } }),
			expect.objectContaining({ path: modifiedPath, kind: 'modified', modes: { before: '100644', after: '100644' } })
		]));

		await page.setViewportSize({ width: 390, height: 844 });
		await page.reload();
		await page.getByRole('button', { name: '변경 검토', exact: true }).click();
		await expect(row(page, deckPath).locator('summary')).toContainText('수정 · 실행 권한 변경');
		await expect(row(page, deckPath)).toContainText(title);
		await expect(row(page, deckPath).locator('dl > div').first()).toContainText('실행 권한 없음');
		await expect(row(page, deckPath).locator('dl > div').last()).toContainText('실행 권한 있음');
		await expect(row(page, modePath).locator('dl > div').first()).toContainText('실행 권한 있음');
		await expect(row(page, modePath).locator('dl > div').last()).toContainText('실행 권한 없음');
		await expect(row(page, addedPath).locator('dl > div').first()).toContainText('파일 없음');
		await expect(row(page, addedPath).locator('dl > div').last()).toContainText('실행 권한 있음');
		await expect(row(page, deletedPath).locator('dl > div').first()).toContainText('실행 권한 있음');
		await expect(row(page, deletedPath).locator('dl > div').last()).toContainText('파일 없음');
		await expect(row(page, modifiedPath)).not.toContainText('실행 권한');

		for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
			await page.setViewportSize(viewport);
			for (const colorScheme of ['light', 'dark'] as const) {
				await page.emulateMedia({ colorScheme });
				await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
				const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
				expect(overflow).toBe(0);
				const axe = await new AxeBuilder({ page }).include('section[id$="-files"]').options({ iframes: false }).analyze();
				const serious = axe.violations.filter(({ impact }) => impact === 'critical' || impact === 'serious');
				await info.attach(`axe-${viewport.width}-${colorScheme}.json`, {
					body: JSON.stringify(axe.violations), contentType: 'application/json'
				});
				expect(serious).toEqual([]);
			}
		}

		await page.getByRole('button', { name: '받아들이기', exact: true }).click();
		const confirmed = page.waitForResponse((response) => response.url() === url + endpoint && response.request().method() === 'POST');
		await page.getByRole('button', { name: '변경 받아들이기', exact: true }).click();
		const saved = await confirmed;
		expect(saved.status(), (await saved.text()) + server.output()).toBe(204);
		expect((await saved.request().allHeaders())['if-match']).toBe(current.tag);
		await expect(page.getByTestId('write-review-status')).toHaveCount(0);
		expect((await repo.git('rev-parse', 'HEAD^')).trim()).toBe(head);
		expect(await repo.git('show', 'HEAD:' + deckPath)).toBe(updated);
		expect(await repo.git('ls-tree', 'HEAD', deckPath)).toMatch(/^100755 /);
		expect(await repo.git('ls-tree', 'HEAD', addedPath)).toMatch(/^100755 /);
		expect(await repo.git('ls-tree', 'HEAD', modePath)).toMatch(/^100644 /);
		expect(await repo.git('ls-tree', 'HEAD', deletedPath)).toBe('');
		expect((await stat(file(deckPath))).mode & 0o100).toBe(0o100);
		expect(await repo.git('status', '--porcelain')).toBe('');
	} finally {
		await cleanAll([async () => { await server?.close(); }, repo.cleanup]);
	}
});

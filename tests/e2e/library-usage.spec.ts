import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import type { ContentRepo } from '../helpers/content-repo.ts';
import { button, clipboard, judgment, SET, SITE, tabTo, test, tile } from '../helpers/library-e2e.ts';
import { themeCss } from '../helpers/theme.ts';

const itemUsage = (page: Page) => page.getByRole('region', { name: '이 항목이 쓰인 곳' });
const setUsage = (page: Page) => page.getByRole('region', { name: '이 묶음이 쓰인 곳' });
const path = '/library?set=' + SET + '&item=' + SITE + '&member=2';

/** 합성 시험의 임시 리포에서만 예제 테마를 치우고, 작업 공간도 이 판에서 시작한다. */
async function isolateThemes({ root, git }: ContentRepo) {
	await rename(join(root, 'themes'), join(dirname(root), 'example-themes'));
	await git('add', '-u', '--', 'themes');
	await git('commit', '-qm', '합성 시험용으로 테마 목록을 비운다');
}

async function theme(root: string, id: string, name: string, sources: string[]) {
	const folder = join(root, 'themes', id);
	await mkdir(folder, { recursive: true });
	await writeFile(join(folder, 'theme.css'), themeCss(id));
	await writeFile(join(folder, 'theme.json'), JSON.stringify({
		v: 1, id, name, set: SET, status: 'candidate',
		sources: sources.map((item) => ({ item, took: '여백' })),
		reinterpret: [{ from: '여백', how: 'take', ours: '한 칸', why: '그림과 제목을 나눈다.' }]
	}));
}

async function accessibility(page: Page) {
	const result = await new AxeBuilder({ page }).options({ iframes: false }).analyze();
	expect(result.violations.filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
}

test('공개 예제의 두 테마가 같은 묶음과 항목을 쓰고 직접·경유 경로는 서로 다르다', async ({ page }) => {
	const copies = await clipboard(page);
	await page.goto(path);
	const usage = itemUsage(page);
	for (const region of [usage, setUsage(page)]) {
		await expect(region).toContainText('테마 2개 · 덱 0개');
		await expect(region.getByRole('listitem')).toHaveCount(2);
		for (const name of ['밤의 시야', '종이 색인']) {
			const row = region.getByRole('listitem').filter({ hasText: name });
			await expect(row).toContainText('사용 덱 없음');
			await expect(button(row, name + ' 테마 참조 복사')).toBeEnabled();
		}
	}
	const night = usage.getByRole('listitem').filter({ hasText: '밤의 시야' });
	await expect(night).toContainText('규칙 30의 비대칭무늬 경유');
	await expect(night).not.toContainText('직접');
	await expect(usage.getByRole('listitem').filter({ hasText: '종이 색인' }))
		.toContainText('직접 · 규칙 30의 비대칭무늬 경유');
	await button(usage, '밤의 시야 테마 참조 복사').click();
	await button(setUsage(page), '종이 색인 테마 참조 복사').click();
	await expect.poll(() => copies).toEqual(['theme:night-field', 'theme:paper-register']);
});

test('참고 사용처를 한 번씩 세고 테마 변경 알림 뒤에도 묶음 자리와 메모를 유지한다', async ({ library, page }) => {
	test.setTimeout(120_000);
	await isolateThemes(library.repo);
	const { root, git } = library.repo;
	await theme(root, 'ink', '먹', [SITE, 'taste-rule-30']);
	const deck = join(root, 'decks/demo/deck.json');
	await writeFile(deck, (await readFile(deck, 'utf8')).replace('"default"', '"ink"'));
	await git('add', '-A');
	await git('commit', '-qm', '출처와 덱');
	const hub = await library.start();
	const copies = await clipboard(page);
	await page.goto(hub.url + path);
	const usage = itemUsage(page);
	for (const region of [usage, setUsage(page)]) {
		await expect(region).toContainText('테마 1개 · 덱 1개');
		await expect(region.getByRole('listitem')).toHaveCount(1);
		await expect(region).toContainText('덱 · demo');
	}
	await expect(usage).toContainText('직접 · 규칙 30의 비대칭무늬 경유');
	await accessibility(page);
	const note = judgment(page).getByRole('textbox', { name: '메모' });
	await note.fill('아직 저장하지 않은 메모');
	const url = hub.url + '/api/themes/ink';
	const current = await page.request.get(url);
	const saved = await page.request.put(url, {
		headers: { origin: hub.url, 'if-match': current.headers().etag }, data: { status: 'retired' }
	});
	expect(saved.status(), await saved.text()).toBe(204);
	for (const region of [usage, setUsage(page)]) await expect(region).toContainText('은퇴');
	await expect(note).toHaveValue('아직 저장하지 않은 메모');
	await expect(note).toBeFocused();
	await expect(page).toHaveURL(hub.url + path);
	await tabTo(page, button(usage, '먹 테마 참조 복사'), 12, true);
	await page.keyboard.press('Enter');
	await expect.poll(() => copies).toEqual(['theme:ink']);
	await page.keyboard.press('Escape');
	await expect(tile(page, SITE)).toBeFocused();
	await tile(page, SITE).press('Enter');
	await expect(note).toHaveValue('아직 저장하지 않은 메모');
});

test('좁은 화면의 작업 공간에서 정상 경유와 오류 위치를 함께 읽고 라이브의 빈 목록과 구별한다', async ({ library, page }) => {
	test.setTimeout(120_000);
	await isolateThemes(library.repo);
	const workspace = await library.repo.addWorktree('draft', 'draft');
	await theme(workspace, 'night', '밤', ['taste-rule-30']);
	await theme(workspace, 'bad', '낮', ['site-missing']);
	const hub = await library.start();
	await page.setViewportSize({ width: 390, height: 844 });
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.goto(hub.url + path);
	for (const region of [itemUsage(page), setUsage(page)]) await expect(region).toContainText('아직 쓰인 곳이 없습니다.');
	await page.goto(hub.url + '/w/draft/library?set=' + SET);
	await tile(page, SITE).click();
	const usage = itemUsage(page);
	await expect(usage).toContainText('규칙 30의 비대칭무늬 경유');
	await expect(usage).not.toContainText('직접');
	await expect(usage).toContainText('사용 덱 없음');
	await expect(setUsage(page)).toContainText('테마 1개 · 덱 0개');
	await expect(judgment(page).getByRole('textbox', { name: '메모' })).toBeDisabled();
	await usage.locator('summary').click();
	await expect(usage.getByText(/themes\/bad\/theme.json#/)).toBeVisible();
	await expect(button(usage, '밤 테마 참조 복사')).toBeEnabled();
	expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
	await accessibility(page);
});

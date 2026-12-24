/** 덱 목록에서 지운 덱이 커밋과 화면에서 함께 사라지고, 되돌리면 바이트 그대로 돌아오는지 확인한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page, type Route } from '@playwright/test';
import { article, book, button, first, open, saved, test } from './editor-list-fixture.ts';
import { deckMenu, deckMenuItem } from '../helpers/deck-menu.ts';

const WAIT = { timeout: 45_000 };
// 삭제와 되돌리기도 저장처럼 후보를 빌드해 남은 덱의 모든 장면을 그려 본다.
const LANDED = { timeout: 90_000 };
const DECK_API = /\/api\/decks\/[^/]+$/;

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(240_000);

const deck = (page: Page, id: string) => page.locator('[data-deck-id="' + id + '"]').first();
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });

async function list(page: Page, url: string) {
	await page.goto(url + '/decks');
	await expect(deck(page, 'book')).toBeVisible(WAIT);
	await expect(button(page, '새 덱')).toBeEnabled(WAIT);
}

async function remove(page: Page, title: string) {
	await (await deckMenuItem(page, title, '삭제')).click();
}

/** 삭제 요청만 붙들어 서버의 답이 오기 전 화면을 본다. 답을 정하면 붙든 요청에 모두 적용한다. */
async function hold(page: Page, answer: (route: Route) => Promise<void>) {
	const { promise, resolve: release } = Promise.withResolvers<void>();
	const seen: string[] = [];
	await page.route(DECK_API, async (route) => {
		if (route.request().method() !== 'DELETE') return route.fallback();
		seen.push(new URL(route.request().url()).pathname);
		await promise;
		await answer(route);
	});
	return { seen, release };
}

test('지우면 답을 기다리지 않고 카드가 빠지고, 되돌리면 같은 바이트로 돌아온다', async ({ page, site }) => {
	const before = await site.git('ls-tree', '-r', 'HEAD', 'decks/book');
	const held = await hold(page, (route) => route.continue());
	await list(page, site.url);
	await remove(page, '책');
	await expect(deck(page, 'book')).toHaveCount(0);
	await expect(toast(page, '「책」 덱을 지우는 중입니다')).toBeVisible();
	await expect(deckMenu(page, '글')).toBeFocused();
	await expect.poll(() => held.seen, WAIT).toEqual(['/api/decks/book']);

	// 지우는 중에 온 목록이 그 덱을 다시 보이지 않는다.
	const other = join((await site.git('rev-parse', '--show-toplevel')).trim(), 'decks/article/deck.json');
	await writeFile(other, (await readFile(other, 'utf8')).replace('"title": "글"', '"title": "고친 글"'));
	await site.git('commit', '-qam', '글의 제목');
	await expect(deck(page, 'article')).toContainText('고친 글', LANDED);
	await expect(deck(page, 'book')).toHaveCount(0);

	held.release();
	await expect(toast(page, '「책」 덱을 지웠습니다')).toBeVisible(LANDED);
	await expect(toast(page, '지우는 중')).toHaveCount(0);
	expect(await site.git('ls-tree', '-r', 'HEAD', 'decks/book')).toBe('');
	expect(await site.git('log', '-1', '--format=%s')).not.toContain('글의 제목');
	await expect(deck(page, 'book')).toHaveCount(0);

	await button(page, '되돌리기').click();
	await expect(deck(page, 'book')).toBeVisible(LANDED);
	// 목록은 커밋을 보고 먼저 바뀔 수 있다. 작업 폴더와 인덱스는 답이 온 뒤에 견준다.
	await expect(toast(page, '되돌리는 중')).toHaveCount(0, LANDED);
	expect(await site.git('ls-tree', '-r', 'HEAD', 'decks/book')).toBe(before);
	expect(await site.git('show', 'HEAD:decks/article/deck.json')).toContain('고친 글');
	expect(await site.git('status', '--porcelain')).toBe('');
	await page.reload();
	await expect(deck(page, 'book')).toBeVisible(WAIT);
});

test('거절되면 까닭을 알리고 줄이 돌아오며, 답이 끊기면 다시 보내지 않고 목록을 읽어 실제 결과를 보인다', async ({ page, site }) => {
	const reason = '덱 폴더에 허브가 모르는 파일이 있어 지우지 않았습니다: draft.txt';
	const refused = await hold(page, (route) => route.fulfill({ status: 409, json: { message: reason } }));
	await list(page, site.url);
	await page.getByRole('radio', { name: '표로 보기' }).click();
	const row = page.locator('[data-testid="deck-row"][data-deck-id="book"]');
	await expect(row).toBeVisible();
	await remove(page, '책');
	await expect(row).toHaveCount(0);
	refused.release();
	await expect(toast(page, reason)).toBeVisible();
	await expect(row).toBeVisible();
	await expect(toast(page, '지우는 중')).toHaveCount(0);

	// 서버는 지웠지만 답이 화면에 닿지 않는다.
	await page.unroute(DECK_API);
	const lost = await hold(page, async (route) => {
		await route.fetch({ timeout: LANDED.timeout });
		await route.abort('connectionreset');
	});
	lost.release();
	await remove(page, '책');
	await expect(toast(page, '덱이 지워졌는지 확인하지 못했습니다. 목록을 확인해 주세요.')).toBeVisible(LANDED);
	expect(await site.git('ls-tree', '-r', 'HEAD', 'decks/book')).toBe('');
	await expect(row).toHaveCount(0);
	expect(lost.seen).toEqual(['/api/decks/book']);
});

test('지운 덱을 연 편집기는 저장을 멈추고 알리며, 되돌아오면 그동안의 편집을 이어 저장한다', async ({ page, site, context }) => {
	const editor = await context.newPage();
	const puts: string[] = [];
	editor.on('request', (request) => { if (request.method() === 'PUT') puts.push(request.url()); });
	await open(editor, site, article);
	await page.bringToFront();
	await list(page, site.url);
	await remove(page, '글');
	await expect(toast(page, '「글」 덱을 지웠습니다')).toBeVisible(LANDED);

	await editor.bringToFront();
	const banner = editor.locator('[data-save-banner]');
	await expect(banner).toContainText('덱이 지워졌습니다. 되돌리면 이어서 편집할 수 있습니다.', WAIT);
	await expect(banner.getByRole('button', { name: '덮어쓰기' })).toHaveCount(0);
	await editor.getByRole('radio', { name: '덱 설정' }).click();
	const title = editor.getByRole('textbox', { name: '덱 제목' });
	await title.fill('이어 쓴 글');
	await title.press('Enter');
	await expect(editor.locator('[data-save-status]')).toHaveAttribute('data-pending', '1');
	await expect(editor.locator('[data-save-status]')).toHaveText('저장 못 함');
	// 편집을 모아 보내는 시간이 지나도 없는 덱에 저장하지 않는다.
	await editor.waitForTimeout(1500);
	expect(puts).toEqual([]);

	await page.bringToFront();
	await button(page, '되돌리기').click();
	await expect(deck(page, 'article')).toBeVisible(LANDED);
	await editor.bringToFront();
	await expect(banner).toHaveCount(0, WAIT);
	await saved(editor, site, { ...article, title: '이어 쓴 글', segments: [{ ...first, id: 'opening', seed: 44, props: { title: '글의 시작' } }] });
	expect(puts).toHaveLength(1);
});

test('키보드로 메뉴를 열어 지우면 다음 카드, 앞 카드, 새 덱 단추의 차례로 초점이 옮겨 간다', async ({ page, site }) => {
	const held = await hold(page, (route) => route.abort());
	await list(page, site.url);
	const ids = await page.locator('[data-deck-menu]').evaluateAll((all) => all.map((one) => one.getAttribute('data-deck-menu')));
	const [front, back] = ids.map((id) => id === book.id ? book.title : article.title);
	const removal = page.getByRole('menuitem', { name: '삭제', exact: true });

	await deckMenu(page, back).press('Enter');
	await expect(removal).toBeEnabled();
	await page.keyboard.press('Escape');
	await expect(deckMenu(page, back)).toBeFocused();

	await page.keyboard.press('Enter');
	await expect(page.getByRole('menuitem', { name: '복제', exact: true })).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(removal).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(deckMenu(page, back)).toHaveCount(0);
	await expect(deckMenu(page, front)).toBeFocused();

	await page.keyboard.press('Enter');
	await expect(page.getByRole('menuitem', { name: '복제', exact: true })).toBeFocused();
	await page.keyboard.press('End');
	await expect(removal).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.locator('[data-deck-menu]')).toHaveCount(0);
	await expect(button(page, '새 덱')).toBeFocused();
	held.release();
	await expect(page.locator('[data-deck-menu]')).toHaveCount(2, WAIT);
});

test.describe('휴대폰 폭', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

	test('메뉴와 항목은 44px 이상이고 터치로 지운 덱을 되돌린다', async ({ page, site }) => {
		await list(page, site.url);
		expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
		const menu = deckMenu(page, '책');
		await menu.scrollIntoViewIfNeeded();
		await menu.tap();
		const items = page.getByRole('menuitem');
		await expect(items).toHaveCount(2);
		await expect(items.last()).toBeEnabled(WAIT);
		await expect.poll(async () => {
			const boxes = await Promise.all([menu, items.first(), items.last()].map((one) => one.boundingBox()));
			return boxes.every((box) => box && box.width >= 44 && box.height >= 44);
		}).toBe(true);
		expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
		await items.last().tap();
		await expect(deck(page, 'book')).toHaveCount(0);
		await expect(toast(page, '「책」 덱을 지웠습니다')).toBeVisible(LANDED);
		const undo = button(page, '되돌리기');
		expect((await undo.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		await undo.tap();
		await expect(deck(page, 'book')).toBeVisible(LANDED);
	});
});

/** 덱 목록에서 지운 덱이 커밋과 화면에서 함께 사라지고, 되돌리면 바이트 그대로 돌아오는지 확인한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { expect, type Page, type Route } from '@playwright/test';
import { article, book, button, first, format, open, saved, test } from './editor-list-fixture.ts';
import { deckMenu, deckMenuItem, pressDeckMenu } from '../helpers/deck-menu.ts';

const WAIT = { timeout: 45_000 };
// 삭제와 되돌리기도 저장처럼 후보를 빌드해 남은 덱의 모든 장면을 그려 본다.
const LANDED = { timeout: 90_000 };
const DECK_API = /\/api\/decks\/[^/]+$/;

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(240_000);

const deck = (page: Page, id: string) => page.locator('[data-deck-id="' + id + '"]').first();
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });

const removedRow = (page: Page, id: string) => page.getByTestId('removed-decks').locator('[data-removed-deck="' + id + '"]');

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

/** 덱 다섯을 보이고, 삭제와 되돌리기에는 곧바로 성공으로 답한다. 알림의 자리와 시간만 보는 시험이 쓴다. */
async function five(page: Page, url: string) {
	const titles = ['하나', '둘', '셋', '넷', '다섯'];
	const gone = new Set<string>();
	const restored: string[] = [];
	await page.route('**/decks.json', async (route) => {
		const response = await route.fetch();
		const index = await response.json();
		const decks = titles.map((title, i) => ({ ...index.decks[0], id: 'deck-' + (i + 1), title })).filter(({ id }) => !gone.has(id));
		await route.fulfill({ response, json: { ...index, decks } });
	});
	await page.route(DECK_API, async (route) => {
		const id = new URL(route.request().url()).pathname.split('/').at(-1) ?? '';
		if (route.request().method() === 'DELETE') {
			gone.add(id);
			return route.fulfill({ json: { commit: 'c'.repeat(40) } });
		}
		if (route.request().method() !== 'POST') return route.fallback();
		gone.delete(id);
		restored.push(id);
		return route.fulfill({ status: 201, headers: { etag: '"' + 'a'.repeat(64) + '"' } });
	});
	await page.goto(url + '/decks');
	await expect(deck(page, 'deck-1')).toBeVisible(WAIT);
	await expect(button(page, '새 덱')).toBeEnabled(WAIT);
	return { titles, restored };
}

/** 다섯을 이어서 지우고 알림을 펼쳐, 맨 처음 지운 덱을 되돌린다. */
async function undoFirst(page: Page, url: string, use: 'hover' | 'tap') {
	const { titles, restored } = await five(page, url);
	for (const title of titles) {
		if (use === 'hover') await remove(page, title);
		else {
			// 마우스로 누르면 남은 포인터의 자리 때문에 뒤이은 터치가 알림을 펼치지 못한다. 휴대폰처럼 터치만 쓴다.
			await deckMenu(page, title).tap();
			// 앞서 뜬 알림이 메뉴의 아래 항목과 겹친다. 메뉴가 위에 있어야 이 항목을 보고 누른다.
			await page.getByRole('menuitem', { name: '삭제', exact: true }).tap({ timeout: 15_000 });
		}
		await expect(toast(page, `「${title}」 덱을 삭제했습니다`)).toHaveCount(1);
	}
	const toasts = titles.map((title) => toast(page, `「${title}」 덱을 삭제했습니다`));
	await toasts[4][use]();
	const { height } = page.viewportSize() ?? { height: 0 };
	await expect.poll(async () => {
		const boxes = await Promise.all(toasts.map((one) => one.getByRole('button', { name: '되돌리기' }).boundingBox()));
		// 먼저 지운 덱의 단추가 위에 있고, 겹치거나 화면 밖으로 나가지 않는다.
		return boxes.every((box, i) => box && box.y >= 0 && box.y + box.height <= (boxes[i + 1]?.y ?? height));
	}).toBe(true);
	await toasts[0].getByRole('button', { name: '되돌리기' })[use === 'tap' ? 'tap' : 'click']();
	await expect(deck(page, 'deck-1')).toBeVisible(WAIT);
	expect(restored).toEqual(['deck-1']);
	await expect(page.locator('[data-deck-menu]')).toHaveCount(1);
}

test('지우면 답을 기다리지 않고 카드가 빠지고, 되돌리면 같은 바이트로 돌아온다', async ({ page, site }) => {
	const before = await site.git('ls-tree', '-r', 'HEAD', 'decks/book');
	const held = await hold(page, (route) => route.continue());
	await list(page, site.url);
	await remove(page, '책');
	await expect(deck(page, 'book')).toHaveCount(0);
	await expect(toast(page, '「책」 덱을 삭제하는 중입니다')).toBeVisible();
	await expect(deckMenu(page, '차례')).toBeFocused();
	await expect.poll(() => held.seen, WAIT).toEqual(['/api/decks/book']);

	// 지우는 중에 온 목록이 그 덱을 다시 보이지 않는다. 서버가 덱 파일만 지운 순간의 목록에는 읽지 못한 덱으로 실린다.
	await page.route('**/decks.json', async (route) => {
		const response = await route.fetch();
		const index = await response.json();
		const errors = [{ rule: 'deck-not-found', path: '', message: '덱 파일이 없습니다.' }];
		await route.fulfill({ response, json: {
			...index, decks: index.decks.filter(({ id }: { id: string }) => id !== 'book'), unreadable: [{ id: 'book', errors }]
		} });
	});
	const other = join((await site.git('rev-parse', '--show-toplevel')).trim(), 'decks/article/deck.json');
	await writeFile(other, (await readFile(other, 'utf8')).replace('"title": "글"', '"title": "고친 글"'));
	await site.git('commit', '-qam', '글의 제목');
	await expect(deck(page, 'article')).toContainText('고친 글', LANDED);
	await expect(deck(page, 'book')).toHaveCount(0);
	await expect(page.getByText('덱 2개', { exact: true })).toBeVisible();

	await page.unroute('**/decks.json');
	held.release();
	await expect(toast(page, '「책」 덱을 삭제했습니다')).toBeVisible(LANDED);
	await expect(toast(page, '삭제하는 중')).toHaveCount(0);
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

test('거절되면 까닭을 알리고 줄이 돌아오며, 답이 끊기면 다시 보내지 않고 목록을 읽어 되찾을 곳을 알린다', async ({ page, site }) => {
	const reason = '덱 폴더에 허브가 모르는 파일이 있어 삭제하지 않았습니다: draft.txt';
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
	await expect(toast(page, '삭제하는 중')).toHaveCount(0);

	// 서버는 지웠지만 답이 화면에 닿지 않는다.
	await page.unroute(DECK_API);
	const lost = await hold(page, async (route) => {
		await route.fetch({ timeout: LANDED.timeout });
		await route.abort('connectionreset');
	});
	lost.release();
	await remove(page, '책');
	const notice = toast(page, '「책」 덱이 목록에 없습니다. 삭제됐으면 ‘최근 삭제한 덱’에서 복원할 수 있습니다.');
	await expect(notice).toBeVisible(LANDED);
	expect(await site.git('ls-tree', '-r', 'HEAD', 'decks/book')).toBe('');
	await expect(row).toHaveCount(0);
	expect(lost.seen).toEqual(['/api/decks/book']);
	// 누가 지웠는지 모르므로 이 탭의 되돌리기로 등록하지 않는다.
	await expect(page.getByRole('button', { name: /^최근 삭제 \d/ })).toHaveCount(0);
	// 다른 화면으로 옮긴 뒤에 눌러도 덱 목록에서 창이 열린다.
	await page.getByRole('link', { name: '슬라이드 보기', exact: true }).click();
	await page.waitForURL('**/slides*');
	await notice.getByRole('button', { name: '최근 삭제한 덱' }).click();
	await page.waitForURL('**/decks*');
	await expect(removedRow(page, 'book')).toContainText('책');
	await removedRow(page, 'book').getByRole('button', { name: '책 복원' }).click();
	await expect(toast(page, '「책」 덱을 되돌렸습니다')).toBeVisible(LANDED);
	await expect(deck(page, 'book')).toBeVisible(LANDED);
});

test('새로고침한 뒤나 다른 탭에서도 지운 덱을 되찾고, 이름이 겹치면 덮지 않는다', async ({ page, site, context }) => {
	const before = await site.git('ls-tree', '-r', 'HEAD', 'decks/book');
	await list(page, site.url);
	await button(page, '최근 삭제한 덱').click();
	await expect(page.getByTestId('removed-decks')).toContainText('삭제한 덱이 없습니다.');
	await page.keyboard.press('Escape');
	await expect(button(page, '최근 삭제한 덱')).toBeFocused();
	await remove(page, '책');
	await expect(toast(page, '「책」 덱을 삭제했습니다')).toBeVisible(LANDED);
	await page.reload();
	await expect(deck(page, 'article')).toBeVisible(WAIT);

	// 다른 탭이 창을 연 채로 있는 동안 여기서 되찾으면, 그 줄은 저절로 빠진다.
	const other = await context.newPage();
	await other.goto(site.url + '/decks');
	await expect(button(other, '새 덱')).toBeEnabled(WAIT);
	await button(other, '최근 삭제한 덱').click();
	await expect(removedRow(other, 'book')).toBeVisible();
	await page.bringToFront();
	await button(page, '최근 삭제한 덱').click();
	await removedRow(page, 'book').getByRole('button', { name: '책 복원' }).click();
	await expect(toast(page, '「책」 덱을 되돌렸습니다')).toBeVisible(LANDED);
	await expect(deck(page, 'book')).toBeVisible(LANDED);
	expect(await site.git('ls-tree', '-r', 'HEAD', 'decks/book')).toBe(before);
	await expect(removedRow(other, 'book')).toHaveCount(0, LANDED);

	// 낡은 목록을 들고 있어도, 되살려 고친 뒤 다시 지운 덱의 앞선 판을 되돌리지 않는다.
	await remove(page, '책');
	await expect(toast(page, '「책」 덱을 삭제했습니다')).toBeVisible(LANDED);
	await expect(removedRow(other, 'book')).toBeVisible(LANDED);
	await other.route('**/api/removed-decks', (route) => route.abort());
	await button(page, '최근 삭제한 덱').click();
	await removedRow(page, 'book').getByRole('button', { name: '책 복원' }).click();
	await expect(deck(page, 'book')).toBeVisible(LANDED);
	const tag = (await fetch(site.url + '/api/decks/book')).headers.get('etag') ?? '';
	const edited = await fetch(site.url + '/api/decks/book', {
		method: 'PUT', body: format({ ...book, title: '고친 책' }), headers: { origin: site.url, 'content-type': 'application/json', 'if-match': tag }
	});
	expect(edited.status).toBe(204);
	await expect(deck(page, 'book')).toContainText('고친 책', LANDED);
	await remove(page, '고친 책');
	await expect(toast(page, '「고친 책」 덱을 삭제했습니다')).toBeVisible(LANDED);
	await other.bringToFront();
	await removedRow(other, 'book').getByRole('button', { name: '책 복원', exact: true }).click();
	const changed = toast(other, '「책」: 그 사이 삭제 기록이 바뀌어 되돌리지 않았습니다.');
	await expect(changed).toBeVisible(LANDED);
	expect(await site.git('ls-tree', '-r', 'HEAD', 'decks/book')).toBe('');
	await other.unroute('**/api/removed-decks');
	await changed.getByRole('button', { name: '최근 삭제한 덱' }).click();
	await expect(removedRow(other, 'book')).toContainText('고친 책');

	// 연 창이 낡은 사이에 같은 이름의 덱이 생겨도 덮지 않는다.
	await other.route('**/api/removed-decks', (route) => route.abort());
	const made = await fetch(site.url + '/api/decks/book', {
		method: 'POST', body: JSON.stringify({ deck: { ...book, title: '새 책' } }),
		headers: { origin: site.url, 'content-type': 'application/json', 'if-none-match': '*' }
	});
	expect(made.status).toBe(201);
	await removedRow(other, 'book').getByRole('button', { name: '고친 책 복원', exact: true }).click();
	await expect(toast(other, '「고친 책」: 같은 이름의 덱이 있어 되돌리지 못했습니다.')).toBeVisible(LANDED);
	expect(JSON.parse(await site.git('show', 'HEAD:decks/book/deck.json')).title).toBe('새 책');
});

test('지우기 전에 다른 탭이 저장한 덱은 지우지 않고, 새 목록으로 본 판은 지운다', async ({ page, site }) => {
	const asked: string[] = [];
	page.on('request', (request) => { if (DECK_API.test(request.url())) asked.push(request.method()); });
	await list(page, site.url);
	const address = site.url + '/api/decks/book';
	const edited = JSON.stringify({ ...book, title: '고친 책' }, null, 2) + '\n';
	const etag = (await fetch(address)).headers.get('etag') ?? '';
	const saving = fetch(address, {
		method: 'PUT', body: edited, headers: { origin: site.url, 'content-type': 'application/json', 'if-match': etag }
	});
	// 저장이 쓰기 차례를 잡으면 같은 덱을 읽는 요청이 기다린다.
	await expect.poll(() => Promise.race([
		fetch(address, { method: 'HEAD' }).then(() => '읽음'), pause(300, '기다림')
	]), { ...WAIT, intervals: [20] }).toBe('기다림');
	await remove(page, '책');
	await expect(deck(page, 'book')).toHaveCount(0);
	await expect(toast(page, '「책」: 그 사이 덱이 바뀌었습니다. 목록을 확인하고 다시 삭제해 주세요.')).toBeVisible(LANDED);
	expect((await saving).status).toBe(204);
	await expect(deck(page, 'book')).toContainText('고친 책');
	expect(await site.git('show', 'HEAD:decks/book/deck.json')).toBe(edited);
	expect(asked).toEqual(['DELETE']);

	await remove(page, '고친 책');
	await expect(toast(page, '「고친 책」 덱을 삭제했습니다')).toBeVisible(LANDED);
	expect(await site.git('ls-tree', '-r', 'HEAD', 'decks/book')).toBe('');
});

test('지운 덱을 연 편집기는 저장을 멈추고 알리며, 되돌아오면 그동안의 편집을 이어 저장한다', async ({ page, site, context }) => {
	const editor = await context.newPage();
	const puts: string[] = [];
	editor.on('request', (request) => { if (request.method() === 'PUT') puts.push(request.url()); });
	await open(editor, site, article);
	await page.bringToFront();
	await list(page, site.url);
	await remove(page, '글');
	await expect(toast(page, '「글」 덱을 삭제했습니다')).toBeVisible(LANDED);

	await editor.bringToFront();
	const banner = editor.locator('[data-save-banner]');
	await expect(banner).toContainText('덱이 삭제됐습니다. 되돌리면 이어서 편집할 수 있습니다.', WAIT);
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
	const names = await page.locator('[data-deck-menu]').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')));
	expect(names).toEqual(['글 메뉴', '책 메뉴', '차례 메뉴']);
	const removal = page.getByRole('menuitem', { name: '삭제', exact: true });

	await pressDeckMenu(page, '책');
	await expect(removal).toBeEnabled();
	await page.keyboard.press('Escape');
	await expect(deckMenu(page, '책')).toBeFocused();

	// 가운데 덱을 지우면 다음 덱, 마지막 덱을 지우면 앞 덱, 하나 남은 덱을 지우면 새 덱 단추다.
	for (const [title, next] of [['책', '차례'], ['차례', '글'], ['글', null]] as const) {
		await page.keyboard.press('Enter');
		await expect(page.getByRole('menuitem', { name: '복제', exact: true })).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(page.getByRole('menuitem', { name: '덱 제목 변경', exact: true })).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(page.getByRole('menuitem', { name: '최종본으로 보관…', exact: true })).toBeFocused();
		await page.keyboard.press('ArrowDown');
		for (const name of ['내보내기…', '파일 이름 바꾸기…', '에이전트용 주소 복사']) {
			await expect(page.getByRole('menuitem', { name, exact: true })).toBeFocused();
			await page.keyboard.press('ArrowDown');
		}
		await expect(removal).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(deckMenu(page, title)).toHaveCount(0);
		await expect(next ? deckMenu(page, next) : button(page, '새 덱')).toBeFocused();
	}
	held.release();
	await expect(page.locator('[data-deck-menu]')).toHaveCount(3, WAIT);
});

test('덱 다섯을 이어서 지워도 알림을 펼치면 맨 처음 덱까지 되돌릴 수 있다', async ({ page, site }) => {
	await undoFirst(page, site.url, 'hover');
});

test('다른 탭을 보는 동안에는 되돌릴 시간이 흐르지 않는다', async ({ page, site }) => {
	await page.clock.install();
	await five(page, site.url);
	await remove(page, '하나');
	const notice = toast(page, '「하나」 덱을 삭제했습니다');
	await expect(notice).toBeVisible();
	const hide = (hidden: boolean) => page.evaluate((value) => {
		Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
		document.dispatchEvent(new Event('visibilitychange'));
	}, hidden);
	await hide(true);
	await page.clock.fastForward(60_000);
	// 시간이 다 된 알림도 걷히는 움직임 동안에는 보인다. 그 움직임이 끝날 때까지 더 보낸다.
	await page.clock.runFor(2_000);
	await expect(notice).toBeVisible();
	await hide(false);
	await page.clock.fastForward(31_000);
	await expect(notice).toHaveCount(0);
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
		await expect(items).toHaveText(['복제', '덱 제목 변경', '최종본으로 보관…', '내보내기…', '파일 이름 바꾸기…', '에이전트용 주소 복사', '삭제']);
		await expect(items.last()).toBeEnabled(WAIT);
		await expect.poll(async () => {
			const boxes = await Promise.all([menu, ...await items.all()].map((one) => one.boundingBox()));
			return boxes.every((box) => box && box.width >= 44 && box.height >= 44);
		}).toBe(true);
		expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
		await items.last().tap();
		await expect(deck(page, 'book')).toHaveCount(0);
		await expect(toast(page, '「책」 덱을 삭제했습니다')).toBeVisible(LANDED);
		const undo = button(page, '되돌리기');
		expect((await undo.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		await undo.tap();
		await expect(deck(page, 'book')).toBeVisible(LANDED);
	});

	test('최근 삭제한 덱의 이름과 창, 긴 명령이 폭 안에 들고 누르는 곳은 44px 이상이다', async ({ page, context, site }) => {
		const title = '축열조를 이용한 건물 냉난방 부하 이동과 전력 수요 관리 사례를 모두 모은 발표';
		await page.route('**/api/removed-decks', (route) => route.fulfill({ json: {
			decks: [{ id: 'storage', title, at: 0, by: '가람', commit: 'c'.repeat(40), why: null }, { id: 'mixed', title: '섞인 덱', at: 0, by: null, commit: 'd'.repeat(40), why: 'mixed' },
				// 덱 id는 폴더 이름이라 255자까지다.
				{ id: 'x'.repeat(255), title: '이름이 긴 덱', at: 0, by: null, commit: 'e'.repeat(40), why: 'left' }], since: 0, shallow: false
		} }));
		expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
		await list(page, site.url);
		const opener = button(page, '최근 삭제한 덱');
		const label = opener.getByText('최근 삭제한 덱');
		const tools = page.getByTestId('deck-toolbar').getByRole('button');
		const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		for (const width of [320, 390]) {
			await page.setViewportSize({ width, height: 844 });
			// 아이콘만으로는 무엇인지 알 수 없다. 옆의 단추들과 한 줄에 서고, 글이 단추 안에 다 보여야 한다.
			await expect.poll(async () => {
				const [text, ...boxes] = await Promise.all([label, opener, tools.last()].map((one) => one.boundingBox()));
				return text !== null && text.width > 60 && boxes.every((box) => box && box.height >= 44 && box.x >= 0 && box.x + box.width <= width) && boxes[0]?.y === boxes[1]?.y;
			}).toBe(true);
			expect(await overflow()).toBeLessThanOrEqual(0);
		}
		await opener.tap();
		await expect(removedRow(page, 'storage')).toContainText(title);
		// 여기서 되돌릴 수 없는 덱에는 명령과 그것을 복사하는 단추만 있다.
		const copy = removedRow(page, 'mixed').getByRole('button');
		await expect(copy).toHaveAccessibleName('섞인 덱 명령 복사');
		await expect(removedRow(page, 'mixed')).toContainText('hub deck restore mixed ' + 'd'.repeat(12));
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await copy.tap();
		await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('hub deck restore mixed ' + 'd'.repeat(12));
		await expect(page.getByTestId('removed-decks')).toContainText('이후에 삭제한 덱만 보입니다');
		const restore = removedRow(page, 'storage').getByRole('button');
		await expect.poll(async () => {
			const boxes = await Promise.all([opener, restore, copy].map((one) => one.boundingBox()));
			return boxes.every((box) => box && box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= 390);
		}).toBe(true);
		const command = page.locator('[data-removed-deck] code').last();
		await expect(command).toHaveText('hub deck restore ' + 'x'.repeat(255) + ' ' + 'e'.repeat(12));
		for (const width of [390, 320]) {
			await page.setViewportSize({ width, height: 844 });
			// 긴 이름은 상자 안에서 줄을 바꾼다. 창도 옆으로 밀리지 않는다.
			await expect.poll(() => command.evaluate((box) => {
				const pane = box.closest('.overflow-y-auto');
				return pane !== null && box.scrollWidth <= box.clientWidth && pane.scrollWidth <= pane.clientWidth;
			})).toBe(true);
			expect(await overflow()).toBeLessThanOrEqual(0);
		}
	});

	test('덱 다섯을 이어서 지우고 알림을 눌러 펼치면 맨 처음 덱까지 되돌릴 수 있다', async ({ page, site }) => {
		await undoFirst(page, site.url, 'tap');
	});
});

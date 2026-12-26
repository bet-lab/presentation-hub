import { expect, test, type Locator, type Page } from '@playwright/test';
import { button, DECK, detail, tile, TITLE } from '../helpers/library-e2e.ts';

// 보기 상태(허브 화면 계획 6.1절). 주소의 ? 뒤가 정본이고, load 가 읽지 않는 것은 얕게 바꾼다.
// 덱 목록의 거르개 글과 참고 화면의 조건·조각 선택을 본다. 공유 서버(예제 내용)를 쓰고 내용을 고치지 않는다.

const filter = (page: Page): Locator => page.getByRole('searchbox', { name: '덱 검색' });
const demo = (page: Page): Locator => page.locator('[data-testid="deck-card"][data-deck-id="demo"]');

/** 덱 목록을 열고 첫 목록이 그려질 때까지 기다린다. 목록은 브라우저가 받으므로 그려졌으면 하이드레이션도 끝났다 */
async function openDecks(page: Page, path: string): Promise<void> {
	await page.goto(path);
	await expect(page.locator('[data-deck-id="demo"]').first()).toBeVisible();
}

/** 입력 칸의 글쇠 자리. 초점이 입력 칸에 없으면 null 이다 */
const caret = (field: Locator): Promise<number | null> =>
	field.evaluate((el) => (el instanceof HTMLInputElement && document.activeElement === el ? el.selectionStart : null));

test('보기 상태를 주소로 바꿔도 기록이 쌓이지 않고 초점이 남는다', async ({ page }) => {
	await openDecks(page, '/decks');
	const before = await page.evaluate(() => history.length);
	// 얕은 이동이면 서버에 페이지 데이터를 다시 묻지 않는다
	const asked: string[] = [];
	page.on('request', (request) => {
		if (new URL(request.url()).pathname.endsWith('/__data.json')) asked.push(request.url());
	});

	const field = filter(page);
	await field.click();
	let typed = '';
	for (const letter of ['규', '칙', ' ', 'm']) {
		await page.keyboard.type(letter);
		typed += letter;
		// 글자를 칠 때마다 주소가 바뀌고, 초점과 글쇠 자리는 입력 칸의 끝에 남는다
		await expect(page).toHaveURL((url) => url.searchParams.get('q') === typed);
		await expect(field).toBeFocused();
		await expect(field).toHaveValue(typed);
		expect(await caret(field)).toBe(typed.length);
	}

	// 글쇠를 글 가운데로 옮겨 쳐도 그 자리에 들어가고 글쇠가 끝으로 튀지 않는다
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.type('X');
	await expect(page).toHaveURL((url) => url.searchParams.get('q') === '규칙X m');
	await expect(field).toHaveValue('규칙X m');
	await expect(field).toBeFocused();
	expect(await caret(field)).toBe(3);

	// 지워서 비우면 주소에서 q 가 빠진다
	await field.fill('');
	await expect(page).toHaveURL(/\/decks$/);
	await expect(field).toBeFocused();

	expect(await page.evaluate(() => history.length)).toBe(before);
	expect(asked).toEqual([]);
});

test('쉬지 않고 빠르게 친 글이 사라지거나 뒤섞이지 않고 주소와 같다', async ({ page }) => {
	await openDecks(page, '/decks');
	const before = await page.evaluate(() => history.length);
	const field = filter(page);
	await field.click();

	// 글자 사이에 기다리지 않고 한 번에 친다
	const typed = 'rules and patterns';
	await field.pressSequentially(typed);
	await expect(page).toHaveURL((url) => url.searchParams.get('q') === typed);
	await expect(field).toHaveValue(typed);
	await expect(field).toBeFocused();
	expect(await caret(field)).toBe(typed.length);

	// 글 가운데에 글쇠를 두고 한 글자를 끼워 넣는다
	await field.evaluate((el) => {
		if (el instanceof HTMLInputElement) el.setSelectionRange(5, 5);
	});
	await page.keyboard.type('X');
	const inserted = 'rulesX and patterns';
	await expect(page).toHaveURL((url) => url.searchParams.get('q') === inserted);
	await expect(field).toHaveValue(inserted);
	await expect(field).toBeFocused();
	expect(await caret(field)).toBe(6);

	// 끼운 뒤 이어 빠르게 쳐도 그 자리에 차례대로 들어간다
	await field.pressSequentially('YZW');
	const more = 'rulesXYZW and patterns';
	await expect(page).toHaveURL((url) => url.searchParams.get('q') === more);
	await expect(field).toHaveValue(more);
	expect(await caret(field)).toBe(9);

	expect(await page.evaluate(() => history.length)).toBe(before);
});

test('얕게 바꾼 보기 상태가 화면에 바로 보이고 다시 읽은 뒤에도 같다', async ({ page }) => {
	await openDecks(page, '/decks');
	const count = page.getByTestId('deck-count');

	await filter(page).fill('없는 덱');
	await expect(page).toHaveURL((url) => url.searchParams.get('q') === '없는 덱');
	await expect(page.getByTestId('deck-list-no-match')).toBeVisible();
	await expect(demo(page)).toHaveCount(0);
	// 예제 내용의 덱은 demo 와 pages 둘이고, 「무늬」는 demo 의 제목에만 있다
	await expect(count).toHaveText('2개 가운데 0개');

	await filter(page).fill('무늬');
	await expect(page).toHaveURL((url) => url.searchParams.get('q') === '무늬');
	await expect(demo(page)).toBeVisible();
	await expect(count).toHaveText('2개 가운데 1개');

	await page.reload();
	await expect(filter(page)).toHaveValue('무늬');
	await expect(demo(page)).toBeVisible();
	await expect(count).toHaveText('2개 가운데 1개');
	await expect(page).toHaveURL((url) => url.searchParams.get('q') === '무늬');

	await page.goto('/decks?q=%EC%97%86%EB%8A%94');
	await expect(filter(page)).toHaveValue('없는');
	await expect(page.getByTestId('deck-list-no-match')).toBeVisible();
});

test('참고는 상세를 여는 것만 방문 기록에 쌓고, 한글 검색·거르개·크기·조각은 바꿔 쓰며 새로고침 뒤 복원된다', async ({ page }) => {
	await page.goto('/library');
	const deck = tile(page, DECK);
	await expect(deck).toBeVisible();
	const width = await deck.evaluate((el) => el.clientWidth);
	const before = await page.evaluate(() => history.length);
	const asked: string[] = [];
	page.on('request', (req) => {
		if (req.isNavigationRequest() || new URL(req.url()).pathname.endsWith('/__data.json')) asked.push(req.url());
	});
	const field = page.getByRole('searchbox', { name: '참고 검색' });
	await field.focus();
	// 실제 한국어 입력기를 켤 수 없어 조합 중인 입력과 확정 사건을 따로 보낸다.
	await field.evaluate((el: HTMLInputElement) => {
		el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		el.value = 'ㅎ';
		el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, data: 'ㅎ' }));
	});
	await expect(page).toHaveURL(/\/library$/);
	await field.evaluate((el: HTMLInputElement) => {
		el.value = '한 칸';
		el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: el.value }));
	});
	await expect(page).toHaveURL((url) => url.searchParams.get('q') === '한 칸');
	await expect(field).toBeFocused();
	const kind = button(page.getByRole('group', { name: '종류' }), '발표 자료');
	const tag = page.getByRole('combobox', { name: '태그' });
	await kind.click();
	await tag.selectOption('발표 구성');
	await button(page, '즐겨찾기').click();
	const dense = button(page, '작은 타일');
	await dense.click();
	await expect.poll(() => deck.evaluate((el) => el.clientWidth)).toBeLessThan(width);
	expect(await page.evaluate(() => history.length)).toBe(before);
	await deck.click();
	await button(detail(page), '4쪽').click();
	const query = { q: '한 칸', tab: 'deck', tag: '발표 구성', favorites: '1', dense: '1', item: DECK, piece: 'page-4' };
	await expect(page).toHaveURL((url) => Object.entries(query).every(([key, value]) => url.searchParams.get(key) === value));
	expect(await page.evaluate(() => history.length)).toBe(before + 1);
	expect(asked).toEqual([]);
	const address = page.url();
	await page.reload();
	await expect(page.getByRole('complementary', { name: TITLE })).toBeVisible();
	await expect(field).toHaveValue(query.q);
	await expect(kind).toHaveAttribute('aria-pressed', 'true');
	await expect(tag).toHaveValue(query.tag);
	for (const control of [dense, button(page, '즐겨찾기').first(), button(detail(page), '4쪽')]) {
		await expect(control).toHaveAttribute('aria-pressed', 'true');
	}
	await expect(page).toHaveURL(address);
});

test('편집기에서 고른 구간과 멈춤점은 주소와 다시 연 화면에 남는다', async ({ page }) => {
	await page.goto('/decks/demo/edit?keep=1');
	const point = page.locator('[data-stop-grid="board-rules"] [data-stop="2"]');
	await point.press('Enter');
	await expect(point).toBeFocused();
	await expect(page).toHaveURL(({ searchParams, hash }) => searchParams.get('segment') === 'board-rules'
		&& searchParams.get('beat') === '2' && searchParams.get('keep') === '1' && !hash);
	await page.reload();
	await expect(point).toHaveAttribute('aria-pressed', 'true', { timeout: 45_000 });
	await expect(page.locator('[data-drawn-segment="board-rules"]')).toHaveAttribute('data-drawn-stop', '2', { timeout: 45_000 });
	await expect(page.getByRole('button', { name: '되돌리기', exact: true })).toBeDisabled();
});

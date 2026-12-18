import { expect, test, type Locator, type Page } from '@playwright/test';

// 보기 상태(허브 화면 계획 6.1절). 주소의 ? 뒤가 정본이고, load 가 읽지 않는 것은 얕게 바꾼다.
// 덱 목록 화면의 거르개 글(?q=)로 본다. 공유 서버(예제 내용)를 쓰고 내용을 고치지 않는다.

const filter = (page: Page): Locator => page.getByRole('searchbox', { name: '덱 거르기' });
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

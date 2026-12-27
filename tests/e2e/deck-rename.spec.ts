/** 덱 목록에서 파일 이름을 바꾸고, 바꾼 이름이 폴더와 주소에 함께 나가는지 확인한다. */
import { expect, type Page } from '@playwright/test';
import { book, button, format, test } from './editor-list-fixture.ts';
import { deckMenu, deckMenuItem } from '../helpers/deck-menu.ts';

const WAIT = { timeout: 45_000 };
// 이름을 바꿀 때도 저장처럼 후보를 빌드해 모든 장면을 그려 본다.
const LANDED = { timeout: 90_000 };
const TO = 'kr-cn-book-261230';

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(240_000);

const deck = (page: Page, id: string) => page.locator('[data-deck-id="' + id + '"]').first();
const dialog = (page: Page) => page.getByRole('dialog', { name: '파일 이름 바꾸기' });
const field = (page: Page) => dialog(page).getByRole('textbox', { name: '파일 이름' });

async function list(page: Page, url: string) {
	await page.goto(url + '/decks');
	await expect(deck(page, 'book')).toBeVisible(WAIT);
	await expect(button(page, '새 덱')).toBeEnabled(WAIT);
}

test('이름을 바꾸면 폴더와 주소가 함께 바뀌고 제목은 남으며, 예전 주소로 열어도 그 덱이 열린다', async ({ page, site }) => {
	await list(page, site.url);
	await (await deckMenuItem(page, '책', '파일 이름 바꾸기…')).click();
	// 앞의 이름을 골라 두어 바로 적으면 바뀐다
	await expect(field(page)).toBeFocused();
	await expect(field(page)).toHaveValue('book');
	await page.keyboard.type(TO);
	await expect(field(page)).toHaveValue(TO);
	await expect(dialog(page).locator('dd')).toHaveText([TO + '.html', 'decks/' + TO, '/decks/' + TO + '/edit']);
	const head = await site.git('rev-parse', 'HEAD');
	await page.keyboard.press('Enter');
	await expect(dialog(page)).toHaveCount(0, LANDED);
	await expect(deck(page, TO)).toContainText('책');
	await expect(deck(page, 'book')).toHaveCount(0);
	await expect(page.locator('[data-sonner-toast]')).toContainText('파일 이름을 바꿨습니다: ' + TO + '.html');
	await expect(deckMenu(page, '책')).toBeFocused();

	expect(await site.git('rev-parse', 'HEAD^')).toBe(head);
	expect(await site.git('status', '--porcelain')).toBe('');
	expect((await site.git('ls-files', 'decks/book', 'decks/' + TO)).trim().split('\n')).toEqual(['decks/' + TO + '/deck.json', 'decks/' + TO + '/notes.txt']);
	expect(await site.git('show', 'HEAD:decks/' + TO + '/deck.json')).toBe(format({ ...book, id: TO }));

	await page.goto(site.url + '/decks/book/edit');
	await expect(page).toHaveURL(site.url + '/decks/' + TO + '/edit');
	await expect(page.locator('[data-deck-editor="' + TO + '"]')).toBeVisible(WAIT);
	const present = await page.request.get(site.url + '/decks/book/present', { maxRedirects: 0 });
	expect(present.status()).toBe(307);
	expect(new URL(present.headers().location, present.url()).href).toBe(site.url + '/decks/' + TO + '/present');
});

test('쓸 수 없는 이름은 보내지 않고 까닭을 알리며, 그 사이 바뀐 덱은 바꾸지 않는다', async ({ page, site }) => {
	const sent: string[] = [];
	page.on('request', (request) => { if (request.url().endsWith('/rename')) sent.push(request.url()); });
	await list(page, site.url);
	await (await deckMenuItem(page, '책', '파일 이름 바꾸기…')).click();
	const alert = dialog(page).getByRole('alert');
	for (const [name, why] of [['발표 파일', '영문 소문자와 숫자로 쓰고'], ['Book-2', '영문 소문자와 숫자로 쓰고'], ['article', '같은 이름의 덱이 이미 있습니다']] as const) {
		await field(page).fill(name);
		await expect(alert).toHaveCount(0);
		await button(page, '바꾸기').click();
		await expect(alert).toContainText(why);
		await expect(field(page)).toBeFocused();
	}
	await field(page).fill('book');
	await button(page, '바꾸기').click();
	await expect(dialog(page)).toHaveCount(0);
	await expect(deckMenu(page, '책')).toBeFocused();
	expect(sent).toEqual([]);

	await (await deckMenuItem(page, '책', '파일 이름 바꾸기…')).click();
	await page.route('**/api/decks/book/rename', (route) => route.fulfill({ status: 412, json: { message: '그 사이 덱이 바뀌었습니다. 목록을 확인하고 다시 바꿔 주세요.' } }));
	await field(page).fill(TO);
	await button(page, '바꾸기').click();
	await expect(alert).toContainText('그 사이 덱이 바뀌었습니다.');
	await button(page, '취소').click();
	await expect(deck(page, 'book')).toBeVisible();
	expect(sent).toHaveLength(1);

	// 옛 이름으로 찾던 중이면 바꾼 덱이 목록에서 빠진다. 돌아갈 단추가 없어 찾는 칸으로 간다
	await page.unroute('**/api/decks/book/rename');
	await page.route('**/api/decks/book/rename', (route) => route.fulfill({ status: 204, headers: { etag: '"' + 'b'.repeat(64) + '"' } }));
	await (await deckMenuItem(page, '책', '파일 이름 바꾸기…')).click();
	await field(page).fill(TO);
	await button(page, '바꾸기').click();
	await expect(dialog(page)).toHaveCount(0);
	await expect(page.getByRole('main').getByRole('searchbox')).toBeFocused();
});

test('키보드로 카드의 주소 복사 단추에 초점이 오면 보이고 벗어나면 숨는다', async ({ page, site, browserName }) => {
	await list(page, site.url);
	const cite = page.getByRole('button', { name: '책 에이전트용 주소 복사', exact: true });
	await expect(cite).toHaveCSS('opacity', '0');
	// macOS WebKit에서는 Option을 함께 눌러 링크와 단추까지 키보드로 이동한다.
	await cite.press(browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab');
	await expect(cite).not.toBeFocused();
	await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
	await expect(cite).toBeFocused();
	await expect(cite).toHaveCSS('opacity', '1');
	await cite.blur();
	await expect(cite).toHaveCSS('opacity', '0');
});

test('바꾼 뒤의 목록을 받는 사이에 알림이 와서 다시 받아도, 새 목록을 그린 뒤 그 덱의 메뉴로 초점을 옮긴다', async ({ page, site }) => {
	await page.addInitScript(() => {
		window.EventSource = class extends EventSource {
			constructor(url: string | URL, options?: EventSourceInit) {
				super(url, options);
				window.addEventListener('notify-decks', (event) => {
					if (event instanceof CustomEvent) this.dispatchEvent(new MessageEvent('decks', { data: JSON.stringify({ revision: event.detail }) }));
				});
			}
		};
	});
	await list(page, site.url);
	let saved = false;
	await page.route('**/api/decks/book/rename', async (route) => {
		saved = true;
		await route.fulfill({ status: 204, headers: { etag: '"' + 'b'.repeat(64) + '"' } });
	});
	let asked = 0;
	const release = Promise.withResolvers<void>();
	await page.route('**/decks.json', async (route) => {
		if (!saved) return route.continue();
		const response = await route.fetch();
		const json: { decks: { id: string }[] } = await response.json();
		asked += 1;
		await release.promise;
		await route.fulfill({ response, json: { ...json, decks: json.decks.map((one) => one.id === 'book' ? { ...one, id: TO } : one) } });
	});
	await (await deckMenuItem(page, '책', '파일 이름 바꾸기…')).click();
	await field(page).fill(TO);
	await button(page, '바꾸기').click();
	await expect.poll(() => asked).toBeGreaterThan(0);
	// 받는 도중에 온 첫 알림은 응답과 대조하려고 미루고, 판이 다른 다음 알림은 바로 다시 받는다
	const before = asked;
	for (const detail of ['next', 'last']) await page.evaluate((detail) => window.dispatchEvent(new CustomEvent('notify-decks', { detail })), detail);
	await expect.poll(() => asked).toBeGreaterThan(before);
	// 앞의 받기는 취소됐지만 새 목록을 아직 그리지 않았다
	await expect(dialog(page)).toContainText('내용 전체를 검사하고 저장하는 중입니다.');
	release.resolve();
	await expect(deck(page, TO)).toContainText('책');
	await expect(dialog(page)).toHaveCount(0);
	await expect(deckMenu(page, '책')).toBeFocused();
});

test('카드와 메뉴에서 복사한 글은 덱의 제목과 파일, 편집 화면의 주소를 담는다', async ({ page, site }) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { document.documentElement.dataset.copied = text; } } });
	});
	await list(page, site.url);
	const copied = () => page.evaluate(() => document.documentElement.dataset.copied);
	const text = '덱 「책」 (decks/book/deck.json)\n  ' + site.url + '/decks/book/edit\n';
	const cite = page.getByRole('button', { name: '책 에이전트용 주소 복사', exact: true });
	await expect(cite).toHaveCSS('opacity', '0');
	await deck(page, 'book').hover();
	await expect(cite).toHaveCSS('opacity', '1');
	await cite.click();
	await expect.poll(copied).toBe(text);
	await expect(page.locator('[data-sonner-toast]')).toContainText('주소를 복사했습니다.');
	await page.evaluate(() => { delete document.documentElement.dataset.copied; });
	await (await deckMenuItem(page, '책', '에이전트용 주소 복사')).click();
	await expect.poll(copied).toBe(text);
	await expect(deckMenu(page, '책')).toBeFocused();

	await page.evaluate(() => { delete document.documentElement.dataset.copied; });
	// 표의 줄에는 단추 없이 메뉴에만 있다
	await page.goto(site.url + '/decks?view=table');
	await (await deckMenuItem(page, '책', '에이전트용 주소 복사')).click();
	await expect.poll(copied).toBe(text);
	await expect(cite).toHaveCount(0);
});

test('오프라인 파일을 받는 창에서 이름을 바꾸는 창으로 넘어가고, 그만두면 메뉴로 돌아온다', async ({ page, site }) => {
	await list(page, site.url);
	await (await deckMenuItem(page, '책', '오프라인 파일 받기…')).click();
	const offline = page.getByRole('dialog', { name: '오프라인 파일 받기' });
	await expect(offline.getByTestId('offline-name')).toHaveText('book.html');
	await offline.getByRole('button', { name: '이름 바꾸기' }).click();
	await expect(offline).toHaveCount(0);
	await expect(field(page)).toBeFocused();
	await expect(field(page)).toHaveValue('book');
	await button(page, '취소').click();
	await expect(dialog(page)).toHaveCount(0);
	await expect(deckMenu(page, '책')).toBeFocused();
});

test.describe('휴대폰 폭', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

	test('주소 복사는 메뉴에 44px 이상으로 있고, 창이 화면을 넘지 않는다', async ({ page, site }) => {
		await list(page, site.url);
		await expect(page.getByRole('button', { name: '책 에이전트용 주소 복사', exact: true })).toBeHidden();
		const entry = await deckMenuItem(page, '책', '에이전트용 주소 복사');
		// 메뉴는 조금 작은 크기에서 커지며 열린다
		await expect.poll(async () => (await entry.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		await page.keyboard.press('Escape');
		await (await deckMenuItem(page, '책', '파일 이름 바꾸기…')).click();
		await field(page).fill('kr-cn-pptl-heat-pump-forum-with-a-very-long-name-261230');
		expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
		const box = await dialog(page).evaluate((element) => element.scrollWidth - element.clientWidth);
		expect(box).toBeLessThanOrEqual(0);
	});
});

/** 덱 목록에서 새 덱과 복제본을 만드는 창을 실제 저장소에서 확인한다. */
import { expect, type Page, type Route } from '@playwright/test';
import { button, test } from './editor-list-fixture.ts';
import { deckMenuItem } from '../helpers/deck-menu.ts';

const WAIT = { timeout: 45_000 };
const TAKEN = '같은 id의 덱이 이미 있습니다. 다른 id를 적어 주세요.';

test.use({ viewport: { width: 1440, height: 900 }, more: { themes: ['plain'] } });
test.setTimeout(180_000);

const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });

/** 만드는 요청만 붙들어 끝나기 전 화면을 본다. */
async function hold(page: Page, answer: (route: Route) => Promise<void>) {
	const { promise, resolve: release } = Promise.withResolvers<void>();
	await page.route(/\/api\/decks\/[^/]+$/, async (route) => {
		if (route.request().method() !== 'POST') return route.fallback();
		await promise;
		await answer(route);
	});
	return release;
}

/** 새 덱을 누르고 빈 덱으로 시작한다. */
async function blank(page: Page) {
	await button(page, '새 덱').click();
	await page.getByRole('button', { name: '빈 덱 만들기' }).click();
}

/** 목록을 열고 빈 덱을 만드는 창을 띄운다. */
async function start(page: Page, url: string) {
	await page.goto(url + '/decks');
	await expect(button(page, '새 덱')).toBeEnabled(WAIT);
	await blank(page);
	return page.getByRole('dialog', { name: '새 덱', exact: true });
}

test('이미 있는 id면 그렇다고 말하고 id 칸으로 초점을 옮긴다. 적은 제목은 남는다', async ({ page, site }) => {
	const sent: string[] = [];
	page.on('request', (request) => { if (request.method() === 'POST') sent.push(new URL(request.url()).pathname); });
	// 목록을 받은 뒤 다른 탭이 만든 덱처럼, 화면의 목록에는 article이 없다.
	await page.route('**/decks.json', async (route) => {
		const response = await route.fetch();
		const index = (await response.json()) as { decks: { id: string }[] };
		await route.fulfill({ response, json: { ...index, decks: index.decks.filter(({ id }) => id !== 'article') } });
	});
	const dialog = await start(page, site.url);
	const id = dialog.getByLabel('덱 id');
	await dialog.getByLabel('제목').fill('다른 책');
	await dialog.getByRole('button', { name: /^주소 편집/ }).click();
	for (const [taken, posts] of [['book', 0], ['article', 1]] as const) {
		await id.fill(taken);
		await button(dialog, '만들기').click();
		await expect(dialog.getByRole('alert'), taken).toHaveText(TAKEN, WAIT);
		await expect(id, taken).toBeFocused();
		await expect(id, taken).toHaveAttribute('aria-invalid', 'true');
		await expect(dialog.getByLabel('제목'), taken).toHaveValue('다른 책');
		expect(sent, taken).toHaveLength(posts);
		// 고치기 시작하면 앞의 거절은 걷힌다
		await id.fill('');
		await expect(dialog.getByRole('alert'), taken).toHaveCount(0);
	}
	expect((await site.git('log', '-1', '--format=%s')).trim()).toBe('책과 글');
});

test('제목만 적으면 만들 수 있다. id는 영문 제목이나 날짜로 채우고, 고치면 고친 것을 쓴다', async ({ page, site }) => {
	const dialog = await start(page, site.url);
	const title = dialog.getByLabel('제목');
	const id = dialog.getByLabel('덱 id');
	await expect(id).toHaveValue('');
	await title.fill('세포 자동자');
	await expect(id).toHaveValue(/^deck-\d{4}-\d{2}-\d{2}$/);
	await title.fill('Book');
	await expect(id).toHaveValue('book-2');
	await dialog.getByRole('button', { name: /^주소 편집/ }).click();
	await id.fill('Two Words');
	await title.fill('Rule 110');
	await expect(id).toHaveValue('Two Words');
	await button(dialog, '만들기').click();
	await expect(dialog.getByRole('alert')).toHaveText('id는 영문 소문자와 숫자로 쓰고, 단어는 하이픈으로 이어 주세요.');
	await expect(id).toBeFocused();

	await page.keyboard.press('Escape');
	await blank(page);
	await title.fill('Rule 110');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL((url) => url.pathname === '/decks/rule-110/edit', WAIT);
	expect(JSON.parse(await site.git('show', 'HEAD:decks/rule-110/deck.json'))).toMatchObject({ id: 'rule-110', title: 'Rule 110', segments: [] });
});

test('만드는 동안 무엇을 하는지와 지난 시간이 보이고, 창을 닫고 다른 화면으로 가도 끝나면 알린다', async ({ page, site }) => {
	const release = await hold(page, (route) => route.continue());
	const dialog = await start(page, site.url);
	await dialog.getByLabel('제목').fill('Rule 110');
	await expect(dialog.getByLabel('테마')).toHaveValue('default');
	await dialog.getByLabel('테마').selectOption('plain');
	await button(dialog, '만들기').click();
	await expect(dialog.getByRole('status')).toHaveText('내용 전체를 검사하고 저장하는 중입니다. 창을 닫아도 이어집니다.');
	await expect(dialog.getByTestId('deck-creation-time')).toHaveText(/^[1-9]\d*초 지남$/);
	await expect(button(dialog, '만드는 중')).toBeDisabled();
	await button(dialog, '닫기').click();
	await expect(dialog).toHaveCount(0);
	await expect(button(page, '새 덱')).toBeFocused();
	await expect(toast(page, '「Rule 110」 덱을 만드는 중입니다.')).toBeVisible();

	await page.getByRole('link', { name: '슬라이드 보기', exact: true }).click();
	await expect(page).toHaveURL((url) => url.pathname === '/slides');
	release();
	const made = toast(page, '「Rule 110」 덱을 만들었습니다.');
	await expect(made).toBeVisible({ timeout: 90_000 });
	expect((await site.git('log', '-1', '--format=%s')).trim()).toBe('덱 rule-110 생성');
	expect(JSON.parse(await site.git('show', 'HEAD:decks/rule-110/deck.json'))).toMatchObject({ theme: 'plain' });
	await expect(page).toHaveURL((url) => url.pathname === '/slides');
	await button(made, '덱 열기').click();
	await expect(page).toHaveURL((url) => url.pathname === '/decks/rule-110/edit');

	// 지난번에 걸린 시간을 함께 보인다
	await page.goto(site.url + '/decks');
	await expect(button(page, '새 덱')).toBeEnabled(WAIT);
	await blank(page);
	// 테마는 가장 최근에 고친 덱의 것으로 시작한다
	await expect(dialog.getByLabel('테마')).toHaveValue('plain');
	await dialog.getByLabel('제목').fill('Rule 90');
	await button(dialog, '만들기').click();
	await expect(dialog.getByTestId('deck-creation-time')).toHaveText(/^\d+초 지남 · 지난번에는 \d+초 걸렸습니다\.$/);
	// 알림을 누르지 않고 목록에서 그 덱을 열면 「덱 열기」가 편집기에 남아 속성 칸을 가리지 않는다
	await button(dialog, '닫기').click();
	const second = toast(page, '「Rule 90」 덱을 만들었습니다.');
	await expect(second).toBeVisible({ timeout: 90_000 });
	await page.getByRole('link', { name: 'Rule 90', exact: true }).click();
	await expect(page).toHaveURL((url) => url.pathname === '/decks/rule-90/edit', WAIT);
	await expect(second).toHaveCount(0);
});

test('창을 닫은 뒤 만들지 못하면 다른 화면에서도 적은 그대로 다시 연다', async ({ page, site }) => {
	const release = await hold(page, (route) => route.fulfill({ status: 412, json: { message: TAKEN } }));
	const dialog = await start(page, site.url);
	await dialog.getByLabel('제목').fill('다른 책');
	await dialog.getByRole('button', { name: /^주소 편집/ }).click();
	await dialog.getByLabel('덱 id').fill('other-book');
	await button(dialog, '만들기').click();
	await expect(button(dialog, '만드는 중')).toBeVisible();
	await page.keyboard.press('Escape');
	await page.getByRole('link', { name: '참고', exact: true }).click();
	await expect(page).toHaveURL((url) => url.pathname === '/library');
	release();
	const failed = toast(page, '「다른 책」: ' + TAKEN);
	await expect(failed).toBeVisible();
	await expect(toast(page, '만드는 중입니다')).toHaveCount(0);
	await button(failed, '다시 열기').click();
	await expect(page).toHaveURL((url) => url.pathname === '/decks');
	await expect(dialog.getByLabel('제목')).toHaveValue('다른 책');
	await expect(dialog.getByLabel('덱 id')).toHaveValue('other-book');
	await expect(dialog.getByRole('alert')).toHaveText(TAKEN);
	await expect(button(dialog, '만들기')).toBeEnabled(WAIT);
});

test('다른 창을 연 채 「다시 열기」를 눌러도 적던 창이 맨 위에 열리고, Escape는 그 창부터 닫는다', async ({ page, site }) => {
	const release = await hold(page, (route) => route.fulfill({ status: 412, json: { message: TAKEN } }));
	const dialog = await start(page, site.url);
	await dialog.getByLabel('제목').fill('다른 책');
	await button(dialog, '만들기').click();
	await expect(button(dialog, '만드는 중')).toBeVisible();
	await page.keyboard.press('Escape');
	release();
	const failed = toast(page, '「다른 책」: ' + TAKEN);
	await expect(failed).toBeVisible();
	await (await deckMenuItem(page, '책', '내보내기…')).click();
	const under = page.getByRole('dialog', { name: /내보내기/ });
	await expect(under).toBeVisible();
	await button(failed, '다시 열기').click();
	await expect(dialog.getByLabel('제목')).toHaveValue('다른 책');
	// 가려진 단추는 누를 수 없다. 시험 삼아 누르면 창이 맨 위에 있는지 드러난다.
	await dialog.getByLabel('제목').click({ trial: true, timeout: 5000 });
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(under).toBeVisible();
});

test('새 덱은 시작하는 길을 먼저 고른다. 있는 덱을 고르면 복제 창으로 이어지고, 닫으면 새 덱 단추로 돌아온다', async ({ page, site }) => {
	await page.goto(site.url + '/decks');
	await expect(button(page, '새 덱')).toBeEnabled(WAIT);
	await button(page, '새 덱').click();
	const choose = page.getByRole('dialog', { name: '새 덱을 어떻게 시작할까요?' });
	await expect(choose.getByRole('listitem')).toHaveCount(3);
	await page.keyboard.press('Escape');
	await expect(choose).toHaveCount(0);
	await expect(button(page, '새 덱')).toBeFocused();

	await button(page, '새 덱').click();
	await choose.getByRole('button', { name: '있는 덱에서 시작하기' }).click();
	const pick = page.getByRole('dialog', { name: '어느 덱에서 시작할까요?' });
	await expect(pick.getByRole('listitem').first().getByRole('button')).toBeFocused();
	await button(pick, '뒤로').click();
	await expect(choose.getByRole('button', { name: '에이전트용 요청문 만들기' })).toBeFocused();
	await choose.getByRole('button', { name: '있는 덱에서 시작하기' }).click();
	const source = pick.getByRole('listitem').first();
	const name = await source.locator('.font-medium').innerText();
	await source.getByRole('button').click();
	const copy = page.getByRole('dialog', { name: '덱 복제' });
	await expect(copy.getByLabel('제목')).toHaveValue(name + ' 사본');
	await expect(copy.getByLabel('제목')).toBeFocused();
	await expect(pick).toHaveCount(0);
	await button(copy, '취소').click();
	await expect(button(page, '새 덱')).toBeFocused();
});

test('에이전트용 요청문을 만들면 고쳐 적을 자료의 위치를 골라 두고, 고친 글을 복사한다', async ({ page, site }) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { document.documentElement.dataset.copied = text; } } });
	});
	await page.goto(site.url + '/decks');
	await expect(button(page, '새 덱')).toBeEnabled(WAIT);
	await button(page, '새 덱').click();
	await page.getByRole('button', { name: '에이전트용 요청문 만들기' }).click();
	const dialog = page.getByRole('dialog', { name: '에이전트용 요청문 만들기' });
	const text = dialog.getByLabel('부탁할 글');
	await expect(text).toBeFocused();
	await page.keyboard.type('~/talk.pdf');
	await expect(text).toHaveValue(/^~\/talk\.pdf 파일을 보고 새 실험에 덱을 만들어 줘\.\n/);
	await button(dialog, '글 복사').click();
	await expect(dialog.getByRole('status')).toHaveText('복사했습니다. 에이전트에게 붙여 넣으세요.');
	await expect(page.locator('html')).toHaveAttribute('data-copied', await text.inputValue());
	// 고쳐 적으면 앞의 복사는 지난 일이다
	await text.press('End');
	await page.keyboard.type(' ');
	await expect(dialog.getByRole('status')).toHaveText('');
});

test('저장할 수 없는 목록은 주소로 청해도 새 덱 창을 열지 않고 그 표시만 지운다', async ({ page, site }) => {
	await page.route('**/api/access', (route) => route.fulfill({ json: { writable: false, held: false } }));
	await page.goto(site.url + '/decks?new=1');
	await expect(page).toHaveURL((url) => !url.searchParams.has('new'), WAIT);
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

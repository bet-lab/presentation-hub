/** 덱 목록에서 새 덱과 복제본을 만드는 창을 실제 저장소에서 확인한다. */
import { expect, type Page, type Route } from '@playwright/test';
import { button, test } from './editor-list-fixture.ts';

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

/** 목록을 열고 새 덱 창을 띄운다. */
async function start(page: Page, url: string) {
	await page.goto(url + '/decks');
	await expect(button(page, '새 덱')).toBeEnabled(WAIT);
	await button(page, '새 덱').click();
	return page.getByRole('dialog', { name: '새 덱' });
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
	await id.fill('Two Words');
	await title.fill('Rule 110');
	await expect(id).toHaveValue('Two Words');
	await button(dialog, '만들기').click();
	await expect(dialog.getByRole('alert')).toHaveText('id는 영문 소문자와 숫자로 쓰고, 단어는 하이픈으로 이어 주세요.');
	await expect(id).toBeFocused();

	await page.keyboard.press('Escape');
	await button(page, '새 덱').click();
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

	await page.getByRole('link', { name: '장면', exact: true }).click();
	await expect(page).toHaveURL((url) => url.pathname === '/scenes');
	release();
	const made = toast(page, '「Rule 110」 덱을 만들었습니다.');
	await expect(made).toBeVisible({ timeout: 90_000 });
	expect((await site.git('log', '-1', '--format=%s')).trim()).toBe('덱 rule-110 생성');
	expect(JSON.parse(await site.git('show', 'HEAD:decks/rule-110/deck.json'))).toMatchObject({ theme: 'plain' });
	await expect(page).toHaveURL((url) => url.pathname === '/scenes');
	await button(made, '덱 열기').click();
	await expect(page).toHaveURL((url) => url.pathname === '/decks/rule-110/edit');

	// 지난번에 걸린 시간을 함께 보인다
	await page.goto(site.url + '/decks');
	await expect(button(page, '새 덱')).toBeEnabled(WAIT);
	await button(page, '새 덱').click();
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
	await dialog.getByLabel('덱 id').fill('other-book');
	await button(dialog, '만들기').click();
	await expect(button(dialog, '만드는 중')).toBeVisible();
	await page.keyboard.press('Escape');
	await page.getByRole('link', { name: '장면', exact: true }).click();
	await expect(page).toHaveURL((url) => url.pathname === '/scenes');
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

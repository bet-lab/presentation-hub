/** 덱 목록에서 새 덱과 복제본을 만드는 창을 실제 저장소에서 확인한다. */
import { expect, type Page } from '@playwright/test';
import { button, test } from './editor-list-fixture.ts';

const WAIT = { timeout: 45_000 };
const TAKEN = '같은 id의 덱이 이미 있습니다. 다른 id를 적어 주세요.';

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);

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

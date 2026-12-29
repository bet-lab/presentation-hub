/** 같은 편집 탭에서 저장본과 편집본을 따로 열고 두 창의 내용과 실제 덱 파일을 대조한다. */
import { expect, type Page } from '@playwright/test';
import { book, button, first, format, open, test } from './editor-list-fixture.ts';

const talk = { ...book, id: 'talk', segments: [
	first, { ...first, id: 'b', props: { title: '저장한 문구' }, beats: [{ at: 0.4 }, { at: 0.8 }], notes: '저장한 노트' }
] };
const file = '**/api/decks/talk';
const wait = { timeout: 60_000 };
const slide = (tab: Page) => tab.locator('.ph-stage:not([inert]) h1');
const setup = (page: Page) => page.getByRole('dialog', { name: '발표 준비' });
const launch = async (page: Page, choice: string) => {
	const [tab] = await Promise.all([page.waitForEvent('popup'), button(setup(page), choice).click()]);
	await expect(setup(page)).toBeHidden(wait);
	return tab;
};

test.use({ more: { decks: [talk] } });
test.describe.configure({ timeout: 180_000 });

test('저장 대기와 거절 중에도 기본은 저장본이다. 명시한 편집본으로만 사본을 만들어 따로 넘긴다', async ({ page, site }) => {
	await open(page, site, talk);
	await page.locator('[data-editor-list] [data-stop="3"]').click();
	const release = Promise.withResolvers<void>();
	let copies = 0;
	let writes = 0;
	await page.route(file, async (route) => {
		if (route.request().method() !== 'PUT') return route.continue();
		writes++;
		await release.promise;
		await route.fulfill({ status: 422, json: { message: '덱을 저장하지 못했습니다.' } });
	});
	await page.route(file + '/present', (route) => {
		copies++;
		return route.continue();
	});
	const prep = setup(page);
	const title = page.getByRole('textbox', { name: '제목', exact: true });
	try {
		await title.fill('아직 고치는 문구');
		await title.blur();
		await expect.poll(() => writes).toBe(1);
		await button(page, '발표 준비').click();
		await expect(prep.getByRole('radio', { name: /마지막 저장본/ })).toBeChecked();
		await expect(prep.getByRole('radio', { name: /현재 편집본/ })).not.toBeChecked();
		await expect(button(prep, '처음부터')).toHaveAttribute('aria-pressed', 'true');
		await button(prep, '현재 장면').click();
		await expect(prep.getByText('슬라이드 2 / 2 · 장면 3 / 3')).toBeVisible();
		const saved = await launch(page, '저장본으로 발표');
		await expect(saved).toHaveURL(/\/decks\/talk\/present\?saved=[0-9a-f]{64}#s=[0-9a-f]{32}&at=3$/, wait);
		await expect(slide(saved)).toHaveText('저장한 문구', wait);
		expect(await saved.evaluate(() => window.opener)).toBeNull();
		const [notes] = await Promise.all([saved.waitForEvent('popup'), saved.keyboard.press('p')]);
		await expect(notes.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', wait);
		expect(new URL(notes.url()).search).toBe(new URL(saved.url()).search);
		await expect(notes.locator('.ph-presenter-note')).toHaveText('저장한 노트');
		await expect(button(notes, '노트 편집')).toBeVisible();
		release.resolve();
		await page.bringToFront();
		await expect(page.locator('[data-save-status]')).toContainText('저장 못 함');
		await button(page, '발표 준비').click();
		await expect(prep.getByText('저장 실패')).toBeVisible();
		const firstSaved = await launch(page, '저장본으로 발표');
		await expect(slide(firstSaved)).toHaveText('처음', wait);
		expect(new URL(firstSaved.url()).search).toBe(new URL(saved.url()).search);
		expect(copies).toBe(0);
		await page.bringToFront();
		await button(page, '발표 준비').click();
		await prep.getByRole('radio', { name: /현재 편집본/ }).check();
		await expect(prep).toContainText('저장하지 않은 수정 사항도 청중에게 보입니다.');
		await button(prep, '현재 장면').click();
		const working = await launch(page, '편집본으로 발표');
		await expect(working).toHaveURL(/\/decks\/talk\/present\?copy=[0-9a-f]{64}#s=[0-9a-f]{32}&at=3$/, wait);
		await expect(slide(working)).toHaveText('아직 고치는 문구', wait);
		await expect(slide(saved)).toHaveText('저장한 문구');
		await expect(notes.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked');
		expect([copies, writes]).toEqual([1, 1]);
		expect(await site.git('show', 'HEAD:decks/talk/deck.json')).toBe(format(talk));
	} finally {
		release.resolve();
	}
});

test('저장본 확인에 실패하면 탭을 열지 않고 다시 확인한다. 저장한 상태에는 한 가지 내용만 보인다', async ({ page, site }) => {
	await open(page, site, talk);
	const prep = setup(page);
	const opened: Page[] = [];
	page.on('popup', (tab) => opened.push(tab));
	await page.route(file, (route) => route.abort(), { times: 1 });
	await button(page, '발표 준비').click();
	await expect(prep.getByRole('alert')).toContainText('저장본을 확인할 수 없습니다.');
	await expect(prep.getByRole('radio')).toHaveCount(1);
	await button(prep, '현재 장면').click();
	await button(prep, '저장본 다시 확인').click();
	await expect(button(prep, '저장본으로 발표')).toBeEnabled();
	await expect(button(prep, '현재 장면')).toHaveAttribute('aria-pressed', 'true');
	expect(opened).toHaveLength(0);
	const saved = await launch(page, '저장본으로 발표');
	await expect(slide(saved)).toHaveText('처음', wait);
	expect(opened).toHaveLength(1);
});

test('같은 문구를 다른 곳에서도 고쳐 충돌하면 상대가 저장한 판을 열고 이 탭의 편집은 보존한다', async ({ page, site }) => {
	await open(page, site, talk);
	await page.locator('[data-editor-list] [data-stop="2"]').click();
	const title = page.getByRole('textbox', { name: '제목', exact: true });
	const release = Promise.withResolvers<void>();
	let sent = false;
	await page.route(file, async (route) => {
		if (route.request().method() === 'PUT') {
			sent = true;
			await release.promise;
		}
		await route.continue();
	});
	try {
		await title.fill('내가 고친 문구');
		await title.blur();
		await expect.poll(() => sent).toBe(true);
		const api = site.url + '/api/decks/talk';
		const before = await page.request.get(api);
		const after = structuredClone(talk);
		after.segments[1].props.title = '다른 곳에서 저장한 문구';
		const result = await page.request.put(api, {
			headers: { origin: site.url, 'if-match': before.headers().etag, 'x-deck-operations': 'setProps' }, data: after
		});
		expect(result.status()).toBe(204);
		release.resolve();
		await expect(page.locator('[data-save-banner]')).toContainText('다른 곳에서 바뀜', wait);
		await button(page, '발표 준비').click();
		const prep = setup(page);
		await expect(prep.getByText('저장 충돌')).toBeVisible();
		await expect(prep.getByRole('radio', { name: /마지막 저장본/ })).toBeChecked();
		await button(prep, '현재 장면').click();
		const audience = await launch(page, '저장본으로 발표');
		await expect(slide(audience)).toHaveText('다른 곳에서 저장한 문구', wait);
		expect(new URL(audience.url()).searchParams.get('saved')).toBe(result.headers().etag.slice(1, -1));
		await expect(title).toHaveValue('내가 고친 문구');
		await expect(page.locator('[data-save-banner]')).toContainText('다른 곳에서 바뀜');
	} finally {
		release.resolve();
	}
});

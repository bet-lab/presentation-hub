/** 같은 편집 탭에서 저장본과 편집본을 따로 열고 두 창의 내용과 실제 덱 파일을 대조한다. */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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
		await expect(saved).toHaveURL(/\/decks\/talk\/present\?source=saved#s=[0-9a-f]{32}&at=3$/, wait);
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
		// 저장본만 닫는다. 짝을 찾기 시작한 뒤에도 편집본으로 옮기지 않고 원래 저장본을 연다.
		await firstSaved.close();
		await saved.close();
		const reopen = button(notes, '발표 화면 다시 열기');
		await expect(reopen).toBeVisible(wait);
		await notes.waitForTimeout(4000);
		await expect(reopen).toBeVisible();
		const [again] = await Promise.all([notes.waitForEvent('popup'), reopen.click()]);
		await expect(again).toHaveURL(/\?source=saved#s=[0-9a-f]{32}&at=3$/, wait);
		await expect(slide(again)).toHaveText('저장한 문구', wait);
		await expect(slide(working)).toHaveText('아직 고치는 문구');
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
		const firstRead = page.context().waitForEvent('request', (request) => request.isNavigationRequest() && request.url().includes('/talk/present?saved='));
		const audience = await launch(page, '저장본으로 발표');
		await expect(slide(audience)).toHaveText('다른 곳에서 저장한 문구', wait);
		expect(new URL((await firstRead).url()).searchParams.get('saved')).toBe(result.headers().etag.slice(1, -1));
		expect(new URL(audience.url()).search).toBe('?source=saved');
		await expect(title).toHaveValue('내가 고친 문구');
		await expect(page.locator('[data-save-banner]')).toContainText('다른 곳에서 바뀜');
	} finally {
		release.resolve();
	}
});

test('허브 밖에서 고친 파일이 저장본과 다르면 시작하기 전에 알리고 파일을 되돌린 뒤 다시 확인한다', async ({ page, site }) => {
	await open(page, site, talk);
	const disk = join(site.root, 'decks/talk/deck.json');
	await writeFile(disk, format({ ...talk, title: '아직 커밋하지 않은 제목' }));
	const prep = setup(page);
	const opened: Page[] = [];
	page.on('popup', (tab) => opened.push(tab));
	await button(page, '발표 준비').click();
	await expect(prep.getByRole('alert')).toContainText('허브 밖의 변경을 저장하거나 되돌린 뒤 다시 확인하세요.', wait);
	await expect(button(prep, '저장본으로 발표')).toHaveCount(0);
	expect(opened).toHaveLength(0);
	await writeFile(disk, format(talk));
	await button(prep, '저장본 다시 확인').click();
	const stage = await launch(page, '저장본으로 발표');
	await expect(slide(stage)).toHaveText('처음', wait);
	expect(opened).toHaveLength(1);
	expect(await site.git('show', 'HEAD:decks/talk/deck.json')).toBe(format(talk));
});

test('저장본으로 시작해 발표자 노트를 저장한 뒤 P, 청중 새로고침, 발표 화면 다시 열기로 자리를 잇는다', async ({ page, site }) => {
	await open(page, site, talk);
	await page.locator('[data-editor-list] [data-stop="2"]').click();
	await button(page, '발표 준비').click();
	await button(setup(page), '현재 장면').click();
	const stage = await launch(page, '저장본으로 발표');
	await expect(slide(stage)).toHaveText('저장한 문구', wait);
	const address = stage.url();
	expect(address).toMatch(/\/present\?source=saved#s=[0-9a-f]{32}&at=2$/);
	const presenter = async () => {
		const [view] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
		await expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', wait);
		expect(new URL(view.url()).search).toBe('?source=saved');
		return view;
	};
	const firstView = await presenter();
	await button(firstView, '노트 편집').click();
	await firstView.getByRole('textbox', { name: '슬라이드 노트' }).fill('발표 직전에 고친 노트');
	const [written] = await Promise.all([
		firstView.waitForResponse((r) => r.url().endsWith('/api/decks/talk') && r.request().method() === 'PUT', wait),
		button(firstView, '저장').click()
	]);
	expect(written.status()).toBe(204);
	await expect(firstView.locator('.ph-presenter-note')).toHaveText('발표 직전에 고친 노트', wait);
	await firstView.close();

	const view = await presenter();
	await expect(view.locator('.ph-presenter-note')).toHaveText('발표 직전에 고친 노트');
	expect((await stage.reload())?.status()).toBe(200);
	await stage.evaluate(() => window.__deck.ready());
	await expect(stage).toHaveURL(address);
	await expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', wait);
	await stage.close();
	const [again] = await Promise.all([view.waitForEvent('popup'), button(view, '발표 화면 다시 열기').click()]);
	await expect(again).toHaveURL(/\/present\?source=saved#s=[0-9a-f]{32}&at=2$/, wait);
	await expect(slide(again)).toHaveText('저장한 문구', wait);
	await expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', wait);
	await view.keyboard.press('ArrowRight');
	await expect(again).toHaveURL(/&at=3$/);
});

test('저장본으로 발표 중 편집기가 다음 판을 자동 저장하면 청중 새로고침으로 새 판을 읽는다', async ({ page, site }) => {
	await open(page, site, talk);
	await page.locator('[data-editor-list] [data-stop="2"]').click();
	await button(page, '발표 준비').click();
	await button(setup(page), '현재 장면').click();
	const stage = await launch(page, '저장본으로 발표');
	await expect(slide(stage)).toHaveText('저장한 문구', wait);
	const address = stage.url();
	await page.bringToFront();
	const title = page.getByRole('textbox', { name: '제목', exact: true });
	const save = page.waitForResponse((r) => r.url().endsWith('/api/decks/talk') && r.request().method() === 'PUT', wait);
	await title.fill('편집기에서 저장한 새 문구');
	await title.blur();
	expect((await save).status()).toBe(204);
	await expect(slide(stage)).toHaveText('저장한 문구');
	expect((await stage.reload())?.status()).toBe(200);
	await expect(slide(stage)).toHaveText('편집기에서 저장한 새 문구', wait);
	await expect(stage).toHaveURL(address);
});

test('저장본으로 발표하던 덱의 이름을 바꾸면 재개 주소는 쿼리와 자리를 잇고 옛 태그로는 시작하지 않는다', async ({ page, site }) => {
	const api = site.url + '/api/decks/talk';
	const tag = (await page.request.get(api)).headers().etag;
	const first = site.url + '/decks/talk/present?mode=talk&saved=' + tag.slice(1, -1);
	const query = '?mode=talk&source=saved';
	const hash = '#s=0123456789abcdef0123456789abcdef&at=2';
	const before = site.url + '/decks/talk/present' + query;
	const after = site.url + '/decks/renamed/present' + query;
	await page.goto(first + hash);
	await expect(slide(page)).toHaveText('저장한 문구', wait);
	await expect(page).toHaveURL(before + hash);
	const [notes] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await expect(notes.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', wait);
	const presenter = notes.url();
	const renamed = await page.request.post(api + '/rename', {
		headers: { origin: site.url, 'if-match': tag }, data: { to: 'renamed' }, timeout: wait.timeout
	});
	expect(renamed.status()).toBe(204);
	expect((await page.request.get(first, { maxRedirects: 0 })).status()).toBe(409);
	const moved = await page.request.get(before, { maxRedirects: 0 });
	expect(moved.status()).toBe(307);
	expect(new URL(moved.headers().location, before).href).toBe(after);
	expect((await page.request.get(site.url + '/decks/talk/presenter', { maxRedirects: 0 })).status()).toBe(404);
	expect((await page.request.get(presenter, { maxRedirects: 0 })).status()).toBe(307);
	expect((await page.reload())?.status()).toBe(200);
	await expect(page).toHaveURL(after + hash);
	await expect(slide(page)).toHaveText('저장한 문구', wait);
	expect((await notes.reload())?.status()).toBe(200);
	await expect(notes).toHaveURL(presenter.replace('/decks/talk/', '/decks/renamed/'));
	await expect(notes.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', wait);
	await notes.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(after + hash.replace('&at=2', '&at=3'));
});

for (const include of [true, false]) {
	test((include ? '다시 포함한 뒤 발표 준비' : '제외한 뒤 여기부터') + '를 열어 둔 채 이 탭의 저장이 끝나면 새 저장본으로 시작한다', async ({ page, site }) => {
		await open(page, site, talk);
		const change = async (id: string, name: string) => {
			await page.locator('[data-segment-id="' + id + '"]').click({ button: 'right' });
			await page.getByRole('menuitem', { name, exact: true }).click();
		};
		const status = page.locator('[data-save-status]');
		if (include) {
			await page.locator('[data-segment-id="a"]').click();
			await page.locator('[data-segment-id="b"]').click({ modifiers: ['Shift'] });
			await change('b', '발표·내보내기에서 제외');
			await expect(status).toHaveText('저장됨', wait);
			await expect(page.locator('[data-present-count]')).toHaveText('발표 0장 · 2장 제외');
		}
		const release = Promise.withResolvers<void>();
		await page.route(file, async (route) => {
			if (route.request().method() === 'PUT') await release.promise;
			await route.continue();
		});
		const prep = setup(page);
		try {
			await page.locator('[data-segment-id="a"]').click();
			await change('a', include ? '다시 포함' : '발표·내보내기에서 제외');
			await button(page, include ? '발표 준비' : '슬라이드 쇼 · 여기부터 (새 탭)').click();
			if (include) await expect(prep.getByRole('alert')).toContainText('모든 슬라이드가 제외', wait);
			else {
				await expect(prep).toContainText('다음 슬라이드 「저장한 문구」');
				await expect(prep.getByRole('radio', { name: /마지막 저장본/ })).toHaveAccessibleName(/책/, wait);
			}
		} finally {
			release.resolve();
		}
		await expect(status).toHaveText('저장됨', wait);
		await expect(button(prep, '저장본으로 발표')).toBeEnabled();
		await expect(prep.getByRole('alert')).toHaveCount(0);
		await expect(prep).toContainText('발표 1장 · 1장 제외');
		if (!include) await expect(prep).toContainText('다음 슬라이드 「저장한 문구」');
		const stage = await launch(page, '저장본으로 발표');
		await expect(slide(stage)).toHaveText(include ? '처음' : '저장한 문구', wait);
	});
}

test('발표 준비를 열어 둔 동안 다른 곳에서 다시 포함하면 바뀐 저장본을 직접 확인한다', async ({ page, site }) => {
	await open(page, site, talk);
	const api = site.url + '/api/decks/talk';
	const before = await page.request.get(api);
	const hidden = await page.request.put(api, {
		headers: { origin: site.url, 'if-match': before.headers().etag, 'x-deck-operations': 'setSkip' },
		data: { ...talk, segments: talk.segments.map((row) => ({ ...row, skip: true })) }
	});
	expect(hidden.status()).toBe(204);
	await expect(page.locator('[data-present-count]')).toHaveText('발표 0장 · 2장 제외', wait);
	await button(page, '발표 준비').click();
	const prep = setup(page);
	await expect(prep.getByRole('alert')).toContainText('모든 슬라이드가 제외', wait);
	const restored = await page.request.put(api, {
		headers: { origin: site.url, 'if-match': hidden.headers().etag, 'x-deck-operations': 'setSkip' }, data: talk
	});
	expect(restored.status()).toBe(204);
	await expect(prep.getByRole('alert')).toContainText('저장본이 바뀌었습니다. 내용을 다시 확인하세요.', wait);
	await button(prep, '저장본 다시 확인').click();
	await expect(button(prep, '저장본으로 발표')).toBeEnabled();
});

/** 편집하던 자리에서 발표를 연다. 저장이 끝나지 않았어도 누른 순간의 덱으로 발표한다. */
import { expect, type Page } from '@playwright/test';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { book, button, first, open, test } from './editor-list-fixture.ts';

/** 정지 자리는 차례로 처음(0), 가운데의 도착과 두 멈춤점(1, 2, 3), 끝(4)이다. 목록의 그림과 발표의 주소가 같은 번호를 쓴다. */
const talk: DeckJson = { ...book, id: 'talk', title: '이야기', segments: [
	{ ...first, props: { title: '처음' } },
	{ ...first, id: 'b', props: { title: '가운데' }, beats: [{ at: 0.4 }, { at: 0.8 }] },
	{ ...first, id: 'c', props: { title: '끝' } }
] };
const deck = '**/api/decks/talk';
const wait = { timeout: 90_000 };
test.use({ more: { decks: [talk] } });
test.describe.configure({ timeout: 240_000 });

const present = (page: Page) => button(page, '슬라이드 쇼 · 여기부터 (새 탭)');
const stop = (page: Page, index: number) => page.locator(`[data-editor-list] [data-stop="${index}"]`);
const at = (stop: number) => new RegExp('/decks/talk/present#s=[0-9a-f]{32}&at=' + stop + '$');
const copied = (stop: number) => new RegExp('/decks/talk/present\\?copy=[0-9a-f]{64}#s=[0-9a-f]{32}&at=' + stop + '$');
const token = (tab: Page) => new URL(tab.url()).hash.split('&')[0];
const slide = (tab: Page) => tab.locator('.ph-stage:not([inert]) h1');

async function opened(page: Page, act: () => Promise<void>) {
	const [tab] = await Promise.all([page.waitForEvent('popup'), act()]);
	return tab;
}

test('보던 멈춤점부터 새 탭에서 발표하고, 다시 열면 따로 넘기는 발표다', async ({ page, site }) => {
	await open(page, site, talk);
	await stop(page, 3).click();
	const tab = await opened(page, () => present(page).click());
	await expect(tab).toHaveURL(at(3));
	await expect(slide(tab)).toHaveText('가운데', wait);
	expect(await tab.evaluate(() => window.opener)).toBeNull();
	const again = await opened(page, () => present(page).click());
	await expect(again).toHaveURL(at(3));
	expect(token(again)).not.toBe(token(tab));
	await tab.bringToFront();
	await tab.keyboard.press('ArrowRight');
	await expect(slide(tab)).toHaveText('끝');
	await expect(tab).toHaveURL(at(4));
	await expect(again).toHaveURL(at(3));
});

test('저장이 도는 중이거나 실패해도 지금 화면의 덱을 발표하고, 덱을 보내지 못하면 탭을 닫고 알린다', async ({ page, site }) => {
	await open(page, site, talk);
	await stop(page, 2).click();
	const title = page.getByRole('textbox', { name: '제목', exact: true });
	const saving = Promise.withResolvers<void>();
	const copying = Promise.withResolvers<void>();
	await page.route(deck, async (route) => {
		if (route.request().method() === 'PUT') await saving.promise;
		await route.continue();
	});
	await page.route(deck + '/present', async (route) => {
		await copying.promise;
		await route.continue();
	});
	await title.fill('고친 가운데');
	const tab = await opened(page, () => present(page).click());
	await expect(tab.getByRole('status')).toHaveText('발표를 여는 중입니다.');
	await expect(tab).toHaveTitle('발표 준비');
	expect(tab.url()).toBe('about:blank');
	copying.resolve();
	// 저장은 아직 붙들려 있다
	await expect(tab).toHaveURL(copied(2), wait);
	await expect(slide(tab)).toHaveText('고친 가운데', wait);
	await tab.keyboard.press('ArrowRight');
	await expect(tab).toHaveURL(copied(3));
	await tab.reload();
	await expect(slide(tab)).toHaveText('고친 가운데', wait);
	await expect(tab).toHaveURL(copied(3));
	saving.resolve();
	// 저장이 끝나면 화면은 그대로이고 주소만 바뀐다. 이제 새로고침이 저장된 덱을 연다
	await expect(tab).toHaveURL(at(3), wait);
	await expect(slide(tab)).toHaveText('고친 가운데');
	await tab.reload();
	await expect(slide(tab)).toHaveText('고친 가운데', wait);
	await expect(tab).toHaveURL(at(3));
	await tab.close();

	await page.unroute(deck);
	await page.route(deck, (route) => route.request().method() === 'PUT' ? route.fulfill({ status: 500, body: '' }) : route.continue());
	await title.fill('저장하지 못할 제목');
	const unsaved = await opened(page, () => present(page).click());
	await expect(slide(unsaved)).toHaveText('저장하지 못할 제목', wait);
	await unsaved.close();

	await page.unroute(deck + '/present');
	await page.route(deck + '/present', (route) => route.abort());
	const lost = await opened(page, () => present(page).click());
	await expect.poll(() => lost.isClosed(), wait).toBe(true);
	await expect(page.getByRole('status').filter({ hasText: '서버에 연결하지 못해 발표를 열지 않았습니다. 다시 시도해 주세요.' })).toBeVisible();
});

test('명령 팔레트에서는 쓰기 권한이 없어도 이 장면부터나 처음부터 발표한다', async ({ page, site }) => {
	await page.route('**/api/library', async (route) => {
		const response = await route.fetch(wait);
		await route.fulfill({ response, json: { ...await response.json(), writable: false } });
	});
	await open(page, site, talk);
	await stop(page, 2).click();
	const palette = page.getByRole('dialog', { name: '명령 팔레트' });
	const find = palette.getByPlaceholder('페이지, 덱, 참고 찾기');
	const command = (name: string) => palette.getByRole('option', { name, exact: true });
	const read = page.waitForResponse('**/api/library', wait);
	await page.keyboard.press('ControlOrMeta+k');
	await read;
	await expect(command('슬라이드 추가')).toBeDisabled();
	await find.fill('이 장면부터');
	await expect(command('이 장면부터 발표')).toBeEnabled();
	const tab = await opened(page, () => page.keyboard.press('Enter'));
	await expect(tab).toHaveURL(at(2));
	await expect(slide(tab)).toHaveText('가운데', wait);
	await page.bringToFront();
	await expect(palette).toBeHidden();
	await page.keyboard.press('ControlOrMeta+k');
	const whole = await opened(page, () => command('처음부터 발표').click());
	await expect(whole).toHaveURL(at(0));
	await expect(slide(whole)).toHaveText('처음', wait);
	// 다시 연 팔레트의 읽기가 남아 있을 수 있다
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test.describe('자동 넘김이 있는 마지막 멈춤 지점', () => {
	const timed = structuredClone(talk);
	timed.segments[1].beats[1].auto = 20;
	test.use({ more: { decks: [timed] } });
	test('여기부터 발표하면 추가 클릭 없이 다음 슬라이드가 열린다', async ({ page, site }) => {
		await open(page, site, timed);
		await stop(page, 3).click();
		const tab = await opened(page, () => present(page).click());
		await expect(tab).toHaveURL(at(4), wait);
		await expect(slide(tab)).toHaveText('끝', wait);
	});
});

test('목록과 전체 보기에서 섞인 여러 장을 제외하고 한 번에 되돌린다. 모두 제외해도 고치고 다시 포함할 수 있다', async ({ page, site }) => {
	await open(page, site, talk);
	const row = (id: string) => page.locator('[data-editor-list] [data-segment-id="' + id + '"]');
	const grid = page.locator('[data-slide-grid]');
	const tile = (id: string) => grid.locator('[data-segment-id="' + id + '"]');
	const item = (name: string) => page.getByRole('menuitem', { name, exact: true });
	const save = async () => {
		await expect(page.locator('[data-save-status]')).toHaveText('저장됨', wait);
		return (await (await page.request.get(site.url + '/api/decks/talk')).json()).segments;
	};
	await row('a').click();
	await row('b').click({ modifiers: ['Shift'] });
	await row('b').click({ button: 'right' });
	await item('발표·내보내기에서 제외').click();
	await expect(row('a')).toHaveAccessibleName(/제외/);
	await expect(row('b')).toHaveAccessibleName(/제외/);
	await expect(page.locator('[data-editor-bar]')).toContainText('발표 1장 · 2장 제외');
	await button(page, '되돌리기').click();
	await expect(row('a')).not.toHaveAccessibleName(/제외/);
	await expect(row('b')).not.toHaveAccessibleName(/제외/);
	await button(page, '다시 실행').click();
	await expect(row('b')).toHaveAccessibleName(/제외/);
	await button(page, '전체 보기').click();
	await tile('b').click();
	await tile('c').click({ modifiers: ['Shift'] });
	await button(page, '고른 슬라이드 메뉴').click();
	await expect(item('모두 다시 포함')).toBeVisible();
	await item('모두 발표·내보내기에서 제외').click();
	await expect(tile('c')).toHaveAccessibleName(/제외/);
	await button(page, '전체 보기 닫기').click();
	expect(await save()).toEqual(talk.segments.map((one) => ({ ...one, skip: true })));
	await present(page).click();
	await expect(page.locator('[data-present-setup]')).toContainText('모든 슬라이드가 제외', wait);
	await expect(button(page, '저장본으로 발표')).toBeDisabled();
	await page.keyboard.press('Escape');
	await row('c').click();
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	const note = page.getByRole('textbox', { name: '슬라이드 노트', exact: true });
	await note.fill('다시 읽을 노트');
	await note.blur();
	expect((await save())[2]).toMatchObject({ skip: true, notes: '다시 읽을 노트' });

	await page.goto(site.url + '/decks/');
	const card = page.locator('[data-deck-id="talk"]');
	await expect(card).toContainText('발표 0장 · 3장 제외', wait);
	await expect(card.getByTestId('deck-present')).toBeDisabled();
	await card.locator('[data-deck-menu]').click();
	await item('내보내기…').click();
	await expect(page.getByTestId('export-state')).toContainText('모든 슬라이드가 제외');
	await expect(button(page, '받기')).toBeDisabled();
	await page.keyboard.press('Escape');
	await card.locator('[data-deck-menu]').click();
	await item('최종본으로 보관…').click();
	await page.getByRole('textbox', { name: '이름', exact: true }).fill('첫 발표');
	await button(page, '보관').click();
	await expect(page.getByRole('dialog')).toContainText('모든 슬라이드가 제외', wait);
	await page.keyboard.press('Escape');

	await page.goto(site.url + '/slides?from=talk');
	await page.locator('[data-slide="talk/b"] [data-slide-open]').click();
	const viewer = page.locator('[data-slide-viewer]');
	await expect(viewer).toContainText('모든 슬라이드가 제외');
	await expect(viewer.getByRole('button', { name: /여기부터 슬라이드 쇼 · 이야기 · 2번/ })).toBeDisabled();
	await expect(viewer.getByRole('button', { name: /여기부터 슬라이드 쇼 · 책 · 2번/ })).toBeEnabled();
	await page.keyboard.press('Escape');

	await open(page, site, talk);
	await button(page, '전체 보기').click();
	await tile('a').click();
	await button(page, '고른 슬라이드 메뉴').click();
	await item('다시 포함').click();
	await expect(tile('a')).not.toHaveAccessibleName(/제외/);
	await button(page, '전체 보기 닫기').click();
	await row('c').click();
	await save();
	await present(page).click();
	await expect(page.locator('[data-present-setup]')).toContainText('뒤에 발표할 슬라이드가 없어 첫 슬라이드 「처음」', wait);
	const tab = await opened(page, () => button(page, '저장본으로 발표').click());
	await expect(slide(tab)).toHaveText('처음', wait);
	await tab.close();
	await row('a').click();
	await row('c').click({ modifiers: ['Shift'] });
	await row('a').click({ button: 'right' });
	await item('모두 다시 포함').click();
	expect(await save()).toEqual([...talk.segments.slice(0, 2), { ...talk.segments[2], notes: '다시 읽을 노트' }]);
});

test('전환을 보다가 제외하면 첫 장면으로 돌아가고 앞 장을 모두 제외해도 전환을 볼 수 없다', async ({ page, site }) => {
	await open(page, site, book);
	const timeline = page.locator('[data-scrub]');
	const row = (id: string) => page.locator('[data-editor-list] [data-segment-id="' + id + '"]');
	const change = async (id: string, name: string) => {
		await row(id).click({ button: 'right' });
		await page.getByRole('menuitem', { name, exact: true }).click();
	};
	await row('b').click();
	await timeline.locator('[data-look]').click();
	await expect(timeline).toHaveAttribute('data-value', '0.5');
	await change('b', '발표·내보내기에서 제외');
	await expect(timeline).toHaveAttribute('data-value', '0');
	await expect(timeline.locator('[data-look]')).toHaveCount(0);
	await expect(timeline).toContainText('발표에서 제외');
	await expect(page.locator('[data-entry="b"]')).toHaveCount(0);
	await change('b', '다시 포함');
	await change('a', '발표·내보내기에서 제외');
	await row('b').click();
	await expect(timeline.locator('[data-look]')).toHaveCount(0);
	await expect(timeline).toContainText('첫 발표 슬라이드');
	await expect(page.locator('[data-entry="b"]')).toHaveCount(0);
	await change('a', '다시 포함');
	await row('b').click();
	await expect(timeline.locator('[data-look]')).toBeEnabled();
});

test('머리줄 내보내기는 저장을 기다리고 고른 장과 무관하게 덱 전체로 열며 닫으면 초점이 돌아온다', async ({ page, site }) => {
	await open(page, site, talk);
	await stop(page, 2).click();
	const bar = page.locator('[data-editor-bar]');
	const download = button(bar, '내보내기');
	const dialog = page.getByRole('dialog', { name: '내보내기' });
	await expect(download).toHaveAttribute('title', '내보내기');
	const saving = Promise.withResolvers<void>();
	await page.route(deck, async (route) => {
		if (route.request().method() === 'PUT') await saving.promise;
		await route.continue();
	});
	await page.getByRole('textbox', { name: '제목', exact: true }).fill('고친 가운데');
	await download.click();
	await expect(download).toHaveAttribute('aria-busy', 'true');
	await expect(dialog).toBeHidden();
	saving.resolve();
	await expect(dialog.getByRole('radio', { name: 'HTML' })).toBeChecked(wait);
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨');
	await dialog.getByRole('radio', { name: 'PDF', exact: true }).check();
	await expect(dialog.getByLabel('슬라이드 범위 지정')).not.toBeChecked();
	await page.keyboard.press('Escape');
	await expect(download).toBeFocused();

	await page.unroute(deck);
	await page.route(deck, (route) => route.request().method() === 'PUT' ? route.fulfill({ status: 500, body: '' }) : route.continue());
	await page.getByRole('textbox', { name: '제목', exact: true }).fill('저장하지 못할 제목');
	await download.click();
	await expect(page.getByText('저장하지 못한 변경이 있어 내보내지 않았습니다.')).toBeVisible();
	await expect(dialog).toBeHidden();
});

/** 다른 덱의 슬라이드를 그림으로 보고 골라 이 덱에 넣고 되돌린 결과를 커밋과 화면에서 본다. */
import { expect, type Locator, type Page } from '@playwright/test';
import { article, button, first, heading, open, order, outline, test, type Site } from './editor-list-fixture.ts';
import { tabTo } from '../helpers/library-e2e.ts';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 15_000 });
test.setTimeout(240_000);

/** 저장 하나에 빌드와 그려 보는 검사가 든다. */
const SAVE = { timeout: 90_000 };
/** 바쁜 기기에서는 덱 하나를 읽는 데도 몇 초가 걸린다. */
const READ = { timeout: 30_000 };
/** 비율과 테마, 덱 전체 글자가 모두 다른 덱이다. */
const tall: DeckJson = {
	...article, id: 'tall', title: '높은 화면', canvas: { w: 1280, h: 800 }, theme: 'plain', type: { scale: 1.2 },
	segments: [...article.segments, ...outline.segments]
};
const empty: DeckJson = { ...article, id: 'empty', title: '빈 덱', segments: [] };
test.use({ more: { decks: [tall, empty], themes: ['plain'] } });

const dialog = (page: Page) => page.getByRole('dialog', { name: '다른 덱에서 슬라이드 가져오기' });
const opener = (page: Page) => button(page, '다른 덱에서 가져오기');
const decks = (page: Page) => dialog(page).getByRole('list', { name: '가져올 덱' }).getByRole('button');
const source = (page: Page, title: string) => decks(page).filter({ hasText: title });
const slide = (page: Page, id: string) => dialog(page).locator(`[data-source-slide="${id}"]`);
const place = (page: Page) => dialog(page).getByRole('combobox', { name: '넣을 위치' });
const chosen = (page: Page) => page.locator('[data-segment-id][aria-pressed="true"]');
const status = (page: Page) => page.locator('[data-save-status]');
const raw = (site: Site, id: string) => site.git('show', `HEAD:decks/${id}/deck.json`);
const deck = async (site: Site, id: string): Promise<DeckJson> => JSON.parse(await raw(site, id));
const titles = ({ segments }: DeckJson) => segments.map(({ props }) => props.title);

test('여러 장을 이어 골라 고른 슬라이드 뒤에 넣고, 한 번에 되돌린다', async ({ page, site }) => {
	const before = [await raw(site, 'book'), await raw(site, 'outline')];
	await open(page, site);
	await heading(page, 'a').click();
	await opener(page).click();
	await expect(dialog(page)).toBeVisible();
	// 이 덱과 빈 덱은 나오지 않는다.
	await expect(decks(page)).toHaveCount(3, READ);
	await expect(source(page, '빈 덱')).toHaveCount(0);
	await expect(place(page)).toHaveText('1번 「처음」 뒤에 넣기');
	await expect(button(dialog(page), '넣기')).toBeDisabled();
	await source(page, '차례').click();
	await expect(source(page, '차례')).toHaveAttribute('aria-current', 'true');
	await slide(page, 'q').click();
	await slide(page, 's').click({ modifiers: ['Shift'] });
	await expect(dialog(page).locator('[aria-pressed="true"]')).toHaveCount(3);
	await expect(dialog(page)).toContainText('이어진 슬라이드 2장 가운데 일부입니다.');
	await slide(page, 'r').click();
	// 빠르게 두 번 눌러도 한 벌만 들어간다.
	await button(dialog(page), '2장 넣기').dblclick();

	await expect(dialog(page)).toHaveCount(0);
	await expect(page.locator('[data-segment-id]')).toHaveCount(5);
	await expect(chosen(page)).toHaveText([/구간 2/, /이어진 장면/]);
	await expect(chosen(page).first()).toBeFocused();
	await expect(status(page)).toHaveText('저장됨', SAVE);
	const added = await deck(site, 'book');
	expect(titles(added)).toEqual(['처음', '구간 2', '이어진 장면', '가운데', '마지막']);
	expect(added.segments.map(({ id }) => id)).not.toEqual(expect.arrayContaining(['q']));
	expect(await raw(site, 'outline')).toBe(before[1]);

	// 이어서 가져오면 방금 넣은 두 장의 뒤에 놓는다.
	await opener(page).click();
	await expect(place(page)).toHaveText('3번 「이어진 장면」 뒤에 넣기');
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);

	await page.keyboard.press('ControlOrMeta+z');
	await expect(page.locator('[data-segment-id]')).toHaveCount(3);
	await expect(status(page)).toHaveText('저장됨', SAVE);
	expect(await raw(site, 'book')).toBe(before[0]);
});

test('비율과 테마가 다른 덱이면 모양을 고르고, 달라지는 것을 적는다', async ({ page, site }) => {
	await open(page, site);
	await opener(page).click();
	await source(page, '높은 화면').click();
	await expect(slide(page, 'opening')).toBeVisible(READ);
	await expect(dialog(page).locator('[data-import-terms]')).toHaveCount(0);
	const bottom = await button(dialog(page), '취소').boundingBox();
	await slide(page, 'opening').click();
	await expect(dialog(page)).toContainText('16:10으로 만든 슬라이드');
	await expect(dialog(page)).toContainText('글꼴과 색은 이 덱의 테마(default)로 바뀝니다. 글자 크기, 글꼴, 굵기는 이 덱을 따릅니다.');
	// 안내가 나와도 누르려던 단추는 제자리에 있다.
	expect(await button(dialog(page), '취소').boundingBox()).toEqual(bottom);
	await expect(dialog(page).getByRole('radio', { name: '모양 그대로' })).toBeChecked();
	await dialog(page).getByRole('radio', { name: '다시 그리기' }).click();
	await place(page).click();
	await page.getByRole('option', { name: '맨 앞' }).click();
	await button(dialog(page), '1장 넣기').click();
	await expect(status(page)).toHaveText('저장됨', SAVE);
	await expect.poll(async () => titles(await deck(site, 'book')), SAVE).toEqual(['글의 시작', '처음', '가운데', '마지막']);
	expect((await deck(site, 'book')).segments[0]?.canvas).toEqual({ w: 1280, h: 800, fit: 'redraw' });
});

test('키보드만으로 덱과 슬라이드를 고르고, 닫으면 연 단추로 돌아간다', async ({ page, site }) => {
	await open(page, site);
	await opener(page).press('Enter');
	await tabTo(page, dialog(page).getByRole('searchbox', { name: '덱 검색' }));
	await page.keyboard.type('차례');
	await expect(decks(page)).toHaveCount(1, READ);
	await page.keyboard.press('ArrowDown');
	await expect(source(page, '차례')).toBeFocused();
	await page.keyboard.press('Enter');
	await tabTo(page, slide(page, 'p'));
	await page.keyboard.press('ArrowDown');
	await expect(slide(page, 's')).toBeFocused();
	await page.keyboard.press('Space');
	await page.keyboard.press('Shift+ArrowRight');
	await expect(slide(page, 't')).toBeFocused();
	await expect(dialog(page).locator('[aria-pressed="true"]')).toHaveCount(2);
	await expect(dialog(page)).not.toContainText('가운데 일부입니다.');
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);
	await expect(opener(page)).toBeFocused();
	await order(page, (await deck(site, 'book')).segments);

	// 다시 열면 앞서 고른 것이 남아 있지 않다.
	await page.keyboard.press('Enter');
	await expect(decks(page)).toHaveCount(3, READ);
	await expect(button(dialog(page), '넣기')).toBeDisabled();
});

test('덱을 읽지 못하면 알리고 다시 읽는다. 창을 연 동안 넣을 자리가 없어지면 다시 고르게 한다', async ({ page, site }) => {
	await page.route((url) => url.pathname === '/decks.json', (route) => route.abort(), { times: 1 });
	await open(page, site, outline);
	await heading(page, 'q').click();
	await opener(page).click();
	await expect(dialog(page).getByRole('status').first()).toContainText('덱 목록을 읽지 못했습니다.', READ);
	await page.route('**/api/decks/book', (route) => route.abort(), { times: 1 });
	await button(dialog(page), '다시 읽기').click();
	await source(page, '책').click();
	await expect(dialog(page).getByRole('alert')).toContainText('이 덱을 읽지 못했습니다.', READ);
	await button(dialog(page), '다시 읽기').click();
	await slide(page, first.id).click(READ);
	await expect(button(dialog(page), '1장 넣기')).toBeEnabled();

	const tab = await page.context().newPage();
	await open(tab, site, outline);
	await heading(tab, 'q').click();
	await button(tab, '슬라이드 삭제').click();
	await expect(status(tab)).toHaveText('저장됨', SAVE);
	await tab.close();
	await expect(place(page)).toHaveText('넣을 위치를 고르세요', SAVE);
	await expect(button(dialog(page), '1장 넣기')).toBeDisabled();
	await place(page).click();
	await page.getByRole('option', { name: '맨 뒤' }).click();
	await expect(button(dialog(page), '1장 넣기')).toBeEnabled();
});

test.describe('휴대폰 폭', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('덱을 고르면 슬라이드가 나오고, 목록으로 돌아갈 수 있고, 손가락으로 누를 크기다', async ({ page, site }) => {
		await open(page, site);
		const tapped = async (target: Locator) => {
			const box = await target.boundingBox();
			if (!box) throw new Error('보이지 않는다');
			expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(390);
			expect(box.y + box.height).toBeLessThanOrEqual(844);
		};
		await opener(page).scrollIntoViewIfNeeded();
		await tapped(opener(page));
		await opener(page).click();
		await expect(decks(page)).toHaveCount(3, READ);
		await expect(place(page)).toBeHidden();
		for (const target of [source(page, '차례'), button(dialog(page), '취소')]) await tapped(target);
		await source(page, '차례').click();
		await expect(slide(page, 'p')).toBeVisible(READ);
		await expect(source(page, '차례')).toBeHidden();
		// 누른 단추가 숨으므로 초점은 새로 나온 화면의 첫머리로 간다.
		await expect(dialog(page).getByRole('heading', { name: '차례' })).toBeFocused();
		await button(dialog(page), '덱 목록으로').click();
		await expect(source(page, '차례')).toBeFocused();
		await source(page, '높은 화면').click();
		// 첫 장을 고르면 아래에 안내가 끼어든다. 고른 슬라이드가 그 뒤로 숨지 않아야 한다.
		const last = slide(page, outline.segments.at(-1)?.id ?? '');
		await last.click(READ);
		await expect(dialog(page).locator('[data-import-terms]')).toBeVisible();
		await expect(last).toBeInViewport({ ratio: 0.99 });
		await last.click();
		await slide(page, 'opening').click();
		const targets = [button(dialog(page), '덱 목록으로'), button(dialog(page), '모두 선택'), place(page), button(dialog(page), '취소'), button(dialog(page), '1장 넣기'),
			dialog(page).getByRole('radio', { name: '모양 그대로' })];
		for (const target of targets) await tapped(target);
		expect(await dialog(page).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
		await button(dialog(page), '1장 넣기').click();
		await expect(chosen(page)).toHaveText([/글의 시작/]);
		await expect(status(page)).toHaveText('저장됨', SAVE);
		// 고르지 않은 「모양 그대로」면 만든 비율만 적는다.
		expect((await deck(site, 'book')).segments.find(({ props }) => props.title === '글의 시작')?.canvas).toEqual({ w: 1280, h: 800 });
	});
});

/** 다른 덱의 슬라이드를 그림으로 보고 골라 이 덱에 넣고 되돌린 결과를 커밋과 화면에서 본다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { article, book, button, first, format, heading, open, order, outline, second, test, type Site } from './editor-list-fixture.ts';
import { tabKey, tabTo } from '../helpers/library-e2e.ts';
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
/** 넣을 위치에 적히는 제목이 휴대폰의 폭보다 길다. */
const wordy: DeckJson = {
	...book, id: 'wordy', title: '긴 제목',
	segments: [{ ...first, props: { title: '휴대폰의 폭보다 훨씬 길어서 넣을 위치를 적는 칸에서 줄여야 하는 받는 덱의 첫 슬라이드 제목' } }, second]
};
test.use({ more: { decks: [tall, empty], themes: ['plain'] } });

const dialog = (page: Page) => page.getByRole('dialog', { name: '다른 덱에서 슬라이드 가져오기' });
const opener = (page: Page) => button(page, '슬라이드 추가');
/** 창은 커지며 열린다. 그 도중에 재면 단추가 실제보다 작다. */
const settled = (page: Page) => dialog(page).evaluate((node) => Promise.all(node.getAnimations().map(({ finished }) => finished)).then(() => undefined));
/** 목록의 「슬라이드 추가」에서 「만든 슬라이드」를 거쳐 창을 연다 */
async function openImport(page: Page) {
	await opener(page).click();
	const browser = page.locator('[data-editor-list] [data-scene-browser]');
	await browser.getByRole('radio', { name: /^만든 슬라이드/ }).click();
	await button(browser, '여러 장 고르기').click();
	await expect(dialog(page)).toBeVisible();
	await expect(browser).toHaveCount(0);
	await settled(page);
}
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
	await openImport(page);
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
	expect(added.segments.map(({ id }) => id).filter((id) => outline.segments.some((row) => row.id === id))).toEqual([]);
	expect(await raw(site, 'outline')).toBe(before[1]);

	// 이어서 가져오면 방금 넣은 두 장의 뒤에 놓는다.
	await openImport(page);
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
	await openImport(page);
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
	const browser = page.locator('[data-scene-browser]');
	await tabTo(page, browser.getByRole('radio', { name: '템플릿' }));
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Space');
	await tabTo(page, button(browser, '여러 장 고르기'));
	await page.keyboard.press('Enter');
	await tabTo(page, dialog(page).getByRole('searchbox', { name: '덱 검색' }));
	await page.keyboard.type('차례');
	await expect(decks(page)).toHaveCount(1, READ);
	await page.keyboard.press('ArrowDown');
	await expect(source(page, '차례')).toBeFocused();
	await page.keyboard.press('ArrowUp');
	await expect(dialog(page).getByRole('searchbox', { name: '덱 검색' })).toBeFocused();
	await page.keyboard.press('ArrowDown');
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
	await openImport(page);
	await expect(decks(page)).toHaveCount(3, READ);
	await expect(button(dialog(page), '넣기')).toBeDisabled();

	// 다른 덱에 같은 id의 슬라이드가 있어도 앞 덱에서 있던 자리로 가지 않는다.
	await source(page, '차례').click();
	await slide(page, 'u').click(READ);
	await source(page, '높은 화면').click();
	await expect(slide(page, 'opening')).toHaveAttribute('tabindex', '0', READ);
	await expect(slide(page, 'u')).toHaveAttribute('tabindex', '-1');

	// 덱 사이는 방향키로 오가고, Tab 한 번이면 목록을 나온다.
	await decks(page).first().focus();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await expect(decks(page).last()).toBeFocused();
	await page.keyboard.press('ArrowUp');
	await expect(decks(page).nth(1)).toBeFocused();
	await page.keyboard.press(tabKey(page));
	await expect(button(dialog(page), '모두 선택')).toBeFocused();
});

test('덱을 읽지 못하면 알리고 다시 읽는다. 창을 연 동안 넣을 자리가 없어지면 다시 고르게 한다', async ({ page, site }) => {
	await page.route((url) => url.pathname === '/decks.json', (route) => route.abort(), { times: 1 });
	await open(page, site, outline);
	await heading(page, 'q').click();
	await openImport(page);
	await expect(dialog(page).getByRole('status').first()).toContainText('덱 목록을 읽지 못했습니다.', READ);
	await page.route('**/api/decks/book', (route) => route.abort(), { times: 1 });
	await button(dialog(page), '다시 읽기').click();
	await source(page, '책').click();
	await expect(dialog(page).getByRole('alert')).toContainText('이 덱을 읽지 못했습니다.', READ);
	await button(dialog(page), '다시 읽기').press('Enter');
	await expect(dialog(page).getByRole('heading', { name: '책' })).toBeFocused();
	await slide(page, first.id).click(READ);
	await expect(button(dialog(page), '1장 넣기')).toBeEnabled();

	const tab = await page.context().newPage();
	await open(tab, site, outline);
	// 고른 자리가 마지막이 되면 맨 뒤이고, 그 뒤에 슬라이드가 다시 생겨도 맨 뒤다.
	await heading(tab, 'r').click();
	await heading(tab, 'u').click({ modifiers: ['Shift'] });
	await button(tab, '슬라이드 4장 삭제').click();
	await expect(place(page)).toHaveText('맨 뒤에 넣기', SAVE);
	await button(tab, '되돌리기').first().click();
	await expect(page.locator('[data-segment-id]')).toHaveCount(6, SAVE);
	await expect(place(page)).toHaveText('맨 뒤에 넣기');
	await place(page).click();
	await page.getByRole('option', { name: /^2번/ }).click();
	await expect(status(tab)).toHaveText('저장됨', SAVE);
	await button(dialog(page), '1장 넣기').focus();

	await heading(tab, 'q').click();
	await button(tab, '슬라이드 삭제').click();
	await expect(status(tab)).toHaveText('저장됨', SAVE);
	await tab.close();
	await expect(place(page)).toHaveText('넣을 위치를 고르세요', SAVE);
	await expect(dialog(page).locator('[data-import-blocked]')).toHaveText('넣을 자리로 고른 슬라이드가 삭제되었습니다. 넣을 위치를 다시 고르세요.');
	await expect(button(dialog(page), '1장 넣기')).toBeDisabled();
	// 넣을 수 없게 되어도 단추에 있던 초점은 남고, 눌러도 넣지 않는다.
	await expect(button(dialog(page), '1장 넣기')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(dialog(page)).toBeVisible();
	await expect(page.locator('[data-segment-id]')).toHaveCount(5);
	await place(page).click();
	await page.getByRole('option', { name: '맨 뒤' }).click();
	await expect(dialog(page).locator('[data-import-blocked]')).toHaveCount(0);
	await expect(button(dialog(page), '1장 넣기')).toBeEnabled();
});

test('빈 덱의 가운데 화면에서도 열고, 저장이 잠기면 까닭을 적고, 닫으면 지금 슬라이드로 간다', async ({ page, site }) => {
	await open(page, site, empty);
	const stage = page.locator('[data-editor-stage] [data-scene-browser]');
	await stage.getByRole('radio', { name: /^만든 슬라이드/ }).click();
	await button(stage, '여러 장 고르기').click();
	await source(page, '차례').click(READ);
	await page.keyboard.press('Escape');
	await expect(button(stage, '여러 장 고르기')).toBeFocused();
	await page.keyboard.press('Enter');
	await source(page, '차례').click(READ);
	await button(dialog(page), '모두 선택').click(READ);
	await button(dialog(page), '6장 넣기').click();
	await expect(chosen(page)).toHaveCount(6);
	await expect(status(page)).toHaveText('저장됨', SAVE);

	await openImport(page);
	await source(page, '책').click(READ);
	await slide(page, first.id).click(READ);
	// 허브 밖에서 파일을 고치면 저장이 잠긴다.
	const file = join(site.root, 'decks/empty/deck.json');
	const kept = await readFile(file, 'utf8');
	await writeFile(file, kept.replace('빈 덱', '밖에서 고친 덱'));
	await expect(dialog(page).locator('[data-import-blocked]')).toContainText('파일이 허브 밖에서 바뀌어 저장을 잠시 멈췄습니다.', SAVE);
	await expect(button(dialog(page), '1장 넣기')).toBeDisabled();
	await writeFile(file, kept);
	await expect(button(dialog(page), '1장 넣기')).toBeEnabled(SAVE);
	await writeFile(file, kept.replace('빈 덱', '밖에서 고친 덱'));
	await expect(button(dialog(page), '1장 넣기')).toBeDisabled(SAVE);
	await button(dialog(page), '취소').click();
	await expect(opener(page)).toBeDisabled();
	await expect(chosen(page).first()).toBeFocused();
});

test.describe('비어 있던 지난 판', () => {
	test.use({ more: {
		past: [{ at: '2026-12-21T10:00:00+09:00', title: '덱 outline 생성', files: { 'decks/outline/deck.json': format({ ...outline, segments: [] }) } }],
		at: '2026-12-24T16:14:00+09:00'
	} });

	test('창을 연 뒤에 나타나면 까닭을 적고, 닫으면 「지금 덱 보기」로 간다', async ({ page, site }) => {
		await open(page, site, outline);
		await button(page, '이력').click();
		const versions = page.getByRole('region', { name: '이력', exact: true }).locator('[data-version]');
		await expect(versions).toHaveCount(2, READ);
		const held = Promise.withResolvers<void>();
		await page.route('**/api/decks/outline/history/*', async (route) => { await held.promise; await route.continue(); });
		await versions.last().click();
		await openImport(page);
		await expect(dialog(page).locator('[data-import-blocked]')).toHaveCount(0);
		held.resolve();
		await expect(dialog(page).locator('[data-import-blocked]')).toContainText('이력을 보고 있어 넣을 수 없습니다.', READ);
		await page.keyboard.press('Escape');
		await expect(dialog(page)).toHaveCount(0);
		await expect(button(page, '지금 덱 보기')).toBeFocused();
	});
});

test('창 위에 뜬 알림의 단추를 누르면 그 일만 하고 창과 고른 슬라이드가 남는다. 알림이 아닌 바깥을 누르면 닫힌다', async ({ page, site }) => {
	await open(page, site);
	await heading(page, 'a').click();
	await heading(page, 'b').click({ modifiers: ['Shift'] });
	await page.keyboard.press('ControlOrMeta+g');
	const merged = page.locator('[data-sonner-toast]').filter({ hasText: '합쳤습니다.' });
	await expect(merged).toBeVisible();
	await expect(page.locator('[data-segment-id]')).toHaveCount(2);
	await openImport(page);
	await source(page, '차례').click(READ);
	await slide(page, 'q').click(READ);
	await slide(page, 'r').click();
	await button(merged, '되돌리기').click();
	await expect(page.locator('[data-segment-id]')).toHaveCount(3);
	await expect(merged).toHaveCount(0);
	await expect(dialog(page).locator('[aria-pressed="true"]')).toHaveCount(2);
	// 알림의 단추가 받은 초점은 창으로 돌아온다. 이어서 키보드를 쓸 수 있다.
	await expect(dialog(page).locator(':focus')).toHaveCount(1);
	await page.mouse.click(8, 450);
	await expect(dialog(page)).toHaveCount(0);
	await order(page, [first, second, ...book.segments.slice(2)]);
});

/** 이어진 두 장을 버전으로 합쳐 「되돌리기」가 달린 알림을 띄운다. 30초 동안 남는다 */
async function mergedToast(page: Page) {
	await heading(page, 'a').click();
	await heading(page, 'b').click({ modifiers: ['Shift'] });
	await page.keyboard.press('ControlOrMeta+g');
	const merged = page.locator('[data-sonner-toast]').filter({ hasText: '합쳤습니다.' });
	await expect(merged).toBeVisible();
	// 알림은 0.4초 동안 미끄러져 들어온다. 그 도중에 재면 자리가 실제보다 아래다
	await merged.evaluate((node) => Promise.allSettled(node.getAnimations().map(({ finished }) => finished)).then(() => undefined));
	return merged;
}
/** 창 아래의 두 단추가 놓인 높이 */
const footing = (page: Page) => dialog(page).locator('[data-slot="dialog-footer"]').getByRole('button').evaluateAll((all) =>
	all.map((one) => Math.round(one.getBoundingClientRect().top)));

for (const [width, height] of [[360, 640], [375, 667], [667, 375], [390, 844]] as const) {
	test.describe(`${width}×${height}`, () => {
		test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

		test('알림이 떠 있어도 창의 단추를 모두 누를 수 있고, 알림이 걷혀도 아래의 단추는 제자리에 있다', async ({ page, site }) => {
			await open(page, site);
			const merged = await mergedToast(page);
			await openImport(page);
			await source(page, '차례').tap(READ);
			await slide(page, 'q').tap(READ);
			const toast = await merged.boundingBox();
			const box = await dialog(page).boundingBox();
			expect(toast && box && toast.y + toast.height).toBeLessThanOrEqual(box?.y ?? 0);
			expect(box && box.y + box.height).toBeLessThanOrEqual(height);
			for (const name of ['모두 선택', '취소', '1장 넣기']) {
				await expect(button(dialog(page), name)).toBeInViewport({ ratio: 1 });
				await button(dialog(page), name).tap({ trial: true });
			}
			const before = await footing(page);
			await button(merged, '알림 닫기').tap();
			await expect(merged).toHaveCount(0);
			expect(await footing(page)).toEqual(before);
			await button(dialog(page), '1장 넣기').tap();
			await expect(dialog(page)).toHaveCount(0);
			await expect(page.locator('[data-segment-id]')).toHaveCount(3);
		});
	});
}

test.describe('눕힌 휴대폰', () => {
	test.use({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true });

	test('스스로 굴리지 않는 작은 창도 알림 아래에 다 들어가고, 가려진 단추는 굴려서 누른다', async ({ page, site }) => {
		await open(page, site);
		const merged = await mergedToast(page);
		await button(page, '발표 준비').tap();
		const ready = page.getByRole('dialog', { name: '발표 준비' });
		await expect(ready).toBeVisible();
		const [toast, box] = [await merged.boundingBox(), await ready.boundingBox()];
		expect(toast && box && toast.y + toast.height).toBeLessThanOrEqual(box?.y ?? 0);
		expect(box && box.y + box.height).toBeLessThanOrEqual(375);
		for (const one of await ready.getByRole('button').all()) await one.tap({ trial: true });
	});
});

test('알림이 둘일 때 앞 알림에 마우스를 올렸다가 곧장 「넣기」로 가서 눌러도 슬라이드가 들어가고, 창을 닫으면 알림이 아래로 돌아온다', async ({ page, site }) => {
	await open(page, site);
	const merged = await mergedToast(page);
	await page.keyboard.press('ControlOrMeta+c');
	await expect(page.locator('[data-sonner-toast]')).toHaveCount(2);
	await openImport(page);
	await source(page, '차례').click(READ);
	await slide(page, 'q').click(READ);
	await page.locator('[data-sonner-toast][data-front="true"]').hover();
	await expect(page.locator('[data-sonner-toast][data-expanded="true"]')).toHaveCount(2);
	const to = await button(dialog(page), '1장 넣기').boundingBox();
	if (!to) throw new Error('보이지 않는다');
	await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
	await page.mouse.down();
	await page.mouse.up();
	await expect(dialog(page)).toHaveCount(0);
	await expect(page.locator('[data-segment-id]')).toHaveCount(3);
	await expect.poll(async () => (await merged.boundingBox())?.y ?? 0).toBeGreaterThan(450);
});

// 두 창은 문서에서 팔레트의 앞과 뒤에 놓인다. 어느 쪽이든 나중에 연 팔레트가 위에 보이고, 알림의 누름에 답한다.
for (const under of ['정리 기록', '다른 덱에서 슬라이드 가져오기']) {
	test(`「${under}」 창 위에 명령 팔레트가 겹쳐 있을 때 알림의 단추를 눌러도 둘 다 남고 찾던 말도 그대로다`, async ({ page, site }) => {
		await open(page, site);
		await heading(page, 'a').click();
		await heading(page, 'b').click({ modifiers: ['Shift'] });
		await page.keyboard.press('ControlOrMeta+g');
		const merged = page.locator('[data-sonner-toast]').filter({ hasText: '합쳤습니다.' });
		await expect(merged).toBeVisible();
		if (under === '정리 기록') await button(page, under).click();
		else await openImport(page);
		const lower = page.getByRole('dialog', { name: under });
		await expect(lower).toBeVisible();
		await page.keyboard.press('ControlOrMeta+k');
		const palette = page.locator('[data-slot="command-input"]');
		// 마우스를 올려 보는 것은 다른 것에 가려진 자리에서 실패한다
		await palette.hover();
		await palette.fill('책');
		await expect(page.locator('[data-slot="command-item"]').filter({ hasText: '책' }).first()).toBeVisible();
		await page.locator('[data-slot="command-item"]').filter({ hasText: '책' }).first().click({ trial: true });
		await button(merged, '되돌리기').click();
		await expect(page.locator('[data-segment-id]')).toHaveCount(3);
		await expect(merged).toHaveCount(0);
		await expect(palette).toHaveValue('책');
		await page.keyboard.press('Escape');
		await expect(palette).toHaveCount(0);
		await expect(lower).toBeVisible();
	});
}

test.describe('휴대폰 폭', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, more: { decks: [tall, empty, wordy], themes: ['plain'] } });

	test('덱을 고르면 슬라이드가 나오고, 목록으로 돌아갈 수 있고, 손가락으로 누를 크기다', async ({ page, site }) => {
		await open(page, site, wordy);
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
		const browser = page.locator('[data-scene-browser]');
		await browser.getByRole('radio', { name: /^만든 슬라이드/ }).click();
		await button(browser, '여러 장 고르기').scrollIntoViewIfNeeded();
		await tapped(button(browser, '여러 장 고르기'));
		await button(browser, '여러 장 고르기').click();
		await expect(decks(page)).toHaveCount(4, READ);
		await settled(page);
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
		await place(page).click();
		const options = page.getByRole('option');
		await expect(options).toHaveCount(3);
		await page.getByRole('listbox').evaluate((node) => Promise.all(node.getAnimations().map(({ finished }) => finished)).then(() => undefined));
		for (const option of await options.all()) await tapped(option);
		await options.last().click();
		await expect(place(page)).toHaveText('맨 뒤에 넣기');
		await button(dialog(page), '1장 넣기').click();
		await expect(chosen(page)).toHaveText([/글의 시작/]);
		await expect(status(page)).toHaveText('저장됨', SAVE);
		// 고르지 않은 「모양 그대로」면 만든 비율만 적는다.
		const added = (await deck(site, 'wordy')).segments.at(-1);
		expect([added?.props.title, added?.canvas]).toEqual(['글의 시작', { w: 1280, h: 800 }]);
	});

	test('창을 연 채 화면을 돌려도 고른 슬라이드가 보이고, 숨은 덱에 있던 초점은 덱 제목으로 간다', async ({ page, site }) => {
		await open(page, site, wordy);
		await openImport(page);
		await expect(decks(page)).toHaveCount(4, READ);
		// 덱을 고르기 전이면 좁은 창에 덱 목록만 남으므로 검색 칸이 초점을 받는다.
		await page.setViewportSize({ width: 844, height: 390 });
		await place(page).focus();
		await page.setViewportSize({ width: 390, height: 844 });
		await expect(dialog(page).getByRole('searchbox', { name: '덱 검색' })).toBeFocused();
		await source(page, '높은 화면').click(READ);
		const last = slide(page, 'u');
		await last.click(READ);
		await expect(last).toBeFocused();
		await page.setViewportSize({ width: 844, height: 390 });
		await expect(source(page, '차례')).toBeVisible();
		await expect(last).toBeInViewport({ ratio: 0.99 });
		await expect(last).toBeFocused();
		await source(page, '높은 화면').focus();
		await page.keyboard.press('ArrowUp');
		await page.setViewportSize({ width: 390, height: 844 });
		await expect(source(page, '차례')).toBeHidden();
		await expect(dialog(page).getByRole('heading', { name: '높은 화면' })).toBeFocused();
	});

	test('창이 열려 있을 때 온 알림을 눌러도 고른 슬라이드가 바뀌거나 들어가지 않고 창이 남는다', async ({ page, site, context }) => {
		await open(page, site);
		await opener(page).click();
		const browser = page.locator('[data-scene-browser]');
		await browser.getByRole('radio', { name: /^만든 슬라이드/ }).click();
		await button(browser, '여러 장 고르기').click();
		await settled(page);
		await source(page, '차례').click(READ);
		await slide(page, 'p').click(READ);
		await slide(page, 'q').click();
		await context.setOffline(true);
		const lost = page.locator('[data-sonner-toast]').filter({ hasText: '연결이 끊겼습니다.' });
		await expect(lost).toBeVisible();
		await lost.evaluate((node) => Promise.all(node.getAnimations().map(({ finished }) => finished)).then(() => undefined));
		const note = await lost.boundingBox();
		if (!note) throw new Error('보이지 않는다');
		await page.touchscreen.tap(note.x + 40, note.y + note.height / 2);
		// 가림막을 쓸어 올리면 창은 그다음 누름을 바깥을 누른 것으로 기다린다. 알림을 누른 것은 거기에 들지 않는다.
		const finger = await context.newCDPSession(page);
		for (const [type, y] of [['touchStart', 830], ['touchMove', 795], ['touchMove', 735], ['touchEnd', null]] as const) {
			await finger.send('Input.dispatchTouchEvent', { type, touchPoints: y === null ? [] : [{ x: 195, y }] });
		}
		await expect(dialog(page)).toBeVisible();
		await button(lost, '알림 닫기').tap();
		await expect(lost).toHaveCount(0);
		await expect(dialog(page).locator('[aria-pressed="true"]')).toHaveCount(2);
		await expect(page.locator('[data-segment-id]')).toHaveCount(3);
	});
});

test.describe('휴대폰을 가로로 든 낮은 화면', () => {
	test.use({ viewport: { width: 568, height: 320 }, hasTouch: true, isMobile: true });

	test('한 장씩 넣는 칸이 보이고, 안내가 나와도 이어 고르고 넣을 수 있다', async ({ page, site }) => {
		await open(page, site);
		await opener(page).click();
		const browser = page.locator('[data-scene-browser]');
		await browser.getByRole('radio', { name: /^만든 슬라이드/ }).click();
		const made = browser.locator('[data-made-slide]').first();
		await made.scrollIntoViewIfNeeded();
		await expect(made).toBeInViewport({ ratio: 0.99 });
		await button(browser, '여러 장 고르기').click();
		await source(page, '높은 화면').click(READ);
		await slide(page, 'opening').click(READ);
		await expect(dialog(page).locator('[data-import-terms]')).toBeVisible();
		await expect(slide(page, 'opening')).toBeInViewport({ ratio: 0.99 });
		await slide(page, 'p').click();
		// 칸의 폭이 달라도 그림 아래의 제목까지 보인다.
		for (const [width, height] of [[1024, 400], [712, 360], [568, 375]] as const) {
			await page.setViewportSize({ width, height });
			await slide(page, 'opening').focus();
			await expect(slide(page, 'opening')).toBeInViewport({ ratio: 0.99 });
		}
		// 저장이 잠겨 까닭이 끼어들어도 초점이 있는 단추는 창 아래로 밀리지 않는다.
		const bring = button(dialog(page), '2장 넣기');
		await bring.focus();
		await page.setViewportSize({ width: 568, height: 320 });
		await expect(bring).toBeInViewport({ ratio: 0.99 });
		const file = join(site.root, 'decks/book/deck.json');
		const kept = await readFile(file, 'utf8');
		await writeFile(file, kept.replace('"title"', ' "title"'));
		await expect(dialog(page).locator('[data-import-blocked]')).toBeVisible(SAVE);
		await expect(bring).toBeFocused();
		await expect(bring).toBeInViewport({ ratio: 0.99 });
		await writeFile(file, kept);
		await expect(bring).toBeEnabled(SAVE);
		// 초점이 있는 칸을 두고 끝까지 굴려 보던 중이면 안내가 끼어들어도 그 자리에 둔다.
		await slide(page, 'opening').focus();
		const list = dialog(page).locator('[data-list-scroll]');
		await list.evaluate((node) => { node.scrollTop = node.scrollHeight; });
		await expect(slide(page, 'opening')).not.toBeInViewport();
		const end = await list.evaluate((node) => node.scrollTop);
		await writeFile(file, kept.replace('"title"', ' "title"'));
		await expect(dialog(page).locator('[data-import-blocked]')).toBeVisible(SAVE);
		await expect(bring).toBeDisabled();
		expect(await list.evaluate((node) => node.scrollTop)).toBe(end);
		await writeFile(file, kept);
		await expect(bring).toBeEnabled(SAVE);
		await bring.click();
		await expect(chosen(page)).toHaveCount(2);

		// 세로로 든 태블릿에서도 창이 화면 끝에 붙지 않는다.
		await page.setViewportSize({ width: 768, height: 1024 });
		await openImport(page);
		const box = await dialog(page).boundingBox();
		expect([box?.x, box?.width]).toEqual([16, 736]);
	});
});

test.describe('긴 덱', () => {
	const long: DeckJson = {
		...article, id: 'long', title: '긴 덱',
		segments: Array.from({ length: 30 }, (_, index) => ({ ...first, id: 'n' + (index + 1), seed: index + 1, props: { title: '쪽 ' + (index + 1) } }))
	};
	test.use({ more: { decks: [long] } });

	test('Home·End와 PageUp·PageDown은 초점을 옮기고 그 칸을 보인다. Shift를 누르면 거기까지 고른다', async ({ page, site }) => {
		await open(page, site);
		await openImport(page);
		await source(page, '긴 덱').click(READ);
		await slide(page, 'n2').focus(READ);
		const at = async (id: string) => {
			await expect(slide(page, id)).toBeFocused();
			await expect(slide(page, id)).toBeInViewport({ ratio: 0.99 });
		};
		await page.keyboard.press('PageDown');
		const focused = Number((await dialog(page).locator('[data-source-slide]:focus').getAttribute('data-source-slide'))?.slice(1));
		// 한 화면보다 멀리 가지 않고 같은 열에 선다.
		expect(focused).toBeGreaterThan(2);
		expect(focused).toBeLessThan(20);
		const columns = await slide(page, 'n1').evaluate((cell) => getComputedStyle(cell.closest('ul') ?? cell).gridTemplateColumns.split(' ').length);
		expect((focused - 2) % columns).toBe(0);
		await at('n' + focused);
		await page.keyboard.press('PageUp');
		await at('n2');
		await page.keyboard.press('End');
		await at('n30');
		// 휠로 굴려 초점이 있는 칸이 화면 밖으로 나갔어도 그 칸이 다시 보인다.
		await slide(page, 'n30').evaluate((cell) => { for (let box = cell.parentElement; box; box = box.parentElement) box.scrollTop = 0; });
		await expect(slide(page, 'n30')).not.toBeInViewport();
		await page.keyboard.press('End');
		await at('n30');
		await page.keyboard.press('Space');
		await expect(dialog(page).locator('[aria-pressed="true"]')).toHaveCount(1);
		await expect(slide(page, 'n30')).toHaveAttribute('aria-pressed', 'true');
		await page.keyboard.press('Shift+Home');
		await at('n1');
		await expect(dialog(page).locator('[aria-pressed="true"]')).toHaveCount(30);
		// 덱 목록도 같다.
		await decks(page).first().focus();
		await page.keyboard.press('End');
		await expect(decks(page).last()).toBeFocused();
		await page.keyboard.press('Home');
		await expect(decks(page).first()).toBeFocused();
		// 「슬라이드 추가」의 두 묶음도 같다.
		await page.keyboard.press('Escape');
		await opener(page).click();
		const browser = page.locator('[data-editor-list] [data-scene-browser]');
		for (const tab of [/^만든 슬라이드/, /^템플릿/]) {
			await browser.getByRole('radio', { name: tab }).click();
			const cells = browser.getByRole('listitem').getByRole('button');
			await cells.first().focus();
			await page.keyboard.press('End');
			await expect(cells.last()).toBeFocused();
			await page.keyboard.press('PageUp');
			await expect(cells.last()).not.toBeFocused();
			await page.keyboard.press('Home');
			await expect(cells.first()).toBeFocused();
		}
	});
});

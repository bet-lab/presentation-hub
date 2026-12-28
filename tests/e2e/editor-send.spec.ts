/** 고른 구간을 다른 덱으로 보내고 되돌린 결과를 두 덱의 커밋과 화면에서 본다. */
import { expect, type Locator, type Page } from '@playwright/test';
import { article, button, heading, open, order, outline, test, type Site } from './editor-list-fixture.ts';
import { drawn } from '../helpers/hub-editing.ts';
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
	...article, id: 'tall', title: '글', canvas: { w: 1280, h: 800 }, theme: 'plain', type: { scale: 1.2 }
};
/** 비율만 다른 덱이다. 보낸 구간의 모양을 견준다. */
const high: DeckJson = { ...article, id: 'high', title: '높은 화면', canvas: { w: 1280, h: 800 } };
const asked = (segment: string) => JSON.stringify({
	id: '83581f51-61ad-4ac4-b882-201a8342c816', at: '2026-12-22T01:00:00.000Z', status: 'open', target: { segment }, text: '제목을 줄여 주세요.'
});
test.use({
	more: { decks: [tall, high], themes: ['plain'], files: { 'decks/outline/requests/83581f51-61ad-4ac4-b882-201a8342c816.json': asked('q') } }
});

const dialog = (page: Page) => page.getByRole('dialog', { name: /다른 덱으로 보내기$/ });
const more = (page: Page, title: string) => button(page, title + ' 메뉴');
const deckRow = (page: Page, text: string) => dialog(page).locator('label').filter({ hasText: text });
const place = (page: Page) => dialog(page).getByRole('combobox', { name: '넣을 위치' });
const go = (page: Page, word: '복사' | '이동') => button(dialog(page).locator('[data-slot="dialog-footer"]'), word);
const toasts = (page: Page) => page.locator('[data-sonner-toast]');
const toast = (page: Page, text: string) => toasts(page).filter({ hasText: text });
const ids = (deck: DeckJson) => deck.segments.map(({ id }) => id);
const titles = (deck: DeckJson) => deck.segments.map(({ props }) => props.title);

/** 고른 구간의 메뉴에서 창을 열고 받는 덱을 고른다. article과 tall은 제목이 같아 id로 가린다. */
async function openSend(page: Page, way: '복사' | '이동', id: string) {
	const now = page.locator('[data-segment-id][aria-current="true"]');
	await now.click({ button: 'right' });
	await page.getByRole('menuitem', { name: `다른 덱으로 ${way}…` }).click();
	await expect(dialog(page).getByRole('radio', { name: way, exact: true })).toBeChecked();
	await deckRow(page, id).click();
	await expect(place(page)).toBeEnabled(READ);
}

async function pickTwo(page: Page) {
	await heading(page, 'q').click();
	await heading(page, 'r').click({ modifiers: ['Shift'] });
	await expect(page.locator('[data-segment-id][aria-pressed="true"]')).toHaveCount(2);
}

const raw = (site: Site, id: string, at = 'HEAD') => site.git('show', `${at}:decks/${id}/deck.json`);
const deck = async (site: Site, id: string, at?: string): Promise<DeckJson> => JSON.parse(await raw(site, id, at));
const head = async (site: Site) => (await site.git('rev-parse', 'HEAD')).trim();

test('보내는 창 위에 뜬 앞 알림의 단추를 눌러도 창과 고른 덱이 남는다', async ({ page, site }) => {
	await open(page, site, outline);
	await heading(page, 'p').click();
	await heading(page, 'q').click({ modifiers: ['Shift'] });
	await page.keyboard.press('ControlOrMeta+g');
	await expect(toast(page, '합쳤습니다.')).toBeVisible();
	await heading(page, 'r').click();
	await openSend(page, '복사', '높은 화면');
	await button(toast(page, '합쳤습니다.'), '되돌리기').click();
	await expect(page.locator('[data-segment-id]')).toHaveCount(6);
	await expect(dialog(page)).toBeVisible();
	await expect(deckRow(page, '높은 화면').getByRole('radio')).toBeChecked();
	await expect(go(page, '복사')).toBeEnabled();
});

test('둘을 옮기는 동안 창이 닫히지 않고, 커밋 하나로 두 덱이 바뀌며, 되돌리기로 두 파일이 처음 바이트가 된다', async ({ page, site }) => {
	const start = await head(site);
	const before = [await raw(site, 'outline'), await raw(site, 'article')];
	await open(page, site, outline);
	await pickTwo(page);
	await openSend(page, '이동', 'article');
	await expect(dialog(page)).toContainText('슬라이드 2장을 다른 덱으로 보내기');
	await expect(dialog(page)).toContainText('열린 요청 1건은 원래 덱에 남습니다.');
	await expect(dialog(page)).not.toContainText('받는 덱은 16:');
	let release = () => {};
	const held = new Promise<void>((done) => { release = done; });
	await page.route('**/api/decks/outline/move', async (route) => { await held; await route.continue(); });
	// 닫히는 동안에만 번쩍이는 경고도 놓치지 않게 누를 때부터 창 안을 지켜본다.
	await dialog(page).evaluate((node) => new MutationObserver(() => {
		const alert = node.querySelector('[role="alert"]');
		if (alert) document.body.dataset.alerted = alert.textContent ?? '';
	}).observe(node, { subtree: true, childList: true }));
	const moving = page.waitForRequest('**/api/decks/outline/move', READ);
	await go(page, '이동').click();
	await expect(button(dialog(page), '이동 중')).toBeVisible();
	await moving;
	await page.keyboard.press('Escape');
	await page.mouse.click(5, 5);
	await expect(button(dialog(page), '취소')).toBeDisabled();
	await expect(dialog(page)).toBeVisible();
	// 잠깐 막힌 동안에는 읽기 전용처럼 보이거나 속성 칸의 안내가 사라져 칸이 밀리지 않는다.
	await expect(page.getByText('읽기 전용')).toHaveCount(0);
	await expect(page.locator('[data-element-hint]')).toBeVisible();
	release();
	await expect(toast(page, '슬라이드 2장을 「글」 덱으로 이동했습니다.')).toBeVisible(SAVE);
	await expect(dialog(page)).toHaveCount(0);
	expect(await page.evaluate(() => document.body.dataset.alerted)).toBeUndefined();
	await expect(heading(page, 's')).toBeFocused();
	await expect(heading(page, 's')).toHaveAttribute('aria-current', 'true');
	await order(page, outline.segments.filter(({ id }) => id !== 'q' && id !== 'r'));
	expect((await site.git('log', '--format=%P', start + '..HEAD')).trim()).toBe(start);
	expect((await site.git('diff', '--name-only', start, 'HEAD')).trim().split('\n')).toEqual(['decks/article/deck.json', 'decks/outline/deck.json']);
	const received = await deck(site, 'article');
	expect(titles(received)).toEqual(['글의 시작', '구간 2', '구간 3']);
	expect(ids(received)).not.toEqual(expect.arrayContaining(['q']));

	await button(toasts(page).first(), '되돌리기').click();
	await expect(toast(page, '되돌렸습니다.')).toBeVisible(SAVE);
	await order(page, outline.segments);
	expect([await raw(site, 'outline'), await raw(site, 'article')]).toEqual(before);
	await expect(button(page, '되돌리기')).toBeDisabled();
	await expect(button(page, '다시 실행')).toBeDisabled();
});

test('옮긴 뒤 ⌘Z로 돌아온 구간은 받는 덱에 남았다고 알리고, 다시 실행하면 그 알림을 걷고, 받는 덱에서 지운다', async ({ page, site }) => {
	const before = await raw(site, 'article');
	await open(page, site, outline);
	await pickTwo(page);
	await openSend(page, '이동', 'article');
	await go(page, '이동').click();
	const sent = toast(page, '이동했습니다.');
	const left = toast(page, '되돌린 슬라이드가 「글」 덱에도 남아 있습니다.');
	await expect(sent).toBeVisible(SAVE);
	// 옮기기 전의 판에 있는 구간은 이 덱에 돌아온 것이 아니다. 받는 덱의 것이 하나뿐인 사본이다
	await button(page, '이력').click();
	await page.locator('[data-version]').nth(1).click();
	await order(page, outline.segments);
	await expect(sent).toBeVisible();
	await expect(left).toHaveCount(0);
	await button(page, '이력 닫기').click();
	await page.keyboard.press('ControlOrMeta+z');
	await expect(left).toBeVisible();
	await expect(sent).toHaveCount(0);
	await order(page, outline.segments);
	await page.keyboard.press('ControlOrMeta+Shift+z');
	await expect(left).toHaveCount(0);
	await page.keyboard.press('ControlOrMeta+z');
	await expect(left).toBeVisible();
	await button(left, '받는 덱에서 삭제').click();
	await expect(toast(page, '「글」 덱에서 삭제했습니다.')).toBeVisible(SAVE);
	expect(await raw(site, 'article')).toBe(before);
	expect(await deck(site, 'outline')).toEqual(outline);
	await expect(button(page, '다시 실행')).toBeDisabled();
	await page.keyboard.press('ControlOrMeta+Shift+z');
	await order(page, outline.segments);

	await openSend(page, '이동', 'article');
	await go(page, '이동').click();
	await expect(sent).toBeVisible(SAVE);
	await page.getByRole('link', { name: '덱', exact: true }).first().click();
	await expect(page).toHaveURL(/\/decks\/?$/);
	await expect(sent).toHaveCount(0);
});

test('제목을 고치고 곧바로 이동하면 저장을 마치고 옮긴다. 받는 덱을 읽는 사이에 다시 연결돼도 막히지 않는다', async ({ page, site }) => {
	const start = await head(site);
	await open(page, site, outline);
	await heading(page, 'q').click();
	const put = Promise.withResolvers<void>();
	const answer = Promise.withResolvers<void>();
	let holding = false;
	await page.route('**/api/decks/outline', async (route) => {
		if (route.request().method() === 'PUT') await put.promise;
		else if (holding) await answer.promise;
		await route.continue();
	});
	const field = page.getByRole('textbox', { name: '제목', exact: true });
	await field.fill('고친 제목');
	await field.press('Enter');
	await openSend(page, '이동', 'article');
	// 누른 뒤 받는 덱을 읽는 사이에 다시 연결돼 편집기가 이 덱을 다시 읽게 한다. 그 답은 받는 덱을 다 읽은 뒤에 준다.
	await page.route('**/api/decks/article', async (route) => {
		holding = true;
		await page.evaluate(() => new Promise<void>((done) => {
			window.dispatchEvent(new Event('online'));
			requestAnimationFrame(() => done());
		}));
		await route.fulfill({ response: await route.fetch(SAVE) });
	}, { times: 1 });
	const read = page.waitForResponse('**/api/decks/article', SAVE);
	await go(page, '이동').click();
	put.resolve();
	await (await read).finished();
	await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
	holding = false;
	answer.resolve();
	await expect(toast(page, '슬라이드 1장을 「글」 덱으로 이동했습니다.')).toBeVisible(SAVE);
	await page.unrouteAll({ behavior: 'ignoreErrors' });
	const [, edited = ''] = (await site.git('log', '--format=%H', start + '..HEAD', '--', 'decks/outline/deck.json')).trim().split('\n');
	expect(titles(await deck(site, 'outline', edited))).toContain('고친 제목');
	expect(titles(await deck(site, 'article'))).toEqual(['글의 시작', '고친 제목']);
});

test('⌘Z로 돌아온 구간을 다른 덱으로 다시 옮겨도 먼저 보낸 덱에 남은 것을 알린다', async ({ page, site }) => {
	await open(page, site, outline);
	await pickTwo(page);
	await openSend(page, '이동', 'article');
	await go(page, '이동').click();
	await expect(toast(page, '「글」 덱으로 이동했습니다.')).toBeVisible(SAVE);
	const back = toast(page, '되돌린 슬라이드가 「글」 덱에도 남아 있습니다.');
	await page.keyboard.press('ControlOrMeta+z');
	await expect(back).toBeVisible();

	await pickTwo(page);
	await openSend(page, '이동', '책');
	await go(page, '이동').click();
	await expect(toast(page, '「책」 덱으로 이동했습니다.')).toBeVisible(SAVE);
	const left = toast(page, '「글」 덱에 보낸 슬라이드가 남아 있습니다.');
	await expect(left).toBeVisible();
	await expect(left.getByRole('button', { name: '받는 덱에서 삭제' })).toHaveCount(0);
	await expect(back).toHaveCount(0);

	await page.keyboard.press('ControlOrMeta+z');
	await expect(button(back, '받는 덱에서 삭제')).toHaveCount(1);
	await expect(left).toHaveCount(0);
	await expect(toast(page, '되돌린 슬라이드가 「책」 덱에도 남아 있습니다.')).toHaveCount(1);
	await page.keyboard.press('ControlOrMeta+Shift+z');
	await expect(left).toHaveCount(1);
	const [, added] = (await deck(site, 'article')).segments;
	// 바쁜 기기에서는 되돌린 것이 이미 저장되기 시작했을 수 있고, 다시 실행한 것까지 저장되기 전에는 떠날지 묻는다.
	// 저장이 30초보다 오래 걸려도 알림이 걷히지 않게 포인터를 올려 둔다.
	await left.hover();
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', SAVE);
	await button(left, '덱 열기').press('Enter');
	await expect(page.locator('[data-deck-editor="article"]')).toBeVisible(SAVE);
	await expect(heading(page, added?.id ?? '')).toHaveAttribute('aria-current', 'true');
});

test('결과를 모르는 알림의 덱 열기는 보낼 때의 받는 덱을 연다', async ({ page, site }) => {
	await open(page, site, outline);
	await heading(page, 'q').click();
	await openSend(page, '이동', 'article');
	// 보낸 요청의 답을 잃고, 결과를 가리려 받는 덱을 읽는 것도 끊긴다.
	await page.route('**/api/decks/outline/move', async (route) => {
		await page.route('**/api/decks/article', (next) => next.abort());
		await route.abort();
	});
	await go(page, '이동').click();
	const unclear = toast(page, '옮겼는지 확인하지 못했습니다. 두 덱을 확인하세요.');
	await expect(unclear).toBeVisible(SAVE);
	await expect(dialog(page)).toHaveCount(0);
	await page.unrouteAll({ behavior: 'ignoreErrors' });
	await openSend(page, '복사', '책');
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);
	await button(unclear, '덱 열기').press('Enter');
	await expect(page.locator('[data-deck-editor="article"]')).toBeVisible(SAVE);
});

test('보내는 동안 편집기를 떠나도 실패를 알리고 받는 덱을 연다', async ({ page, site }) => {
	// 앞으로 가기로 떠날 수 있게 목록에 한 번 다녀온다.
	await open(page, site, outline);
	await page.getByRole('link', { name: '덱', exact: true }).first().click();
	await expect(page).toHaveURL(/\/decks\/?$/);
	await page.goBack();
	await expect(page.locator('[data-deck-editor="outline"]')).toBeVisible(SAVE);
	await heading(page, 'q').click();
	await openSend(page, '복사', '책');
	const held = Promise.withResolvers<void>();
	const asked = Promise.withResolvers<void>();
	await page.route('**/api/decks/book', async (route) => {
		if (route.request().method() !== 'PUT') return route.continue();
		asked.resolve();
		await held.promise;
		await route.fulfill({ status: 422, json: { message: '이 기기에 없는 영상입니다.' } });
	});
	await go(page, '복사').click();
	await asked.promise;
	await page.goForward();
	await expect(page).toHaveURL(/\/decks\/?$/);
	await expect(dialog(page)).toHaveCount(0);
	held.resolve();
	const failed = toast(page, '「책」 덱으로 복사하지 못했습니다. 이 기기에 없는 영상입니다.');
	await expect(failed).toBeVisible(READ);
	await page.unrouteAll({ behavior: 'ignoreErrors' });
	await button(failed, '덱 열기').press('Enter');
	await expect(page.locator('[data-deck-editor="book"]')).toBeVisible(SAVE);
});

test('자리를 고르는 사이 받는 덱이 바뀌면 보내지 않고 자리를 다시 고르게 하고, 덱 열기는 새 구간을 연다', async ({ page, site }) => {
	await open(page, site, outline);
	await heading(page, 'q').click();
	await openSend(page, '복사', 'article');
	await expect(dialog(page)).not.toContainText('원래 덱에 남습니다');
	await place(page).click();
	await expect(page.getByRole('option')).toHaveText(['맨 앞', '맨 뒤']);
	await page.keyboard.press('Escape');
	await deckRow(page, '책').click();
	await expect(place(page)).toBeEnabled(READ);
	await place(page).click();
	await page.getByRole('option', { name: '1번 「처음」 뒤' }).click();
	const url = site.url + '/api/decks/book';
	const file = await page.request.get(url);
	const next: DeckJson = await file.json();
	next.segments.shift();
	const put = await page.request.put(url, {
		data: JSON.stringify(next), ...SAVE,
		headers: { 'If-Match': file.headers().etag ?? '', Origin: site.url, 'Content-Type': 'application/json', 'X-Deck-Operations': 'remove' }
	});
	expect(put.status()).toBe(204);
	const kept = await raw(site, 'book');
	await go(page, '복사').click();
	await expect(dialog(page).getByRole('alert')).toHaveText('받는 덱이 그 사이 바뀌었습니다. 넣을 위치를 확인하고 다시 누르세요.');
	await expect(place(page)).toHaveText('위치를 고르세요');
	await expect(deckRow(page, '책')).toContainText('슬라이드 2장');
	await expect(go(page, '복사')).toBeDisabled();
	expect(await raw(site, 'book')).toBe(kept);
	await place(page).click();
	await page.getByRole('option', { name: '맨 앞' }).click();
	await go(page, '복사').click();
	const sent = toast(page, '슬라이드 1장을 「책」 덱으로 복사했습니다.');
	await expect(sent).toBeVisible(SAVE);
	const [added] = (await deck(site, 'book')).segments;
	expect(added?.props.title).toBe('구간 2');
	await button(sent, '덱 열기').click();
	await expect(page.locator('[data-deck-editor="book"]')).toBeVisible(SAVE);
	await expect(heading(page, added?.id ?? '')).toHaveAttribute('aria-current', 'true');
});

/** 무대에서 제목이 장면 상자 안에 놓인 자리와 크기. 상자는 만든 비율로 줄인 틀이고 없으면 무대 전체다. */
async function shape(page: Page) {
	const stage = page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert])');
	const title = stage.getByRole('heading', { name: '구간 2' });
	await expect(title).toBeVisible(SAVE);
	return title.evaluate((node) => {
		const box = node.closest('.ph-fit') ?? node.closest('.ph-theme');
		if (!box) throw new Error('장면 상자가 없다');
		const [a, b] = [node.getBoundingClientRect(), box.getBoundingClientRect()];
		return { ratio: b.width / b.height, x: (a.x - b.x) / b.width, y: (a.y - b.y) / b.height, w: a.width / b.width, h: a.height / b.height };
	});
}

test('비율이 다른 덱으로 복사하면 모양이 같고, 붙여 넣은 구간은 알림에서 다시 그리며, 복사는 편집기를 떠나도 되돌린다', async ({ page, site }) => {
	const before = await raw(site, 'high');
	await open(page, site, outline);
	await heading(page, 'q').click();
	await drawn(page, 'q');
	const here = await shape(page);
	await openSend(page, '복사', 'tall');
	await expect(dialog(page)).toContainText('받는 덱은 16:10입니다');
	await expect(dialog(page).getByRole('radio', { name: '모양 그대로' })).toBeChecked();
	await expect(dialog(page)).toContainText('글꼴과 색은 받는 덱의 테마(plain)로 바뀝니다.');
	await expect(dialog(page)).toContainText('글자 크기, 글꼴, 굵기는 받는 덱을 따릅니다.');
	await deckRow(page, '높은 화면').click();
	await expect(place(page)).toBeEnabled(READ);
	await expect(dialog(page)).toContainText('받는 덱은 16:10입니다');
	await expect(dialog(page)).not.toContainText('따릅니다.');
	await go(page, '복사').click();
	const sent = toast(page, '복사했습니다.');
	await expect(sent).toBeVisible(SAVE);
	const added = (await deck(site, 'high')).segments.at(-1);
	expect(added?.canvas).toEqual({ w: 1280, h: 720 });

	const tab = await page.context().newPage();
	await tab.goto(`${site.url}/decks/high/edit?segment=${added?.id}&beat=0`);
	await drawn(tab, added?.id ?? '');
	const there = await shape(tab);
	expect(here.ratio).toBeCloseTo(16 / 9, 2);
	for (const key of ['ratio', 'x', 'y', 'w', 'h'] as const) expect(there[key], key).toBeCloseTo(here[key], 2);
	await tab.close();

	await page.getByRole('link', { name: '덱', exact: true }).first().click();
	await expect(page).toHaveURL(/\/decks\/?$/);
	await button(sent, '되돌리기').click();
	await expect(toast(page, '되돌렸습니다.')).toBeVisible(SAVE);
	expect(await raw(site, 'high')).toBe(before);

	await open(page, site, outline);
	await heading(page, 'q').press('Enter');
	await page.keyboard.press('ControlOrMeta+c');
	await expect(toast(page, '복사했습니다.')).toBeVisible();
	await open(page, site, tall);
	await heading(page, 'opening').press('Enter');
	await page.keyboard.press('ControlOrMeta+v');
	const pasted = toast(page, '16:9로 만든 슬라이드라 모양 그대로 가운데에 놓았습니다.');
	await expect(pasted).toBeVisible();
	await button(pasted, '다시 그리기').click();
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', SAVE);
	await expect.poll(async () => (await deck(site, 'tall')).segments.at(-1)?.canvas, SAVE).toEqual({ w: 1280, h: 720, fit: 'redraw' });
});

/** 덱의 답에서 쓰기 권한만 바꾼다. */
const lock = (page: Page, id: string) => page.route('**/api/decks/' + id, async (route) => {
	const response = await route.fetch();
	await route.fulfill({ response, headers: { ...response.headers(), 'x-deck-writable': '0' } });
});

test('읽기 전용 덱에서는 복사만 되고, 받는 덱이 읽기 전용이면 까닭을 적는다', async ({ page, site }) => {
	await lock(page, 'outline');
	await lock(page, 'book');
	await page.goto(site.url + '/decks/outline/edit');
	await expect(page.locator('[data-deck-editor="outline"]')).toBeVisible(SAVE);
	await order(page, outline.segments);
	await heading(page, 's').click();
	await heading(page, 's').click({ button: 'right' });
	await expect(page.getByRole('menuitem', { name: '다른 덱으로 이동…' })).toHaveAttribute('aria-disabled', 'true');
	await page.getByRole('menuitem', { name: '다른 덱으로 복사…' }).click();
	await expect(dialog(page).getByRole('radio', { name: '이동', exact: true })).toBeDisabled();
	await expect(dialog(page)).toContainText('이어진 슬라이드 2장 가운데 일부입니다.');
	await deckRow(page, '책').click();
	await expect(dialog(page).getByRole('alert')).toHaveText('받는 덱은 읽기 전용입니다.', READ);
	await expect(go(page, '복사')).toBeDisabled();
	await dialog(page).getByRole('searchbox', { name: '덱 검색' }).fill('artic');
	await expect(dialog(page).getByRole('radiogroup', { name: '받는 덱' }).getByRole('radio')).toHaveCount(2);
	await deckRow(page, 'article').click();
	await go(page, '복사').click();
	await expect(toast(page, '「글」 덱으로 복사했습니다.')).toBeVisible(SAVE);
	const received = await deck(site, 'article');
	expect(titles(received)).toEqual(['글의 시작', '이어진 장면']);
	expect(['pair', undefined]).not.toContain(received.segments.at(-1)?.part);
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('키보드만으로 창을 열어 보내고, 닫으면 메뉴를 연 단추로 돌아간다', async ({ page, site }) => {
	await open(page, site, outline);
	await heading(page, 'p').press('Enter');
	const menu = more(page, '구간 1');
	await expect(menu).toBeEnabled();
	await menu.press('Enter');
	await expect(page.getByRole('menu', { name: '슬라이드 메뉴' })).toBeVisible();
	const item = page.getByRole('menuitem', { name: '다른 덱으로 이동…' });
	for (let i = 0; i < 8 && !await item.evaluate((node) => node === document.activeElement); i++) await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(dialog(page)).toBeVisible();
	await expect.poll(() => dialog(page).evaluate((node) => node.contains(document.activeElement))).toBe(true);
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);
	await expect(menu).toBeFocused();

	await page.keyboard.press('Enter');
	await expect(item).toBeVisible();
	for (let i = 0; i < 8 && !await item.evaluate((node) => node === document.activeElement); i++) await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await tabTo(page, dialog(page).getByRole('searchbox', { name: '덱 검색' }));
	await page.keyboard.type('책');
	await tabTo(page, dialog(page).getByRole('radio', { name: /^책/ }));
	await page.keyboard.press('Space');
	await expect(place(page)).toBeEnabled(READ);
	await tabTo(page, place(page));
	await page.keyboard.press('Enter');
	await page.keyboard.press('Home');
	await page.keyboard.press('Enter');
	await expect(place(page)).toHaveText('맨 앞');
	await tabTo(page, go(page, '이동'));
	await page.keyboard.press('Enter');
	await expect(toast(page, '슬라이드 1장을 「책」 덱으로 이동했습니다.')).toBeVisible(SAVE);
	await expect(heading(page, 'q')).toBeFocused();
	expect(titles(await deck(site, 'book'))).toEqual(['구간 1', '처음', '가운데', '마지막']);
});

for (const [screen, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['휴대폰', { width: 390, height: 844 }]] as const) {
	test(`덱 목록이 늦게 오거나 검색해 줄이 바뀌어도 단추는 제자리에 있다(${screen})`, async ({ page, site }) => {
		await page.setViewportSize(viewport);
		await open(page, site, outline);
		const held = Promise.withResolvers<void>();
		await page.route((url) => url.pathname === '/decks.json', async (route) => { await held.promise; await route.continue(); });
		await heading(page, 'q').click();
		await page.locator('[data-segment-id][aria-current="true"]').click({ button: 'right' });
		await page.getByRole('menuitem', { name: '다른 덱으로 복사…' }).click();
		await expect(dialog(page).getByRole('status')).toHaveText('덱 목록을 읽는 중입니다.');
		await dialog(page).evaluate((box) => Promise.all(box.getAnimations().map((motion) => motion.finished)));
		const cancel = button(dialog(page), '취소');
		const before = await cancel.boundingBox();
		held.resolve();
		await expect(deckRow(page, 'tall')).toBeVisible(READ);
		expect(await cancel.boundingBox()).toEqual(before);
		await dialog(page).getByRole('searchbox', { name: '덱 검색' }).fill('없는 이름');
		await expect(dialog(page).getByRole('status')).toHaveText('맞는 덱이 없습니다.');
		expect(await cancel.boundingBox()).toEqual(before);
		// 받는 덱의 글자 설정은 덱을 다 읽어야 안다
		await dialog(page).getByRole('searchbox', { name: '덱 검색' }).fill('');
		const read = Promise.withResolvers<void>();
		await page.route((url) => url.pathname.startsWith('/decks/tall'), async (route) => { await read.promise; await route.continue(); });
		await deckRow(page, 'tall').click();
		await expect(place(page)).toBeDisabled();
		const chosen = await cancel.boundingBox();
		read.resolve();
		await expect(dialog(page)).toContainText('글자 크기, 글꼴, 굵기는 받는 덱을 따릅니다.', READ);
		expect(await cancel.boundingBox()).toEqual(chosen);
		await cancel.click();
		await expect(dialog(page)).toHaveCount(0);
	});
}

test.describe('휴대폰 폭', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('창과 알림이 화면 안에 들고 손가락으로 누를 크기다', async ({ page, site }) => {
		await open(page, site, outline);
		await heading(page, 'q').click();
		await openSend(page, '이동', 'tall');
		await expect(dialog(page)).toContainText('받는 덱은 16:10입니다');
		const inside = async (target: Locator) => {
			const box = await target.boundingBox();
			if (!box) throw new Error('보이지 않는다');
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(390);
			expect(box.y + box.height).toBeLessThanOrEqual(844);
			return box;
		};
		await inside(dialog(page));
		expect(await dialog(page).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
		expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
		const tapped = async (target: Locator) => expect(Math.round((await target.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
		// 덱 줄과 창 가운데는 스크롤하는 칸 안에 있다
		for (const row of await dialog(page).locator('label').filter({ has: page.locator('input[type=radio]') }).all()) await tapped(row);
		for (const target of [...await dialog(page).getByRole('radio', { name: /^(복사|이동|모양 그대로|다시 그리기)$/ }).all(), place(page)]) await tapped(target);
		for (const target of [go(page, '이동'), button(dialog(page), '취소'), button(dialog(page), '닫기')]) {
			await inside(target);
			await tapped(target);
		}
		await go(page, '이동').click();
		const sent = toast(page, '이동했습니다.');
		await expect(sent).toBeVisible(SAVE);
		// 미끄러져 들어오는 동안에는 아직 화면 밖이다
		await expect(async () => { await inside(sent); }).toPass({ timeout: 10_000 });
		for (const name of ['되돌리기', '덱 열기']) await inside(button(sent, name));
	});
});

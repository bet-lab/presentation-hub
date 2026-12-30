/** 전체 보기에서 순서를 바꾼 결과가 목록, 편집 이력, 저장된 덱에 똑같이 남는지 확인한다. */
import { expect, type Locator, type Page, type Request } from '@playwright/test';
import { book, button, first, open, order, outline, saved, test } from './editor-list-fixture.ts';
import type { DeckJson, SegmentJson } from '../../src/slices/deck-editing/index.ts';

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);

const slide = (id: string, title: string, more: Partial<SegmentJson> = {}): SegmentJson => ({ ...first, id, props: { title }, ...more });
/** 옮길 두 장에 노트와 장면이 있다 */
const letters: DeckJson = {
	...book, id: 'letters', title: '글자', segments: [
		slide('a', '에이'), slide('b', '비', { notes: '비의 노트', beats: [{ at: 0.5 }] }), slide('c', '시'), slide('d', '디', { notes: '디의 노트' }), slide('e', '이')
	]
};
const twins: DeckJson = { ...book, id: 'twins', title: '쌍둥이', segments: [slide('x1', '같은 글'), slide('x2', '같은 글'), slide('y', '다른 글')] };
const long: DeckJson = { ...book, id: 'long', title: '긴 책', segments: Array.from({ length: 64 }, (_, index) => slide('n' + (index + 1), index + 1 + '번째', { seed: index })) };

const panel = (page: Page) => page.locator('[data-slide-grid]');
const tile = (page: Page, id: string) => panel(page).locator('[data-segment-id="' + id + '"]');
const cell = (page: Page, id: string) => panel(page).locator('li').filter({ has: page.locator('[data-segment-id="' + id + '"]') });
const status = (page: Page) => panel(page).locator('[data-grid-status]');
const search = (page: Page) => panel(page).getByRole('searchbox', { name: '전체 보기에서 슬라이드 검색' });
const row = (page: Page, id: string) => page.locator('[data-editor-list] [data-segment-id="' + id + '"]');
const read = (of: Locator) => of.evaluateAll((items) => items.map((item) => item.getAttribute('data-segment-id')));
const inGrid = (page: Page, ids: string[]) => expect.poll(() => read(panel(page).locator('[data-segment-id]'))).toEqual(ids);
const picked = (page: Page, ids: string[]) => expect.poll(() => read(panel(page).locator('[aria-pressed="true"]'))).toEqual(ids);
const names = (deck: DeckJson) => deck.segments.map(({ id }) => id);
const arranged = (deck: DeckJson, ids: string[]): DeckJson => ({ ...deck, segments: ids.flatMap((id) => deck.segments.filter((segment) => segment.id === id)) });

async function spread(page: Page) {
	await button(page, '전체 보기').click();
	await expect(panel(page)).toBeVisible();
}
/** 칸의 왼쪽이나 오른쪽 가장자리까지 끌고 가 놓을 선을 확인한다. 놓지는 않는다. */
async function hold(page: Page, source: string, target: string, side: 'before' | 'after') {
	const from = await tile(page, source).boundingBox(), to = await tile(page, target).boundingBox();
	if (!from || !to) throw new Error('끌 자리를 찾지 못했다');
	await page.mouse.move(from.x + from.width / 2, from.y + from.height / 3);
	await page.mouse.down();
	await page.mouse.move(to.x + (side === 'before' ? 8 : to.width - 8), to.y + to.height / 3, { steps: 20 });
	await expect(cell(page, target)).toHaveAttribute('data-drop', side);
	await expect(panel(page).locator('[data-drop]')).toHaveCount(1);
}

test.describe('떨어진 여러 장', () => {
	test.use({ more: { decks: [letters, twins] } });
	const moved = ['a', 'c', 'e', 'b', 'd'];

	test('떨어진 두 장을 끌어 맨 뒤로 옮기면 상대 순서와 노트, 장면이 남고, 되돌리고 다시 실행한 뒤 다시 열어도 같다', async ({ page, site }) => {
		await open(page, site, letters);
		await spread(page);
		await inGrid(page, names(letters));
		await expect(tile(page, 'b')).toContainText('장면 2개');
		await tile(page, 'b').click();
		await tile(page, 'd').click({ modifiers: ['ControlOrMeta'] });
		await picked(page, ['b', 'd']);
		await expect(status(page)).toHaveText('2장 선택');

		await hold(page, 'd', 'e', 'after');
		await expect(status(page)).toHaveText('슬라이드 2장맨 뒤, 5번 다음에 놓습니다.');
		await page.keyboard.press('Escape');
		await page.mouse.up();
		await inGrid(page, names(letters));
		await picked(page, ['b', 'd']);
		await expect(panel(page)).toBeVisible();

		await hold(page, 'b', 'e', 'after');
		await page.mouse.up();
		await inGrid(page, moved);
		await picked(page, ['b', 'd']);
		await button(page, '되돌리기').click();
		await inGrid(page, names(letters));
		await button(page, '다시 실행').click();
		await inGrid(page, moved);

		await button(page, '전체 보기 닫기').click();
		await expect(panel(page)).toHaveCount(0);
		await expect(button(page, '전체 보기')).toBeFocused();
		await saved(page, site, arranged(letters, moved));
		await page.keyboard.press('ControlOrMeta+z');
		await order(page, letters.segments);
	});

	test('키보드만으로 떨어진 두 장을 골라 옮기고 취소하고 한 자리씩 옮긴다', async ({ page, site }) => {
		await open(page, site, letters);
		await button(page, '전체 보기').focus();
		await page.keyboard.press('Enter');
		await expect(tile(page, 'a')).toBeFocused();
		await page.keyboard.press('ArrowRight');
		await expect(tile(page, 'b')).toBeFocused();
		await page.keyboard.press('Shift+ArrowRight');
		await page.keyboard.press('Shift+ArrowRight');
		await picked(page, ['b', 'c', 'd']);
		await tile(page, 'c').click({ modifiers: ['ControlOrMeta'] });
		await picked(page, ['b', 'd']);
		await tile(page, 'b').focus();

		await page.keyboard.press('Space');
		await page.keyboard.press('End');
		await expect(cell(page, 'e')).toHaveAttribute('data-drop', 'after');
		await page.keyboard.press('Escape');
		await inGrid(page, names(letters));
		await expect(tile(page, 'b')).toBeFocused();

		await page.keyboard.press('Space');
		await page.keyboard.press('ArrowRight');
		await expect(panel(page).locator('[data-drop]')).toHaveCount(1);
		await page.keyboard.press('End');
		await page.keyboard.press('Space');
		await inGrid(page, moved);
		await expect(tile(page, 'b')).toBeFocused();
		await page.keyboard.press('Alt+ArrowLeft');
		await inGrid(page, ['a', 'c', 'b', 'd', 'e']);
		await page.keyboard.press('ControlOrMeta+z');
		await inGrid(page, moved);
		await button(panel(page), '슬라이드 앞으로 이동').click();
		await inGrid(page, ['a', 'c', 'b', 'd', 'e']);
		// 목록의 단축키도 격자에서 그대로 듣는다
		await tile(page, 'b').focus();
		await page.keyboard.press('Delete');
		await inGrid(page, ['a', 'c', 'e']);
		await expect(tile(page, 'e')).toBeFocused();
		await page.keyboard.press('ControlOrMeta+z');
		await inGrid(page, ['a', 'c', 'b', 'd', 'e']);
	});

	test('찾는 동안 가려진 고른 슬라이드가 함께 움직인다고 알리고 전체 순서에서 놓을 자리를 말한다', async ({ page, site }) => {
		await open(page, site, letters);
		await spread(page);
		await tile(page, 'b').click();
		await tile(page, 'd').click({ modifiers: ['ControlOrMeta'] });
		await search(page).fill('이');
		await inGrid(page, ['a', 'e']);
		await search(page).fill('비');
		await inGrid(page, ['b']);
		await expect(status(page)).toHaveText('2장 선택 · 1장은 검색에 가려져 있고, 옮기면 함께 움직입니다.');
		await search(page).fill('노트');
		await inGrid(page, ['b', 'd']);
		await search(page).fill('');
		await tile(page, 'a').click();
		await search(page).fill('이');
		await hold(page, 'a', 'e', 'before');
		await expect(status(page)).toContainText('4번과 5번 사이에 놓습니다. 4번은 검색에 가려져 있습니다.');
		await page.mouse.up();
		await search(page).fill('');
		await inGrid(page, ['b', 'c', 'd', 'a', 'e']);
	});

	test('내용이 같은 두 장을 따로 옮긴다', async ({ page, site }) => {
		await open(page, site, twins);
		await spread(page);
		await hold(page, 'x1', 'y', 'after');
		await page.mouse.up();
		await inGrid(page, ['x2', 'y', 'x1']);
		await picked(page, ['x1']);
		await button(page, '전체 보기 닫기').click();
		await saved(page, site, arranged(twins, ['x2', 'y', 'x1']));
	});
});

test('이어진 슬라이드의 일부를 옮기면 확정하기 전에 묻고, 취소하거나 함께 옮기거나 고른 것만 옮긴다', async ({ page, site }) => {
	const ask = page.locator('[data-linked-move]');
	await open(page, site, outline);
	await spread(page);
	await hold(page, 's', 'p', 'before');
	await page.mouse.up();
	await expect(ask).toContainText('이어진 슬라이드의 연결이 끊깁니다');
	await expect(ask).toContainText('4번만 옮기면');
	await inGrid(page, names(outline));
	await button(ask, '취소').click();
	await inGrid(page, names(outline));
	await expect(tile(page, 's')).toBeFocused();
	await expect(button(page, '되돌리기')).toBeDisabled();
	// 닫히는 창의 배경막이 다 걷힌 뒤에야 다시 끌 수 있다
	await expect(page.locator('[data-slot="dialog-overlay"]')).toHaveCount(0);

	await hold(page, 's', 'p', 'before');
	await page.mouse.up();
	await button(ask, '함께 옮기기').click();
	await inGrid(page, ['s', 't', 'p', 'q', 'r', 'u']);
	await page.keyboard.press('ControlOrMeta+z');
	await inGrid(page, names(outline));

	// 목록에서도 같은 것을 묻는다
	await button(page, '전체 보기 닫기').click();
	await row(page, 't').click();
	await page.keyboard.press('Alt+ArrowDown');
	await expect(ask).toBeVisible();
	await button(ask, '고른 것만 옮기기').click();
	await order(page, arranged(outline, ['p', 'q', 'r', 's', 'u', 't']).segments);
});

test.describe('슬라이드가 많은 덱', () => {
	test.use({ more: { decks: [long] } });

	test('그림은 두 장씩만 청하고, 한 장을 편집하고 돌아오면 보던 자리와 고른 것이 그대로다', async ({ page, site }) => {
		// 목록과 격자가 같은 그림을 나눠 쓰고, 한 번에 두 장까지만 청한다
		const flying = new Set<Request>();
		let most = 0;
		page.on('request', (request) => {
			if (!request.url().includes('/decks/long/picture?')) return;
			flying.add(request);
			most = Math.max(most, flying.size);
		});
		for (const event of ['requestfinished', 'requestfailed'] as const) page.on(event as 'requestfinished', (request) => { flying.delete(request); });
		await open(page, site, long);
		await spread(page);
		const box = panel(page).locator('[data-list-scroll]');
		await expect(panel(page).locator('li').first().locator('[data-picture]')).toHaveAttribute('data-picture', 'drawn', { timeout: 45_000 });
		expect(await panel(page).locator('[data-picture="waiting"]').count()).toBeGreaterThan(20);

		await tile(page, 'n40').scrollIntoViewIfNeeded();
		await tile(page, 'n40').click();
		await tile(page, 'n42').click({ modifiers: ['ControlOrMeta'] });
		const top = await box.evaluate((node) => node.scrollTop);
		expect(top).toBeGreaterThan(0);
		await tile(page, 'n40').focus();
		await page.keyboard.press('Enter');
		await expect(panel(page)).toHaveCount(0);
		await expect(row(page, 'n40')).toBeFocused();
		await expect(row(page, 'n40')).toHaveAttribute('aria-current', 'true');
		await spread(page);
		await expect(tile(page, 'n40')).toBeFocused();
		expect(await box.evaluate((node) => node.scrollTop)).toBe(top);
		// 고른 것 가운데 하나를 두 번 눌러 편집해도 함께 고른 것이 남는다
		await picked(page, ['n40', 'n42']);
		await tile(page, 'n42').dblclick();
		await expect(panel(page)).toHaveCount(0);
		await expect(row(page, 'n42')).toHaveAttribute('aria-current', 'true');
		await expect(page.locator('[data-chosen-count]')).toHaveText('2장 선택');
		await spread(page);
		await picked(page, ['n40', 'n42']);
		// 여럿을 골랐으면 먼저 지금 슬라이드 하나로 줄이고, 한 번 더 누르면 닫는다
		await picked(page, ['n40', 'n42']);
		await page.keyboard.press('Escape');
		await picked(page, ['n42']);
		await page.keyboard.press('Escape');
		await expect(panel(page)).toHaveCount(0);
		await spread(page);
		await tile(page, 'n41').dblclick();
		await expect(panel(page)).toHaveCount(0);
		await expect(row(page, 'n41')).toBeFocused();
		expect(most).toBeGreaterThan(0);
		expect(most).toBeLessThanOrEqual(2);
	});

	test('끌다가 격자 아래 끝에 멈추면 격자가 밀리고, 선이 가리키는 자리에 놓인다', async ({ page, site }) => {
		await open(page, site, long);
		await spread(page);
		const box = panel(page).locator('[data-list-scroll]');
		const area = await box.boundingBox(), from = await tile(page, 'n2').boundingBox();
		if (!area || !from) throw new Error('끌 자리를 찾지 못했다');
		await page.mouse.move(from.x + 40, from.y + 40);
		await page.mouse.down();
		await page.mouse.move(from.x + 40, area.y + area.height - 6, { steps: 20 });
		await expect.poll(() => box.evaluate((node) => node.scrollTop), { timeout: 15_000 }).toBeGreaterThan(300);
		await page.mouse.move(from.x + 40, area.y + area.height / 2, { steps: 5 });
		const line = panel(page).locator('[data-drop]');
		await expect(line).toHaveCount(1);
		const id = await line.locator('[data-segment-id]').getAttribute('data-segment-id');
		const side = await line.getAttribute('data-drop');
		await page.mouse.up();
		const left = names(long).filter((name) => name !== 'n2');
		const at = left.indexOf(String(id)) + (side === 'after' ? 1 : 0);
		await inGrid(page, [...left.slice(0, at), 'n2', ...left.slice(at)]);
	});
});

test.describe('손가락 화면', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, more: { decks: [letters] } });

	test('두 줄로 펼쳐 길게 눌러 고르고 단추로 옮기며, 누르면 그 슬라이드의 편집으로 간다', async ({ page, site }) => {
		await open(page, site, letters);
		await button(page, '목록').tap();
		await button(page, '전체 보기').tap();
		await expect(panel(page)).toBeVisible();
		const [a, b, c] = await Promise.all(['a', 'b', 'c'].map((id) => tile(page, id).boundingBox()));
		expect(b?.y).toBe(a?.y);
		expect(c?.y).toBeGreaterThan(a?.y ?? 0);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
		const press = await tile(page, 'b').boundingBox();
		if (!press) throw new Error('누를 자리를 찾지 못했다');
		const touch = await page.context().newCDPSession(page);
		await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: press.x + 60, y: press.y + 40 }] });
		await page.waitForTimeout(700);
		await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await picked(page, ['b']);
		await tile(page, 'd').tap();
		await picked(page, ['b', 'd']);
		for (const name of ['선택 해제', '전체 보기 닫기', '슬라이드 앞으로 이동', '슬라이드 뒤로 이동']) {
			const size = await button(panel(page), name).boundingBox();
			expect(Math.min(size?.width ?? 0, size?.height ?? 0), name).toBeGreaterThanOrEqual(44);
		}
		await button(panel(page), '슬라이드 뒤로 이동').tap();
		await inGrid(page, ['a', 'c', 'e', 'b', 'd']);
		await button(panel(page), '선택 해제').tap();

		// 길게 누른 채 움직이면 그 한 장을 끈다
		const from = await tile(page, 'c').boundingBox(), to = await tile(page, 'a').boundingBox();
		if (!from || !to) throw new Error('끌 자리를 찾지 못했다');
		const at = (x: number, y: number) => ({ touchPoints: [{ x, y }] });
		await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', ...at(from.x + 60, from.y + 40) });
		await page.waitForTimeout(700);
		for (const part of [0.25, 0.5, 0.75, 1]) {
			await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', ...at(from.x + 60 + (to.x + 10 - from.x - 60) * part, from.y + 40 + (to.y - from.y) * part) });
		}
		await expect(cell(page, 'a')).toHaveAttribute('data-drop', 'before');
		await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await inGrid(page, ['c', 'a', 'e', 'b', 'd']);
		await tile(page, 'e').tap();
		await expect(panel(page)).toHaveCount(0);
		await expect(page.locator('[data-editor-stage]')).toBeInViewport();
		await expect(row(page, 'e')).toHaveAttribute('aria-current', 'true');
	});
});

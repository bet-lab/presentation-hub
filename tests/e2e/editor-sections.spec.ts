import { expect, type Page } from '@playwright/test';
import { book, button, first, format, heading, open, order, test, type Site } from './editor-list-fixture.ts';
import { tag } from '../helpers/editor-save.ts';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';

const deck: DeckJson = {
	...book, id: 'chapters', sections: [{ id: 'first', name: '도입' }, { id: 'last', name: '부록' }],
	segments: [...'abcde'].map((id, i) => ({
		...first, id, seed: i, props: { title: '제목 ' + id }, notes: '노트 ' + id,
		...(i < 2 ? { section: 'first' } : i === 4 ? { section: 'last', skip: true as const } : {})
	}))
};
test.use({ actionTimeout: 12_000, viewport: { width: 1440, height: 900 }, more: { decks: [deck] } });
test.setTimeout(180_000);

async function saved(page: Page, site: Site): Promise<DeckJson> {
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 60_000 });
	return JSON.parse(await site.git('show', 'HEAD:decks/chapters/deck.json'));
}

test('구역 이름과 소속을 저장하고 접힘은 이 브라우저에만 남긴다. 검색으로 가면 다시 펼친다', async ({ page, site, browser }) => {
	await open(page, site, deck);
	await heading(page, 'c').click();
	await heading(page, 'd').click({ modifiers: ['Shift'] });
	await button(page, '제목 d 메뉴').click();
	await page.getByRole('menuitem', { name: '구역으로 묶기' }).click();
	await page.getByRole('textbox', { name: '구역 이름' }).fill('본문');
	await button(page, '묶기').click();
	await button(page, '본문 구역 메뉴').click();
	await page.getByRole('menuitem', { name: '구역 이름 바꾸기' }).click();
	await page.getByRole('textbox', { name: '구역 이름' }).fill('결과');
	await button(page, '바꾸기').click();
	const written = await saved(page, site);
	const id = written.sections?.find(({ name }) => name === '결과')?.id;
	expect(id).toBeTruthy();
	expect(written.segments).toEqual(deck.segments.map((row) => ['c', 'd'].includes(row.id) ? { ...row, section: id } : row));
	await heading(page, 'a').click();
	const toggle = button(page, '결과 2장');
	await toggle.click();
	await expect(heading(page, 'd')).toHaveCount(0);
	await heading(page, 'b').click();
	await heading(page, 'e').click({ modifiers: ['Shift'] });
	await expect(page.locator('[data-chosen-count]')).toHaveText('4장 선택');
	await expect(page.locator('[data-chosen-bar]')).toContainText('접힌 구역의 2장 포함');
	await heading(page, 'a').click();
	await page.reload();
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await expect(heading(page, 'd')).toHaveCount(0);
	const other = await browser.newPage();
	try {
		await open(other, site, written);
		await expect(button(other, '결과 2장')).toHaveAttribute('aria-expanded', 'true');
	} finally { await other.close(); }
	const search = page.getByRole('searchbox', { name: '슬라이드 검색' });
	await search.fill('노트 c');
	await search.press('Enter');
	await search.clear();
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	await expect(heading(page, 'c')).toHaveAttribute('aria-current', 'true');
	await expect(button(page, '되돌리기')).toBeDisabled();
	expect(await saved(page, site)).toEqual(written);
	await button(page, '부록 구역 메뉴').click();
	await page.getByRole('menuitem', { name: '구역 앞으로 옮기기' }).click();
	const [a, b, c, d, e] = written.segments;
	await order(page, [a, b, e, c, d]);
	await button(page, '부록 구역 메뉴').click();
	await page.getByRole('menuitem', { name: '구역 풀기' }).click();
	await expect(button(page, '부록 1장')).toHaveCount(0);
	await order(page, [a, b, e, c, d]);
	await button(page, '되돌리기').click();
	await expect(button(page, '부록 1장')).toBeVisible();
	await button(page, '되돌리기').click();
	await order(page, written.segments);
	expect(await saved(page, site)).toEqual(written);
});

test('목록과 격자에서 놓기 전에 같은 구역을 보이고 읽는다', async ({ page, site }) => {
	await open(page, site, deck);
	await heading(page, 'b').click();
	await button(page, '슬라이드 추가').click();
	await expect(page.locator('[data-insert-section]')).toHaveText('「도입」 구역');
	await button(page, '슬라이드 추가').click();
	await heading(page, 'c').press('Space');
	await page.keyboard.press('ArrowUp');
	const list = page.locator('[data-editor-list]');
	await expect(list.locator('[data-section-placement]')).toContainText('「도입」 구역');
	await expect(list.getByRole('status')).toContainText('「도입」 구역');
	await page.keyboard.press('Space');
	const moved = await saved(page, site);
	expect(moved.segments[2]).toEqual({ ...deck.segments[2], section: 'first' });
	await button(page, '슬라이드 위로 이동').click();
	await button(page, '놓기').click();
	expect((await saved(page, site)).segments.map(row => row.id)).toEqual(['a', 'c', 'b', 'd', 'e']);
	await button(page, '되돌리기').click();
	expect(await saved(page, site)).toEqual(moved);
	await button(page, '되돌리기').click();
	await order(page, deck.segments);
	await button(page, '전체 보기').click();
	const grid = page.locator('[data-slide-grid]');
	await grid.locator('[data-segment-id="c"]').press('Space');
	await page.keyboard.press('ArrowLeft');
	await expect(grid.locator('[data-grid-status]')).toContainText('「도입」 구역');
	await expect(grid.getByRole('status')).toContainText('「도입」 구역');
	await page.keyboard.press('Space');
	await button(page, '전체 보기 닫기').click();
	expect(await saved(page, site)).toEqual(moved);
});

test.describe('손가락으로 구역 편집', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('접힌 구역을 통째로 넘기고 되돌리면 원래 순서로 돌아온다', async ({ page, site }) => {
		await open(page, site, deck);
		const head = button(page, '도입 2장');
		const menu = button(page, '도입 구역 메뉴');
		for (const control of [head, menu]) {
			const rect = await control.boundingBox();
			expect(Math.min(rect?.height ?? 0, rect?.width ?? 0)).toBeGreaterThanOrEqual(44);
		}
		await head.tap();
		await expect(heading(page, 'b')).toHaveCount(0);
		await menu.tap();
		await page.getByRole('menuitem', { name: '구역 뒤로 옮기기' }).tap();
		const [a, b, c, d, e] = deck.segments;
		await order(page, [c, a, b, d, e]);
		expect((await saved(page, site)).segments).toEqual([c, a, b, d, e]);
		await button(page, '되돌리기').tap();
		await order(page, deck.segments);
		expect(await saved(page, site)).toEqual(deck);
	});
});

test('경계에 템플릿을 넣고 마우스로 옮길 때도 놓기 전 보인 구역으로 들어간다', async ({ page, site }) => {
	await open(page, site, deck);
	await page.locator('[aria-label="작은 그림"]').click();
	await heading(page, 'b').click();
	await button(page, '슬라이드 추가').click();
	await expect(page.locator('[data-insert-section]')).toContainText('도입');
	await page.locator('[data-scene-browser] [data-scene-id="title"]').click();
	await expect(button(page, '도입 3장')).toBeVisible();
	expect((await saved(page, site)).segments[2].section).toBe('first');
	await button(page, '되돌리기').click();
	await order(page, deck.segments);
	const from = await heading(page, 'd').boundingBox();
	const to = await heading(page, 'b').boundingBox();
	if (!from || !to) throw new Error('끌 자리를 찾지 못했다');
	await page.mouse.move(from.x + 80, from.y + from.height / 2);
	await page.mouse.down();
	await page.mouse.move(to.x + 80, to.y + to.height / 4, { steps: 20 });
	await expect(page.locator('[data-section-placement]')).toContainText('도입');
	await page.mouse.up();
	await order(page, [deck.segments[0], deck.segments[3], deck.segments[1], deck.segments[2], deck.segments[4]]);
	expect((await saved(page, site)).segments[1].section).toBe('first');
});

test('접힌 양 끝 구역을 넘어 이동하고 이어 고르기와 전체 고르기에도 접힌 장을 넣는다', async ({ page, site }) => {
	await open(page, site, deck);
	await heading(page, 'd').click();
	await button(page, '부록 1장').click();
	await expect(button(page, '슬라이드 아래로 이동')).toBeEnabled();
	await button(page, '슬라이드 아래로 이동').click();
	await button(page, '놓기').click();
	expect((await saved(page, site)).segments.map(row => row.id)).toEqual(['a', 'b', 'c', 'e', 'd']);
	await button(page, '되돌리기').click();
	await heading(page, 'c').click();
	await button(page, '도입 2장').click();
	await expect(button(page, '슬라이드 위로 이동')).toBeEnabled();
	await heading(page, 'c').press('ControlOrMeta+a');
	await expect(page.locator('[data-editor-list]')).toContainText('접힌 구역의 3장 포함');
	await expect(page.locator('[data-section-header]').first()).toContainText('2장 중 2장 선택');
	await page.goto(site.url + '/decks/chapters/edit');
	await expect(heading(page, 'c')).toBeVisible();
	await expect(button(page, '도입 2장')).toHaveAttribute('aria-expanded', 'false');
	await page.goto(site.url + '/decks/chapters/edit?segment=b');
	await expect(heading(page, 'b')).toBeVisible();
	await expect(heading(page, 'e')).toHaveCount(0);
});

test('머리줄 위아래와 첫 슬라이드 앞의 삽입선과 구역이 일치한다', async ({ page, site }) => {
	await open(page, site, deck);
	await page.locator('[aria-label="작은 그림"]').click();
	const header = page.locator('[data-section-header]').first();
	const to = await header.boundingBox(), from = await heading(page, 'c').boundingBox();
	if (!to || !from) throw new Error('구역을 찾지 못했다');
	await page.mouse.move(from.x + 80, from.y + 20);
	await page.mouse.down();
	await page.mouse.move(to.x + 80, to.y + 5, { steps: 12 });
	const label = page.locator('[data-section-placement]');
	await expect(label).toContainText('구역 없음');
	await expect(header).toHaveAttribute('data-drop', 'before');
	await page.mouse.move(to.x + 80, to.y + to.height - 4);
	await expect(label).toContainText('도입');
	await expect(header).toHaveAttribute('data-drop', 'after');
	await page.mouse.move(to.x + 80, to.y + to.height + 8);
	await expect(label).toContainText('도입');
	await page.mouse.up();
	expect((await saved(page, site)).segments[0]).toMatchObject({ id: 'c', section: 'first' });
});

test('합치면서 구역이 끊기면 빠질 번호를 먼저 알리고 모든 슬라이드와 노트를 저장한다', async ({ page, site }) => {
	await open(page, site, deck);
	const api = site.url + '/api/decks/' + deck.id;
	const held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
	await page.route(api, async route => {
		if (route.request().method() === 'PUT') { held.resolve(); await release.promise; }
		await route.continue();
	});
	const extra = { ...deck.segments[2], id: 'extra', notes: '다른 곳의 노트' };
	const outside = { ...deck, segments: deck.segments.toSpliced(3, 0, extra) };
	try {
		await heading(page, 'c').click();
		await heading(page, 'd').click({ modifiers: ['Shift'] });
		await button(page, '제목 d 메뉴').click();
		await page.getByRole('menuitem', { name: '구역으로 묶기' }).click();
		await page.getByRole('textbox', { name: '구역 이름' }).fill('결과');
		await button(page, '묶기').click();
		await held.promise;
		const reply = await page.request.put(api, {
			data: format(outside), headers: { 'if-match': tag(deck), 'content-type': 'application/json', origin: site.url }
		});
		expect(reply.status()).toBe(204);
	} finally { release.resolve(); }
	await button(page, '변경 사항 합치기').click();
	const dialog = page.getByRole('dialog', { name: '변경 사항 합치기', exact: true });
	await expect(dialog).toContainText('5번 슬라이드를 구역에서 뺍니다');
	await button(page, '합쳐서 저장').click();
	await expect(dialog).toBeHidden();
	const written = await saved(page, site);
	const group = written.sections?.find(item => item.name === '결과');
	expect(group).toBeDefined();
	expect(written.segments).toEqual(outside.segments.map(row => row.id === 'c' ? { ...row, section: group?.id } : row));
});

test('접힌 머리줄에 놓으면 그 구역의 마지막 장 뒤에 들어간다', async ({ page, site }) => {
	await open(page, site, deck);
	await page.locator('[aria-label="작은 그림"]').click();
	await heading(page, 'd').click();
	await button(page, '도입 2장').click();
	const header = page.locator('[data-section-header]').first();
	const to = await header.boundingBox(), from = await heading(page, 'd').boundingBox();
	if (!to || !from) throw new Error('구역을 찾지 못했다');
	await page.mouse.move(from.x + 50, from.y + 12);
	await page.mouse.down();
	await page.mouse.move(to.x + 50, to.y + 4, { steps: 12 });
	await expect(page.locator('[data-section-placement]')).toContainText('도입');
	await expect(header).toHaveAttribute('data-drop', 'after');
	await page.mouse.up();
	expect((await saved(page, site)).segments[2]).toEqual({ ...deck.segments[3], section: 'first' });
});

test('집은 줄과 원래 소속 그대로인 자리에 놓으면 안내도 저장도 없다', async ({ page, site }) => {
	await open(page, site, deck);
	await page.locator('[aria-label="작은 그림"]').click();
	const saves: string[] = [];
	page.on('request', request => { if (request.method() === 'PUT') saves.push(request.url()); });
	const list = page.locator('[data-editor-list]');
	const header = list.locator('[data-section-header]').last();
	const label = list.locator('[data-section-placement]');
	const drag = async (id: string) => {
		const box = await list.locator('[data-segment-index]').filter({ has: heading(page, id) }).boundingBox();
		if (!box) throw new Error('슬라이드가 없다');
		await page.mouse.move(box.x + 100, box.y + box.height * .7);
		await page.mouse.down();
		await page.mouse.move(box.x + 100, box.y + box.height * .3, { steps: 10 });
		await expect(list).toHaveAttribute('data-lifted', '');
		return box;
	};
	const unchanged = async () => {
		await expect(list.locator('[data-drop]')).toHaveCount(0);
		await expect(label).toHaveCount(0);
	};
	await heading(page, 'b').click();
	await drag('b');
	await unchanged();
	await page.mouse.up();
	await heading(page, 'a').click({ modifiers: ['Shift'] });
	const box = await drag('b');
	await page.mouse.move(box.x + 100, box.y - 12);
	await unchanged();
	await page.mouse.up();
	await heading(page, 'e').click();
	await drag('e');
	await unchanged();
	const at = await header.boundingBox();
	if (!at) throw new Error('머리줄이 없다');
	await page.mouse.move(at.x + 100, at.y + 4);
	await expect(header).toHaveAttribute('data-drop', 'before');
	await expect(label).toContainText('구역 없음');
	await page.mouse.move(at.x + 100, at.y + at.height - 4);
	await unchanged();
	await page.mouse.up();
	await expect(button(page, '되돌리기')).toBeDisabled();
	expect(await saved(page, site)).toEqual(deck);
	expect(saves).toEqual([]);
});

import { expect, type Page } from '@playwright/test';
import { book, button, first, heading, open, order, test, type Site } from './editor-list-fixture.ts';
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
	const toggle = button(page, '결과 2장');
	await toggle.click();
	await expect(heading(page, 'd')).toHaveCount(0);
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
	expect(moved.segments[1]).toEqual({ ...deck.segments[2], section: 'first' });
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
	await page.mouse.move(to.x + 80, to.y + to.height / 2, { steps: 20 });
	await expect(page.locator('[data-section-placement]')).toContainText('도입');
	await page.mouse.up();
	await order(page, [deck.segments[0], deck.segments[3], deck.segments[1], deck.segments[2], deck.segments[4]]);
	expect((await saved(page, site)).segments[1].section).toBe('first');
});

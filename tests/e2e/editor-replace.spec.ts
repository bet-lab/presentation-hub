import { expect, type Page } from '@playwright/test';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { book, button, first, missing, open, test, type Site } from './editor-list-fixture.ts';

const shared = { ...first, part: 'pair', props: { title: '기후 보고서' } };
const deck: DeckJson = {
	...book, id: 'reports', segments: [
		{ ...first, id: 'start', scene: 'timeline', props: {
			title: '보고서 발간', items: [{ kind: 'done', date: '봄', name: '보고서 검토', text: '보고서와 보고서 부록' }], now: '오늘'
		}, notes: '보고서 소개', beats: [{ at: 1, notes: '보고서 요약' }], source: '보고서 원문' },
		shared, { ...shared, id: 'b' },
		{ ...first, id: 'versions', props: { title: '연간 보고서' }, takes: [
			{ id: 'one', use: true, name: '표지' },
			{ ...first, id: 'two', name: '간지', scene: 'section', props: { index: '01', title: '연간 보고서', subtitle: '보고서 별첨' } }
		] },
		{ ...missing, props: { title: '지난 보고서' } }
	]
};

test.use({ more: { decks: [deck] }, viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(150_000);
const search = (page: Page) => page.getByRole('searchbox', { name: '슬라이드 검색' });
const field = (page: Page) => page.getByRole('textbox', { name: '바꿀 문구' });
async function begin(page: Page, site: Site) {
	await open(page, site, deck);
	await search(page).fill('보고서');
	await button(page, '찾아 바꾸기').click();
	await field(page).fill('자료집');
}

async function stored(page: Page, site: Site) {
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 45_000 });
	return JSON.parse(await site.git('show', 'HEAD:decks/reports/deck.json')) as DeckJson;
}

test('화면 글 하나를 골라 바꾸고 노트와 출처까지 함께 바꾼 뒤 한 번에 되돌린다', async ({ page, site }) => {
	await begin(page, site);
	const list = page.locator('[data-editor-list]');
	await expect(list).toContainText('장면 정보를 확인할 수 없어');
	await button(page, '다음 일치').click();
	await button(page, '바꾸기').click();
	await expect(list).toContainText('원본 값 1개를 바꿨습니다.');
	const one = structuredClone(deck);
	one.segments[0].props.items = [{ kind: 'done', date: '봄', name: '자료집 검토', text: '보고서와 보고서 부록' }];
	expect(await stored(page, site)).toEqual(one);
	await page.getByLabel('발표자 노트', { exact: true }).and(list.locator('input')).check();
	await list.getByLabel('출처', { exact: true }).check();
	await button(page, '모두 바꾸기').click();
	await expect(list).toContainText('간지');
	await expect(list).toContainText('2번, 3번');
	await button(page, '확인하고 바꾸기').click();
	await expect(list).toContainText('원본 값 7개를 바꿨습니다.');
	const all = structuredClone(one);
	all.segments[0] = JSON.parse(JSON.stringify(all.segments[0]).replaceAll('보고서', '자료집'));
	for (const segment of all.segments.slice(1, 4)) segment.props.title = String(segment.props.title).replace('보고서', '자료집');
	const other = all.segments[3].takes?.[1];
	if (other && !other.use) other.props.title = '연간 자료집';
	expect(await stored(page, site)).toEqual(all);
	const tab = await page.context().newPage();
	await open(tab, site, deck);
	await expect(tab.locator('[data-segment-id="start"]')).toContainText('자료집 발간');
	await tab.close();
	await button(page, '되돌리기').click();
	await expect(list).not.toContainText('바꿨습니다.');
	expect(await stored(page, site)).toEqual(one);
});

test('확인하는 동안 다른 탭이 저장한 원문은 바꾸지 않는다', async ({ page, site, context }) => {
	await begin(page, site);
	await button(page, '모두 바꾸기').click();
	const other = await context.newPage();
	await open(other, site, deck);
	const title = other.getByRole('textbox', { name: '제목', exact: true });
	await title.fill('다른 탭의 보고서');
	await title.press('Enter');
	const outside = structuredClone(deck);
	outside.segments[0].props.title = '다른 탭의 보고서';
	expect(await stored(other, site)).toEqual(outside);
	await expect(page.locator('[data-editor-list]')).toContainText('원문이 바뀌었습니다.', { timeout: 30_000 });
	await expect(button(page, '확인하고 바꾸기')).toHaveCount(0);
	await expect(button(page, '되돌리기')).toBeDisabled();
	expect(await stored(page, site)).toEqual(outside);
});

test.describe('휴대폰', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
	test('본문만 모두 바꾸고 분할 슬라이드와 다른 버전을 확인한다', async ({ page, site }) => {
		await open(page, site, deck);
		await button(page, '목록').tap();
		await search(page).fill('보고서');
		await button(page, '찾아 바꾸기').tap();
		await field(page).fill('자료집');
		const list = page.locator('[data-editor-list]');
		await expect(list).toContainText('일치 1/8곳 · 바꿀 원본 값 5개');
		await list.getByRole('button', { name: /3번 · 제목/ }).tap();
		await button(page, '바꾸기').tap();
		await expect(list).toContainText('화면 2곳 · 원본 값 1개');
		await expect(list).toContainText('2번, 3번');
		await button(list, '취소').tap();
		await expect(button(list, '바꾸기')).toBeFocused();
		expect(await stored(page, site)).toEqual(deck);
		await button(page, '모두 바꾸기').tap();
		await expect(list).toContainText('화면 7곳 · 원본 값 5개');
		await expect(list).toContainText('간지');
		await expect(list).toContainText('2번, 3번');
		await expect(button(page, '확인하고 바꾸기')).toBeInViewport();
		await button(page, '확인하고 바꾸기').tap();
		await expect(list).toContainText('원본 값 5개를 바꿨습니다.');
		const { segments } = await stored(page, site);
		expect(segments[0]).toEqual({ ...deck.segments[0], props: JSON.parse(JSON.stringify(deck.segments[0].props).replaceAll('보고서', '자료집')) });
		expect(segments.slice(1, 3).map((segment) => segment.props.title)).toEqual(['기후 자료집', '기후 자료집']);
		expect(segments[3].takes?.[1]).toMatchObject({ props: { title: '연간 자료집', subtitle: '보고서 별첨' } });
		expect(segments[4]).toEqual(deck.segments[4]);
	});
});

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
			{ ...first, id: 'two', name: '간지', scene: 'section', props: { index: '01', title: '연간 보고서', subtitle: '보고서 별첨' } },
			{ ...first, id: 'three', name: '연간, 요약', scene: 'section', props: { index: '02', title: '연간 보고서', subtitle: '요약' } }
		] },
		{ ...missing, props: { title: '지난 보고서' } }
	]
};

test.use({ more: { decks: [deck] }, viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(150_000);
const search = (page: Page) => page.getByRole('searchbox', { name: /슬라이드 검색|찾을 말/ });
const field = (page: Page) => page.getByRole('textbox', { name: '바꿀 말' });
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
	await expect(list).toContainText('컴포넌트를 찾을 수 없어');
	await button(page, '다음 일치').click();
	await button(page, '바꾸기').click();
	await expect(list).toContainText('1곳을 바꿨습니다.');
	const one = structuredClone(deck);
	one.segments[0].props.items = [{ kind: 'done', date: '봄', name: '자료집 검토', text: '보고서와 보고서 부록' }];
	expect(await stored(page, site)).toEqual(one);
	await page.getByLabel('발표자 노트', { exact: true }).and(list.locator('input')).check();
	await list.getByLabel('출처', { exact: true }).check();
	await button(page, '모두 바꾸기').click();
	await expect(list).toContainText('‘보고서’ → ‘자료집’');
	await expect(list).toContainText('간지');
	await expect(list).toContainText('2번, 3번');
	await button(page, '9곳 바꾸기').click();
	await expect(list).toContainText('9곳을 바꿨습니다.');
	const all = structuredClone(one);
	all.segments[0] = JSON.parse(JSON.stringify(all.segments[0]).replaceAll('보고서', '자료집'));
	for (const segment of all.segments.slice(1, 4)) segment.props.title = String(segment.props.title).replace('보고서', '자료집');
	for (const take of all.segments[3].takes ?? []) if (!take.use) take.props.title = '연간 자료집';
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
	await expect(button(page, '7곳 바꾸기')).toHaveCount(0);
	await expect(button(page, '되돌리기')).toBeDisabled();
	expect(await stored(page, site)).toEqual(outside);
});

test.describe('휴대폰', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	test('본문만 모두 바꾸고 분할 슬라이드와 다른 버전을 확인한다', async ({ page, site }) => {
		await open(page, site, deck);
		await button(page, '목록').tap();
		await search(page).fill('보고서');
		await button(page, '찾아 바꾸기').tap();
		await field(page).fill('자료집');
		const list = page.locator('[data-editor-list]');
		await expect(button(list, '슬라이드로 돌아가기')).toHaveCount(0);
		await expect(list).toContainText('8곳 찾음 · 7곳 바꿀 수 있음');
		await expect(list).not.toContainText('화면 7곳');
		const controls = list.locator('label:has(input[type=checkbox]), button[aria-label$="일치"]');
		await expect(controls).toHaveCount(5);
		const boxes = await controls.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
		for (const [i, box] of boxes.entries()) {
			expect(box.height).toBeGreaterThanOrEqual(44);
			for (const other of boxes.slice(i + 1)) {
				expect(box.right <= other.left || box.bottom <= other.top).toBe(true);
			}
		}
		await list.getByRole('button', { name: /3번 · 제목/ }).tap();
		await button(page, '바꾸기').tap();
		await expect(list).toContainText('글 1개를 고쳐 화면 2곳이 바뀝니다.');
		await expect(list).toContainText('2번, 3번');
		const versions = list.getByRole('list', { name: '함께 바뀌는 다른 버전' });
		await expect(versions).toHaveCount(0);
		await button(list, '취소').tap();
		await expect(button(list, '바꾸기')).toBeFocused();
		expect(await stored(page, site)).toEqual(deck);
		await button(page, '모두 바꾸기').tap();
		await expect(list).toContainText('글 5개를 고쳐 화면 7곳이 바뀝니다.');
		await expect(versions.getByRole('listitem')).toHaveText(['4번, 간지, ‘연간, 요약’']);
		await expect(list).toContainText('2번, 3번');
		const confirm = button(page, '7곳 바꾸기');
		const results = list.getByRole('list', { name: '문구 검색 결과' });
		await expect(confirm).toBeInViewport({ ratio: 1 });
		const bottom = await results.evaluate((node) => node.getBoundingClientRect().bottom);
		const top = await confirm.evaluate((node) => node.getBoundingClientRect().top);
		expect(top).toBeGreaterThanOrEqual(bottom);
		await results.evaluate((node) => { node.scrollTop = node.scrollHeight; });
		expect(await results.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
		expect(await confirm.evaluate((node) => node.getBoundingClientRect().top)).toBe(top);
		await confirm.tap();
		await expect(list).toContainText('7곳을 바꿨습니다.');
		const { segments } = await stored(page, site);
		expect(segments[0]).toEqual({ ...deck.segments[0], props: JSON.parse(JSON.stringify(deck.segments[0].props).replaceAll('보고서', '자료집')) });
		expect(segments.slice(1, 3).map((segment) => segment.props.title)).toEqual(['기후 자료집', '기후 자료집']);
		expect(segments[3].takes?.[1]).toMatchObject({ props: { title: '연간 자료집', subtitle: '보고서 별첨' } });
		expect(segments[3].takes?.[2]).toMatchObject({ props: { title: '연간 자료집', subtitle: '요약' } });
		expect(segments[4]).toEqual(deck.segments[4]);
	});
});

test.describe('이어서 바꾸기', () => {
	const repeated = { ...deck, segments: ['a', 'b', 'c'].map((id) => ({ ...first, id, props: { title: '보고서' } })) };
	test.use({ more: { decks: [repeated] } });

	async function start(page: Page, site: Site) {
		await open(page, site, repeated);
		await search(page).fill('보고서');
		await button(page, '찾아 바꾸기').click();
		await field(page).fill('보고서 초안');
	}

	test('세 번 이어 눌러도 새로 넣은 글을 건너뛰고 마지막에서 처음으로 돌아온다', async ({ page, site }) => {
		await start(page, site);
		await button(page, '다음 일치').click();
		for (const id of ['c', 'a', 'a']) {
			await button(page, '바꾸기').click();
			await expect(page.locator('[data-editor-list]')).toContainText('바꿨습니다.');
			await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 45_000 });
			expect(new URL(page.url()).searchParams.get('segment')).toBe(id);
		}
		expect((await stored(page, site)).segments.map((row) => row.props.title)).toEqual(Array(3).fill('보고서 초안'));
		await expect(page.locator('[data-editor-list]')).toContainText('3곳을 모두 바꿨습니다.');
		await expect(button(page, '바꾸기')).toBeDisabled();
	});

	test('바꾼 직후 다음 장을 무대와 목록에 보이고 바로 되돌려도 검색어와 패널을 유지한다', async ({ page, site }) => {
		await start(page, site);
		await field(page).fill('자료집');
		const single = button(page, '바꾸기');
		await single.click();
		const list = page.getByRole('list', { name: '문구 검색 결과' });
		await expect(list.locator('[aria-current]')).toContainText('2번');
		await expect(list.locator('[aria-current]')).toBeInViewport();
		await expect(page).toHaveURL(/segment=b/);
		await expect(single).toBeFocused();
		await page.keyboard.press('ControlOrMeta+z');
		await expect(field(page)).toHaveValue('자료집');
		await expect(list.getByRole('button')).toHaveCount(3);
		expect(await stored(page, site)).toEqual(repeated);
	});

	test('모두 바꾸기에서 Enter를 누르고 있어도 취소에 멈춘다', async ({ page, site }) => {
		await start(page, site);
		await button(page, '모두 바꾸기').focus();
		await page.keyboard.down('Enter');
		await page.keyboard.down('Enter');
		await page.keyboard.up('Enter');
		await expect(button(page.locator('[data-editor-list]'), '취소')).toBeFocused();
		expect(await stored(page, site)).toEqual(repeated);
		await button(page, '3곳 바꾸기').click();
		await expect(page.locator('[data-editor-list]')).toContainText('3곳을 바꿨습니다.');
		await expect(button(page, '바꾸기')).toBeFocused();
		await page.keyboard.press('ControlOrMeta+z');
		await expect(field(page)).toHaveValue('보고서 초안');
		await expect(page.getByRole('list', { name: '문구 검색 결과' }).getByRole('button')).toHaveCount(3);
		expect(await stored(page, site)).toEqual(repeated);
	});
});

test('꺼 둔 노트와 출처에만 있을 때 각각 몇 곳인지 보인다', async ({ page, site }) => {
	await begin(page, site);
	await search(page).fill('요약');
	await expect(page.locator('[data-editor-list]')).toContainText('노트에 1곳');
	await search(page).fill('원문');
	await expect(page.locator('[data-editor-list]')).toContainText('출처에 1곳');
});

const reports = (titles: string[]) => ({
	...deck, segments: titles.map((title, i) => ({ ...first, id: 'abcd'[i], props: { title } }))
});
const selected = (page: Page) => page.getByRole('list', { name: '문구 검색 결과' }).locator('[aria-current]');

async function changeFirst(page: Page, site: Site, input: DeckJson, from = 'a') {
	await open(page, site, input);
	await page.locator('[data-segment-id="' + from + '"]').click();
	await expect(page).toHaveURL(new RegExp('segment=' + from));
	await search(page).fill('보고서');
	await button(page, '찾아 바꾸기').click();
	await field(page).fill('보고서 초안');
	await button(page, '바꾸기').click();
	await expect(selected(page)).toContainText('2번');
	await stored(page, site);
}

test.describe('다음 결과와 무대', () => {
	const three = reports(Array(3).fill('보고서'));
	test.use({ more: { decks: [three] } });

	for (const from of ['b', 'c']) test(from + '에서 첫 결과를 바꾸면 목록과 무대가 모두 b를 가리킨다', async ({ page, site }) => {
		await changeFirst(page, site, three, from);
		await expect(page).toHaveURL(/segment=b/);
		await expect(page.locator('[data-drawn-segment="b"]')).toBeVisible({ timeout: 45_000 });
	});
});

test.describe('덱 변경 뒤 이어서 바꾸기', () => {
	const four = reports(Array(4).fill('보고서'));
	test.use({ more: { decks: [four] } });

	async function title(page: Page, value: string) {
		const input = page.getByRole('textbox', { name: '제목', exact: true });
		await input.fill(value);
		await input.press('Enter');
	}

	async function changeSecond(page: Page, site: Site, second = '보고서', fourth = '보고서') {
		await expect(selected(page)).toContainText('2번');
		await button(page, '바꾸기').click();
		await expect(selected(page)).toContainText('3번', { timeout: 45_000 });
		expect((await stored(page, site)).segments.map((row) => row.props.title)).toEqual([
			'보고서 초안', second + ' 초안', '보고서', fourth
		]);
	}

	test('다음 장 제목을 손으로 고쳐도 첫 장을 다시 바꾸지 않는다', async ({ page, site }) => {
		await changeFirst(page, site, four);
		await title(page, '손으로 고친 보고서');
		await expect(selected(page)).toContainText('손으로 고친 보고서');
		await changeSecond(page, site, '손으로 고친 보고서');
	});

	test('되돌리면 원문을 다시 찾고 다시 실행하면 다음 장부터 바꾼다', async ({ page, site }) => {
		await changeFirst(page, site, four);
		await button(page, '되돌리기').click();
		await expect(page.getByRole('list', { name: '문구 검색 결과' }).getByRole('button')).toHaveCount(4);
		await button(page, '다시 실행').click();
		await changeSecond(page, site);
	});

	test('다른 탭에서 마지막 장을 저장해도 둘째 장부터 바꾼다', async ({ page, site, context }) => {
		await changeFirst(page, site, four);
		const other = await context.newPage();
		await open(other, site, four);
		await other.locator('[data-segment-id="d"]').click();
		await title(other, '고친 보고서');
		await stored(other, site);
		await other.close();
		await expect(page.locator('[data-editor-list]')).toContainText('고친 보고서', { timeout: 30_000 });
		await changeSecond(page, site, '보고서', '고친 보고서');
	});
});

test.describe('바꿀 말 변경', () => {
	const mixed = reports(['word', 'Word']);
	test.use({ more: { decks: [mixed] } });

	test('모두 바꾼 뒤 바꿀 말만 바꾸면 처음부터 같은 글이던 곳도 다시 찾는다', async ({ page, site }) => {
		await open(page, site, mixed);
		await search(page).fill('word');
		await button(page, '찾아 바꾸기').click();
		await field(page).fill('Word');
		await button(page, '모두 바꾸기').click();
		await button(page, '1곳 바꾸기').click();
		await expect(page.locator('[data-editor-list]')).toContainText('1곳을 바꿨습니다.');
		await field(page).fill('term');
		await expect(page.locator('[data-editor-list]').getByRole('status').filter({ hasText: '곳 찾음' })).toHaveText('2곳 찾음');
		expect(await stored(page, site)).toEqual(reports(['Word', 'Word']));
		await button(page, '모두 바꾸기').click();
		await button(page, '2곳 바꾸기').click();
		await expect(page.locator('[data-editor-list]')).toContainText('2곳을 바꿨습니다.', { timeout: 45_000 });
		expect(await stored(page, site)).toEqual(reports(['term', 'term']));
	});
});

test.describe('결과 문맥', () => {
	// 부분 강조를 고를 수 있는 칸은 별표까지 그대로 그린다. 별표를 걷고 그리는 칸으로 본다
	const strong = {
		...deck, segments: [{ ...first, id: 'a', scene: 'section', props: { index: '1', title: '**보고서** **발간** 2 ** 3', subtitle: '' } }]
	};
	test.use({ more: { decks: [strong] } });

	test('결과와 확인에서만 강조 표시를 걷고 바꿀 때는 원문의 별표를 둔다', async ({ page, site }) => {
		await open(page, site, strong);
		await search(page).fill('보고서');
		await button(page, '찾아 바꾸기').click();
		await field(page).fill('자료집');
		const list = page.getByRole('list', { name: '문구 검색 결과' });
		await expect(list).toContainText('보고서 발간 2 ** 3');
		await expect(list.locator('mark')).toHaveText('보고서');
		await button(page, '모두 바꾸기').click();
		await expect(list).toContainText('보고서 발간 2 ** 3');
		await button(page, '1곳 바꾸기').click();
		await expect(page.locator('[data-editor-list]')).toContainText('1곳을 바꿨습니다.');
		expect(await stored(page, site)).toEqual({
			...strong, segments: [{ ...strong.segments[0], props: { ...strong.segments[0].props, title: '**자료집** **발간** 2 ** 3' } }]
		});
	});
});

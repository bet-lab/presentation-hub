/** 테마 비교·확대·검색에서 적용 대상 덱·전체 범위·슬라이드/장면 번호 일치·견본 쓰기 금지와 반응형/터치 기준을 검증한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { button, test } from '../helpers/library-e2e.ts';
import { cell, deck, NIGHT, PAPER, readyStage, row, stage, stop, WAIT } from '../helpers/theme-e2e.ts';

const TARGET_DECK = '세포 자동자를 알린 세 편의 글';

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

async function checkTouchHeights(page: Page, selector: string) {
	const tooSmall = await page.locator(selector).evaluateAll((nodes) =>
		nodes
			.filter((el) => {
				const box = el.getBoundingClientRect();
				return box.width > 0 && box.height > 0 && box.height < 44;
			})
			.map((el) => ({ label: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.tagName, h: Math.round(el.getBoundingClientRect().height) }))
	);
	expect(tooSmall).toEqual([]);
}

test('비교와 확대 화면에서 대상 덱·9장 전체 범위·11장면 번호가 일치하고, 적용·되돌리기·편집기 복귀를 보존한다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const { root } = library.repo;
	const file = join(root, 'decks/pages/deck.json');
	const original = JSON.parse(await readFile(file, 'utf8'));
	const hub = await library.start();
	const originUrl = hub.url + '/themes?deck=pages&segment=life&beat=2&stop=4&theme=' + NIGHT;
	const slideRequests: string[] = [];
	page.on('request', (request) => {
		if (new URL(request.url()).pathname.endsWith('/slides.json')) slideRequests.push(request.url());
	});

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(originUrl);
	const stopsMeta = await (await page.request.get(hub.url + '/decks/pages/stops')).json();
	expect(stopsMeta).toMatchObject({ title: TARGET_DECK, stops: 11, slideStops: [1, 1, 3, 1, 1, 1, 1, 1, 1] });
	const options = stop(page).locator('option');
	await expect(options).toHaveCount(11, { timeout: WAIT });
	await expect(options).toHaveText([
		'슬라이드 1 / 9 · 장면 1 / 1',
		'슬라이드 2 / 9 · 장면 1 / 1',
		'슬라이드 3 / 9 · 장면 1 / 3',
		'슬라이드 3 / 9 · 장면 2 / 3',
		'슬라이드 3 / 9 · 장면 3 / 3',
		'슬라이드 4 / 9 · 장면 1 / 1',
		'슬라이드 5 / 9 · 장면 1 / 1',
		'슬라이드 6 / 9 · 장면 1 / 1',
		'슬라이드 7 / 9 · 장면 1 / 1',
		'슬라이드 8 / 9 · 장면 1 / 1',
		'슬라이드 9 / 9 · 장면 1 / 1'
	]);
	await expect(stop(page)).toHaveValue('4');

	const compareSummary = page.locator('[data-target-summary="deck"]');
	await expect(compareSummary).toContainText(TARGET_DECK);
	await expect(compareSummary).toContainText('슬라이드 9장 전체');
	await expect(compareSummary).toContainText('현재 테마 · default');
	await expect(compareSummary).toContainText('비교 중 · 밤의 시야');
	await expect(compareSummary).toContainText('슬라이드 3 / 9 · 장면 3 / 3');
	await expect(compareSummary.getByRole('link', { name: '덱 편집 열기' })).toHaveAttribute('href', '/decks/pages/edit?panel=deck&segment=life&beat=2');

	// 확대 화면에서도 같은 대상 덱·범위·테마·위치·편집 링크를 확인한다.
	await cell(page, NIGHT, 4).click();
	await readyStage(page, NIGHT, 4);
	await expect(stop(page).locator('option:checked')).toHaveText('슬라이드 3 / 9 · 장면 3 / 3');
	const enlargedSummary = page.locator('[data-target-summary="deck"]');
	await expect(enlargedSummary).toContainText(TARGET_DECK);
	await expect(enlargedSummary).toContainText('슬라이드 9장 전체');
	await expect(enlargedSummary).toContainText('현재 default 테마');
	await expect(enlargedSummary).toContainText('비교 중 밤의 시야');
	await expect(enlargedSummary).toContainText('슬라이드 3 / 9 · 장면 3 / 3');
	await expect(enlargedSummary).toContainText('전체 5 / 11');
	await expect(enlargedSummary.getByRole('link', { name: '덱 편집 열기' })).toHaveAttribute('href', '/decks/pages/edit?panel=deck&segment=life&beat=2');

	// 확대 화면의 주 적용 버튼으로 적용하고 되돌린다.
	const apply = page.locator(`[data-use="${NIGHT}"]`);
	await expect(apply).toHaveText('밤의 시야 적용');
	await apply.click();
	await expect(page.locator(`[data-using="${NIGHT}"]`)).toBeVisible({ timeout: WAIT });
	expect(JSON.parse(await readFile(file, 'utf8')).theme).toBe(NIGHT);
	await button(page, '되돌리기').click();
	await expect(page.locator(`[data-use="${NIGHT}"]`)).toBeVisible({ timeout: WAIT });
	expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(original);

	// 확대 닫기 후 편집기 복귀 시 원래 덱·덱 설정 패널·장면 위치를 유지한다.
	expect(slideRequests).toEqual([]);
	await page.locator('#close-stage').click();
	await expect(stage(page)).toHaveCount(0);
	await page.getByRole('link', { name: '덱 편집 열기' }).click();
	await expect(page).toHaveURL(/\/decks\/pages\/edit\?panel=deck&segment=life&beat=2$/, { timeout: WAIT });
	await expect(page.getByRole('radio', { name: '덱 설정' })).toHaveAttribute('aria-checked', 'true');
});

test('검색 중에도 비교 기준과 미리보기가 유지되고, 결과를 고르기 전까지 대상은 바뀌지 않는다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const hub = await library.start();
	const puts: string[] = [];
	page.on('request', (request) => { if (request.method() === 'PUT') puts.push(request.url()); });

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(hub.url + '/themes?deck=pages&stop=4&theme=' + PAPER);
	await expect(row(page, PAPER)).toBeVisible({ timeout: WAIT });

	const search = page.getByRole('searchbox', { name: '테마 검색' });
	const themeSelect = page.getByRole('combobox', { name: '테마 선택' });
	await search.fill('밤의 시야');
	await expect(page.locator('[data-board]')).toBeVisible();
	await expect(page.locator('[data-target-summary="deck"]')).toContainText('비교 중 · 종이 색인');
	await expect(themeSelect).toHaveValue(PAPER);
	await expect(page.getByRole('group', { name: '테마 검색 결과' })).toContainText('밤의 시야');

	// Esc로 검색을 지우면 원래 대상 그대로 남는다.
	await search.press('Escape');
	await expect(search).toHaveValue('');
	await expect(themeSelect).toHaveValue(PAPER);

	// 결과를 직접 고를 때만 비교 대상이 바뀐다.
	await search.fill('밤의 시야');
	await page.getByRole('group', { name: '테마 검색 결과' }).getByRole('button', { name: '밤의 시야' }).click();
	await expect(themeSelect).toHaveValue(NIGHT);
	await expect(search).toHaveValue('');

	// 확대 화면에서도 검색 중 무대와 대상 요약이 유지되고, Esc는 검색을 먼저 닫는다.
	await cell(page, NIGHT, 4).click();
	await readyStage(page, NIGHT, 4);
	await page.getByRole('button', { name: '테마 찾기' }).click();
	const enlargedSearch = page.getByRole('searchbox', { name: '테마 검색' });
	await enlargedSearch.fill('종이');
	await expect(stage(page)).toBeVisible();
	await expect(page.locator('[data-target-summary="deck"]')).toContainText('비교 중 밤의 시야');
	await expect(themeSelect).toHaveValue(NIGHT);
	await enlargedSearch.press('Escape');
	await expect(enlargedSearch).toHaveValue('');
	await enlargedSearch.press('Escape');
	await expect(stage(page)).toBeVisible();
	expect(puts).toEqual([]);
});

test('견본 덱에는 쓰기 버튼을 노출하지 않고, 쓰기 가능할 때만 실제 덱을 고른 뒤 적용할 수 있다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const hub = await library.start();
	const puts: string[] = [];
	const slideRequests: string[] = [];
	page.on('request', (request) => {
		if (request.method() === 'PUT') puts.push(request.url());
		if (new URL(request.url()).pathname.endsWith('/slides.json')) slideRequests.push(request.url());
	});

	await page.goto(hub.url + '/themes?theme=' + NIGHT + '&large=1');
	await readyStage(page, NIGHT, 0);
	const specimenMeta = await (await page.request.get(hub.url + '/themes/specimen/stops')).json();
	expect(specimenMeta).toMatchObject({ title: '테마 견본 덱', stops: 8, slideStops: [1, 1, 1, 1, 1, 3] });
	await expect(page.locator('[data-use]')).toHaveCount(0);
	const specimen = page.locator('[data-target-summary="specimen"]');
	await expect(specimen).toContainText('테마 견본 덱');
	await expect(specimen).toContainText('견본 슬라이드 6장');
	await expect(specimen).toContainText('슬라이드 1 / 6 · 장면 1 / 1 · 표지');

	await button(specimen, '적용할 덱 선택').click();
	await page.getByRole('group', { name: '적용할 덱 목록' }).getByRole('button', { name: TARGET_DECK }).click();
	await expect(page).toHaveURL(/deck=pages/, { timeout: WAIT });
	await expect(page.locator('[data-target-summary="deck"]')).toContainText(TARGET_DECK);
	await expect(page.locator(`[data-use="${NIGHT}"]`)).toBeVisible();
	expect(puts).toEqual([]);
	expect(slideRequests).toEqual([]);
});

for (const { width, touch } of [
	{ width: 320, touch: true },
	{ width: 390, touch: true },
	{ width: 1440, touch: false }
]) {
	test.describe(`${width}px 긴 이름과 반응형`, () => {
		test.use({ viewport: { width, height: 844 }, hasTouch: touch, isMobile: touch });

		test('비교와 확대 화면이 넘치지 않고 터치 조작부 높이가 44px 이상이다', async ({ page, library }) => {
			test.setTimeout(120_000);
			const file = join(library.repo.root, 'decks/pages/deck.json');
			const data = JSON.parse(await readFile(file, 'utf8'));
			const longTitle = '긴 발표 덱 제목이 좁은 화면과 확대 화면에서도 가로로 넘치지 않고 전부 읽히는지 확인하는 자료';
			await writeFile(file, JSON.stringify({ ...data, title: longTitle }));
			await library.repo.git('add', file);
			await library.repo.git('commit', '-qm', '긴 덱 제목');

			const hub = await library.start();
			await page.goto(hub.url + '/themes?deck=pages&stop=4&theme=' + NIGHT);
			await expect(deck(page)).toHaveValue('pages', { timeout: WAIT });
			await expect(page.locator('[data-target-deck]')).toHaveText(longTitle);
			await expectNoHorizontalOverflow(page);
			if (touch) {
				await checkTouchHeights(page, '[data-slot="toolbar"] :is(button, select, a), [data-theme-find] :is(button, a, [data-slot="input-group"])');
			}

			await page.goto(hub.url + '/themes?deck=pages&stop=4&theme=' + NIGHT + '&large=1');
			await readyStage(page, NIGHT, 4);
			await expect(page.locator('[data-target-deck]')).toHaveText(longTitle);
			await expect(page.locator('[data-target-position]')).toContainText('슬라이드 3 / 9 · 장면 3 / 3');
			await expectNoHorizontalOverflow(page);
			if (touch) {
				await checkTouchHeights(page, '[data-slot="toolbar"] :is(button, select, a), [data-target-summary] :is(button, a)');
			}
		});
	});
}

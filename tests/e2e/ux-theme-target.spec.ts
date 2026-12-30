/** 테마 비교·확대·검색에서 적용 대상 덱·전체 범위·슬라이드/장면 번호 일치·견본 쓰기 금지와 반응형/터치 기준을 검증한다. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
	expect(specimenMeta).toMatchObject({ title: '테마 견본 덱', stops: 14, slideStops: [1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3] });
	await expect(page.locator('[data-use]')).toHaveCount(0);
	const specimen = page.locator('[data-target-summary="specimen"]');
	await expect(specimen).toContainText('테마 견본 덱');
	await expect(specimen).toContainText('견본 슬라이드 11장');
	await expect(specimen).toContainText('슬라이드 1 / 11 · 장면 1 / 1 · 표지');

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

test('다른 탭 편집 후 /stops 재조회가 실패하면 마지막 미리보기는 유지하되 비교·확대 적용을 막고 다시 불러오기로 복구한다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const hub = await library.start();
	await checkThemeRecovery(page, hub.url, library.repo.root, 'manual');
});

test('9장일 때 실패한 적용 알림은 10장으로 바뀐 덱에 쓸 수 없고, 그림 409로 자동 복구한 뒤 새로 적용한다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const hub = await library.start();
	await checkThemeRecovery(page, hub.url, library.repo.root, 'automatic');
});

async function checkThemeRecovery(page: Page, url: string, root: string, recovery: 'manual' | 'automatic') {
	const file = join(root, 'decks/pages/deck.json');
	const deckApi = url + '/api/decks/pages';
	const stops = url + '/decks/pages/stops';
	const pictures = url + '/decks/pages/thumbnails/**';
	const apply = page.locator(`[data-use="${NIGHT}"]`);
	const summary = page.locator('[data-target-summary="deck"]');
	const warning = page.locator('[data-slot="load-failure"]').filter({ hasText: '마지막으로 확인한 덱' });
	const puts: string[] = [];
	page.on('request', (request) => {
		if (request.url() === deckApi && request.method() === 'PUT') puts.push(request.postDataJSON().theme);
	});
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(url + '/themes?deck=pages&stop=4&theme=' + NIGHT + '&large=1');
	await readyStage(page, NIGHT, 4);
	await expect(summary).toContainText('슬라이드 9장 전체');
	await expect(apply).toBeEnabled({ timeout: WAIT });

	const retry = button(page, '다시 시도');
	if (recovery === 'automatic') {
		// 첫 클릭의 덱 조회만 거절한다. 다른 탭의 저장과 알림의 재시도는 실제 서버에 닿는다.
		await page.route(deckApi, (route) => {
			expect(route.request().method()).toBe('GET');
			return route.fulfill({ status: 503 });
		}, { times: 1 });
		await apply.click();
		await expect(retry).toBeVisible({ timeout: WAIT });
	}

	// 경고의 실제 클릭 전에는 다른 알림으로 다시 읽더라도 성공하지 않는다.
	const gate = await page.evaluateHandle(() => ({ clicked: false }));
	let stalePicture = false;
	await page.route(stops, async (route) => {
		if (stalePicture || await gate.evaluate((state) => state.clicked)) return route.continue();
		return route.fulfill({ status: 503 });
	});
	const current = await page.request.get(deckApi);
	const body = await current.json();
	const updatedTitle = '개정된 10장 발표';
	const saved = await page.request.put(deckApi, {
		headers: { origin: url, 'if-match': current.headers().etag, 'x-deck-operations': 'setDeck' },
		data: { ...body, title: updatedTitle, segments: [...body.segments, { ...body.segments[0], id: 'added-slide-10' }] }
	});
	expect(saved.status(), await saved.text()).toBe(204);
	const edited = JSON.parse(await readFile(file, 'utf8'));
	expect(edited).toMatchObject({ title: updatedTitle, theme: 'default' });
	expect(edited.segments).toHaveLength(10);

	await expect(warning).toBeVisible({ timeout: WAIT });
	await readyStage(page, NIGHT, 4);
	await expect(summary).toContainText(TARGET_DECK);
	await expect(summary).toContainText('슬라이드 9장 전체');
	await expect(page.locator('[data-apply-blocked]')).toBeVisible();
	await expect(apply).toBeDisabled();
	if (recovery === 'automatic') {
		await retry.click({ timeout: WAIT });
		await expect(page.getByText('덱과 슬라이드 수를 다시 확인한 뒤 적용해 주세요.', { exact: true })).toBeVisible({ timeout: WAIT });
		await expect(apply).toBeDisabled();
		expect(puts).toEqual([]);
	}

	// 이전 판의 그림이 409를 받으면 화면이 스스로 /stops를 읽는다. 두 화면의 잠금을 확인할 때까지 그 응답만 보류한다.
	const release = Promise.withResolvers<void>();
	await page.route(pictures, async (route) => {
		if (recovery === 'manual' || stalePicture) {
			await release.promise;
			return route.continue();
		}
		const picture = await route.fetch();
		await release.promise;
		if (picture.status() === 409) stalePicture = true;
		return route.fulfill({ response: picture });
	});
	try {
		await Promise.all([page.waitForRequest(pictures, { timeout: WAIT }), page.locator('#close-stage').click()]);
		await expect(warning).toBeVisible();
		await expect(summary).toContainText('슬라이드 9장 전체');
		await expect(apply).toBeDisabled();
		await expect(page.locator(`[data-use="${PAPER}"]`)).toBeDisabled();
		await expect(page.locator('[data-apply-blocked]')).toBeVisible();
		expect(puts).toEqual([]);
		expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(edited);

		if (recovery === 'manual') {
			const reload = button(warning, '다시 불러오기');
			await reload.evaluate((node, state) => {
				node.addEventListener('click', () => { state.clicked = true; }, { once: true, capture: true });
			}, gate);
			await reload.click({ timeout: WAIT });
		} else {
			release.resolve();
		}
		await expect(warning).toHaveCount(0, { timeout: WAIT });
		await expect(summary).toContainText(updatedTitle);
		await expect(summary).toContainText('슬라이드 10장 전체');
		await expect(stop(page).locator('option')).toHaveCount(12);
		await expect(page.locator('[data-apply-blocked]')).toHaveCount(0, { timeout: WAIT });
		await expect(apply).toBeEnabled({ timeout: WAIT });
		expect(stalePicture).toBe(recovery === 'automatic');
		expect(puts).toEqual([]);
	} finally {
		release.resolve();
		await page.unroute(pictures);
		await page.unroute(stops);
	}

	await apply.click({ timeout: WAIT });
	await expect(page.locator(`[data-using="${NIGHT}"]`)).toBeVisible({ timeout: WAIT });
	expect(puts).toEqual([NIGHT]);
	expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ ...edited, theme: NIGHT });
	await button(page, '되돌리기').click();
	await expect(apply).toBeEnabled({ timeout: WAIT });
	expect(puts).toEqual([NIGHT, 'default']);
	expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(edited);
}

test('제목과 장수가 같은 두 덱은 긴 제목과 긴 ID에서도 320px·데스크톱에서 넘치지 않고 선택·요약·적용 접근성 이름에 실제 ID를 보인다', async ({ page, library }) => {
	test.setTimeout(150_000);
	const { root, git } = library.repo;
	const pagesFile = join(root, 'decks/pages/deck.json');
	const original = JSON.parse(await readFile(pagesFile, 'utf8'));
	const dupTitle = '아주 긴 중복 발표 덱 제목이 좁은 화면과 선택 칸에서도 실제 덱 ID를 가리지 않고 식별되는지 확인하는 자료';
	const longId = 'research-intro-proposals-sustainability-modeling-2026-december';
	await writeFile(pagesFile, JSON.stringify({ ...original, title: dupTitle }));
	await mkdir(join(root, 'decks', longId), { recursive: true });
	await writeFile(join(root, 'decks', longId, 'deck.json'), JSON.stringify({ ...original, id: longId, title: dupTitle }));
	await git('add', 'decks/pages/deck.json', `decks/${longId}/deck.json`);
	await git('commit', '-qm', '제목과 장수가 같고 긴 ID를 가진 두 덱');

	const hub = await library.start();
	await page.setViewportSize({ width: 320, height: 844 });
	await page.goto(hub.url + '/themes?theme=' + NIGHT + '&large=1');
	await readyStage(page, NIGHT, 0);

	// 320px 확대 견본 선택 목록에서 긴 중복 제목·긴 ID가 버튼 경계 안에서 줄바꿈되고 페이지가 넘치지 않는다.
	await button(page.locator('[data-target-summary="specimen"]'), '적용할 덱 선택').click();
	const longIdNode = page.locator(`[aria-label="적용할 덱 목록"] [data-deck-id="${longId}"]`);
	await expect(longIdNode).toBeVisible();
	const longBtn = longIdNode.locator('..');
	const [btnBox, idBox] = [await longBtn.boundingBox(), await longIdNode.boundingBox()];
	expect(btnBox && idBox && btnBox.x >= 0 && btnBox.x + btnBox.width <= 320 + 1 && idBox.x >= btnBox.x && idBox.x + idBox.width <= btnBox.x + btnBox.width + 1).toBe(true);
	await expectNoHorizontalOverflow(page);

	// 긴 ID 덱을 고르면 320px 확대 요약과 주 적용 버튼 접근성 이름에 실제 ID가 줄바꿈되어 보인다.
	await longBtn.click();
	await expect(page).toHaveURL(new RegExp(`deck=${longId}`), { timeout: WAIT });
	const enlargedId = page.locator(`[data-target-summary="deck"] [data-target-deck-id="${longId}"]`);
	await expect(enlargedId).toBeVisible();
	const enlargedIdBox = await enlargedId.boundingBox();
	expect(enlargedIdBox && enlargedIdBox.x >= 0 && enlargedIdBox.x + enlargedIdBox.width <= 320 + 1).toBe(true);
	await expect(page.locator(`[data-use="${NIGHT}"]`)).toHaveAttribute('aria-label', new RegExp(longId));
	await expectNoHorizontalOverflow(page);

	// 320px 비교 화면에서도 요약의 긴 ID가 줄바꿈되고 페이지가 넘치지 않는다.
	await page.locator('#close-stage').click();
	const narrowCompareId = page.locator(`[data-target-summary="deck"] [data-target-deck-id="${longId}"]`);
	await expect(narrowCompareId).toBeVisible();
	const narrowCompareIdBox = await narrowCompareId.boundingBox();
	expect(narrowCompareIdBox && narrowCompareIdBox.x >= 0 && narrowCompareIdBox.x + narrowCompareIdBox.width <= 320 + 1).toBe(true);
	await expectNoHorizontalOverflow(page);

	// 1440px 일반 비교 화면에서도 선택 옵션·요약·적용 버튼 접근성 이름에 실제 ID가 보인다.
	await page.setViewportSize({ width: 1440, height: 900 });
	await expect(deck(page).locator('option[value="pages"]')).toHaveText(`pages · ${dupTitle}`);
	await expect(deck(page).locator(`option[value="${longId}"]`)).toHaveText(`${longId} · ${dupTitle}`);
	await expect(deck(page).locator('option[value="demo"]')).not.toHaveText(/^demo · /);
	await expect(page.locator(`[data-target-summary="deck"] [data-target-deck-id="${longId}"]`)).toBeVisible();
	await expect(page.locator(`[data-use="${NIGHT}"]`)).toHaveAttribute('aria-label', new RegExp(longId));
	await expectNoHorizontalOverflow(page);
});

test('확대에서 출처표 아래까지 스크롤한 뒤 고정 도구에서 테마 찾기를 누르면 검색과 결과가 고정 도구줄 아래에 보인다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const hub = await library.start();
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto(hub.url + '/themes?deck=pages&stop=4&theme=' + PAPER + '&large=1');
	await readyStage(page, PAPER, 4);

	await page.locator('[data-table]').getByText('이 테마를 만든 근거').click();
	await expect(page.locator('[data-table] table')).toBeVisible();
	await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
	expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);

	await page.getByRole('button', { name: '테마 찾기' }).click();
	const search = page.getByRole('searchbox', { name: '테마 검색' });
	await expect(search).toBeVisible();
	await expect(search).toBeFocused();

	const toolbarBox = await page.locator('[data-slot="toolbar"]').boundingBox();
	const searchBox = await search.boundingBox();
	expect(toolbarBox && searchBox).toBeTruthy();
	if (toolbarBox && searchBox) {
		expect(searchBox.y).toBeGreaterThanOrEqual(toolbarBox.y + toolbarBox.height - 1);
		expect(searchBox.y + searchBox.height).toBeLessThanOrEqual(720);
	}

	await search.fill('밤의 시야');
	const results = page.getByRole('group', { name: '테마 검색 결과' });
	await expect(results).toBeVisible();
	const resultsBox = await results.boundingBox();
	expect(toolbarBox && resultsBox).toBeTruthy();
	if (toolbarBox && resultsBox) {
		expect(resultsBox.y).toBeGreaterThanOrEqual(toolbarBox.y + toolbarBox.height - 1);
		expect(resultsBox.y + resultsBox.height).toBeLessThanOrEqual(720);
	}
});

test('슬라이드 11에 장면 셋이 있을 때 11을 반복 입력하면 시작 위치 기준으로 순환하고 포커스를 유지한다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const { root, git } = library.repo;
	const file = join(root, 'decks/pages/deck.json');
	const original = JSON.parse(await readFile(file, 'utf8'));
	const single = original.segments[0];
	const multi = original.segments[2];
	const segments = [
		...Array.from({ length: 10 }, (_, i) => ({ ...single, id: `s${i + 1}` })),
		{ ...multi, id: 's11' },
		{ ...single, id: 's12' }
	];
	await writeFile(file, JSON.stringify({ ...original, segments }));
	await git('add', 'decks/pages/deck.json');
	await git('commit', '-qm', '슬라이드 11에 장면 셋');

	const hub = await library.start();
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto(hub.url + '/themes?deck=pages&stop=10&theme=' + NIGHT);
	await expect(stop(page).locator('option')).toHaveCount(14, { timeout: WAIT });
	await expect(stop(page)).toHaveValue('10');

	await stop(page).focus();
	for (const expected of ['11', '12', '10']) {
		await page.keyboard.press('1');
		await page.keyboard.press('1');
		await expect(stop(page)).toHaveValue(expected);
		await expect(stop(page)).toBeFocused();
	}
	await page.keyboard.press('Tab');
	await expect(stop(page)).not.toBeFocused();
});

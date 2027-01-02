/** 견주기의 실제 장표·참고, 보기 주소와 늦게 도착하는 응답을 두 엔진에서 검사한다. */
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Browser, chromium, expect, type Page, type Response } from '@playwright/test';
import { CAPTURE_CHROME, repaintInPage } from '../../src/platform/capture-browser.server.ts';
import { HUB } from '../helpers/build.ts';
import { button, clipboard, loaded, SET, tabTo, test, TITLE } from '../helpers/library-e2e.ts';
import { differingPixels } from '../helpers/png.ts';
import { holdingRelay } from '../helpers/relay.ts';
import {
	cell, choose, deck, firstGrid, group, NIGHT, PAPER, readyStage, review, row, sourceLinks, sources, stage, stop, unfold, unfoldReview, WAIT
} from '../helpers/theme-e2e.ts';
import { themeCss } from '../helpers/theme.ts';
import { worktreeChanges, worktreeSnapshot } from '../helpers/worktree.ts';

test.use({ viewport: { width: 1440, height: 900 } });

/** 두 보기에서 보기 방식 전체가 화면 안에 남고 터치와 키보드로 왕복할 수 있어야 한다. */
test('테마 보기 전환이 좁은 화면에서도 잘리지 않는다', async ({ browser, baseURL }) => {
	for (const [width, height] of [[320, 640], [360, 800], [390, 844], [1440, 900]]) {
		const mobile = width < 600;
		const context = await browser.newContext({ baseURL, viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
		try {
			const page = await context.newPage();
			await page.goto('/themes');
			await expect(row(page, PAPER)).toBeVisible();
			const pair = button(page, '나란히');
			const grid = button(page, '격자');
			for (const [active, next] of [[grid, pair], [pair, grid]]) {
				await expect(active).toHaveAttribute('aria-pressed', 'true');
				const dimensions = await pair.evaluate((element) => ({
					right: element.getBoundingClientRect().right,
					visible: window.visualViewport?.width ?? window.innerWidth,
					document: document.documentElement.scrollWidth,
					scroll: window.scrollX
				}));
				expect(dimensions.right, `${width}px에서 나란히 단추의 오른쪽`).toBeLessThanOrEqual(dimensions.visible);
				expect(dimensions.document).toBe(width);
				expect(dimensions.scroll).toBe(0);
				if (mobile) await next.tap();
				else {
					await next.focus();
					await next.press('Enter');
					await expect(next).toBeFocused();
				}
				await expect(next).toHaveAttribute('aria-pressed', 'true');
			}
		} finally {
			await context.close();
		}
	}
});

/** 보이는 축소 그림과 확대 무대가 같은 입력을 가리키는지 독립된 원래 크기 문서에서 대조한다. */
async function compareChart(page: Page, id: string, received: Map<string, Response>, raster: Browser | null) {
	const slide = cell(page, id, 3);
	const image = slide.locator('img');
	await loaded(image);
	const picture = new URL(await image.evaluate((el: HTMLImageElement) => el.currentSrc));
	expect(picture.pathname).toBe('/themes/specimen/thumbnails/3');
	expect(picture.searchParams.get('theme')).toBe(id);
	for (const key of ['generation', 'comparison']) expect(picture.searchParams.get(key)).toBeTruthy();
	const thumbnail = received.get(picture.href);
	if (!thumbnail) throw new Error('격자에 표시한 그림 응답이 없습니다. ' + picture.href);
	expect(thumbnail.status()).toBe(200);
	const png = await thumbnail.body();
	await slide.click();
	const active = await readyStage(page, id, 3);
	await expect(active.locator('.ph-page-number')).toHaveText('4');
	await expect(active.locator('.ph-page-source')).toHaveText('점의 수 = 한 줄의 점 개수 × 줄 수');
	await expect(active.locator('.bar')).toHaveCount(24);

	const src = new URL(await stage(page).evaluate((el: HTMLIFrameElement) => el.src));
	expect(src.pathname).toBe('/themes/specimen/capture');
	for (const key of ['theme', 'generation', 'comparison']) {
		expect(src.searchParams.get(key)).toBe(picture.searchParams.get(key));
	}
	// 확대 무대는 창에 따라 축소된다. 같은 URL을 썸네일의 논리 해상도로 열어 픽셀을 비교한다.
	const full = await (raster ?? page.context()).newPage();
	try {
		await full.setViewportSize({ width: 1280, height: 720 });
		await full.goto(src.href);
		await full.evaluate(async () => {
			await window.__deck.ready();
			await window.__deck.seek(3);
			await window.__deck.ready();
		});
		await full.evaluate(repaintInPage);
		expect(differingPixels(png, await full.screenshot())).toBe(0);
	} finally {
		await full.close();
	}
	await page.locator('#close-stage').click();
	await expect(slide).toBeFocused();
	await expect(stage(page)).toHaveCount(0);
	return png;
}

test('격자의 같은 열을 두 후보로 확대하면 각 썸네일과 무대의 쪽·출처·그림이 일치한다', async ({ page, browserName }) => {
	test.setTimeout(120_000);
	const received = new Map<string, Response>();
	page.on('response', (response) => {
		if (new URL(response.url()).pathname === '/themes/specimen/thumbnails/3') received.set(response.url(), response);
	});
	await page.goto('/themes');
	await firstGrid(page);
	await expect(deck(page)).toHaveValue('');
	await expect(deck(page).locator('option')).toHaveCount(3);
	// 썸네일을 찍는 Chrome 은 래스터를 CPU 로 돌려, macOS 에서 GPU 로 그린 화면과 글자·막대의 가장자리가 다르다. 같은 실행 옵션으로 띄워 비교한다
	const raster = browserName === 'chromium' ? await chromium.launch(CAPTURE_CHROME) : null;
	try {
		const paper = await compareChart(page, PAPER, received, raster);
		const night = await compareChart(page, NIGHT, received, raster);
		expect(differingPixels(paper, night)).toBeGreaterThan(0);
	} finally {
		await raster?.close();
	}
});

test('격자와 나란히가 선택을 공유하고 얕은 주소·새로고침·딥링크 모두 덱과 Git을 보존한다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const { repo } = library;
	const head = await repo.git('rev-parse', 'HEAD');
	const before = await worktreeSnapshot(repo.root);
	const hub = await library.start();
	await page.goto(hub.url + '/themes');
	await expect(group(page)).toBeVisible();
	const length = await page.evaluate(() => history.length);
	const asked: string[] = [];
	page.on('request', (request) => {
		if (request.isNavigationRequest() || request.url().includes('/__data.json') || request.method() === 'PUT') asked.push(request.url());
	});
	await group(page).selectOption(SET);
	await expect(page.locator('[data-theme-row]')).toHaveCount(2);
	await deck(page).selectOption('pages');
	await expect(stop(page).locator('option')).toHaveCount(11);
	await stop(page).selectOption('5');
	await choose(page, NIGHT).click();
	await expect(review(page, NIGHT)).toBeVisible();
	// 덱이 지금 쓰는 테마는 묶음 밖이어도 맨 위에 있고, 나란히에서는 첫 상대가 된다.
	await expect(page.locator('[data-theme-row]')).toHaveCount(3);
	await expect(page.locator('[data-theme-row]').first()).toHaveAttribute('data-theme-row', 'default');
	await button(page, '나란히').click();
	await expect(row(page, 'default')).toContainText('지금 쓰는 테마');
	await page.getByRole('combobox', { name: '상대 테마' }).selectOption(PAPER);
	await expect(page.locator('[data-using-elsewhere]')).toContainText('지금 ‘default’ 테마를 씁니다.');
	for (const mode of ['나란히', '격자', '나란히']) {
		await button(page, mode).click();
		await expect(button(page, mode)).toHaveAttribute('aria-pressed', 'true');
		await expect(choose(page, NIGHT)).toHaveAttribute('aria-pressed', 'true');
		await expect(stop(page)).toHaveValue('5');
		for (const id of [PAPER, NIGHT]) {
			await expect(row(page, id).locator('[data-stop]')).toHaveCount(mode === '격자' ? 5 : 1);
			await expect(cell(page, id, 5)).toBeVisible();
		}
		await expect(cell(page, NIGHT, 5)).toHaveAttribute('aria-current', 'true');
		await expect(page.locator('[data-stop][aria-current="true"]')).toHaveCount(1);
		const a = await cell(page, PAPER, 5).boundingBox();
		const b = await cell(page, NIGHT, 5).boundingBox();
		if (!a || !b) throw new Error('두 후보의 선택한 칸이 보여야 합니다.');
		if (mode === '나란히') {
			expect(a.y).toBe(b.y);
			expect(a.x + a.width).toBeLessThanOrEqual(b.x);
		} else {
			expect(a.x).toBe(b.x);
			expect(a.y + a.height).toBeLessThanOrEqual(b.y);
		}
		await expect(stage(page)).toHaveCount(0);
	}
	const expected = { set: SET, deck: 'pages', view: 'pair', stop: '5', theme: NIGHT };
	await expect(page).toHaveURL((url) => Object.entries(expected).every(([key, value]) => url.searchParams.get(key) === value));
	expect(await page.evaluate(() => history.length)).toBe(length);
	expect(asked).toEqual([]);
	await page.reload();
	await expect(group(page)).toHaveValue(SET, { timeout: WAIT });
	await expect(deck(page)).toHaveValue('pages');
	await expect(button(page, '나란히')).toHaveAttribute('aria-pressed', 'true');
	await expect(choose(page, NIGHT)).toHaveAttribute('aria-pressed', 'true');
	await expect(stop(page)).toHaveValue('5');
	await loaded(cell(page, NIGHT, 5).locator('img'));
	await cell(page, NIGHT, 5).click();
	await expect(page).toHaveURL((url) => url.searchParams.get('large') === '1');
	const tab = await page.context().newPage();
	await tab.goto(page.url());
	const root = await readyStage(tab, NIGHT, 5);
	await expect(root.locator('.ph-page-number')).toHaveText('4');
	await expect(root.locator('.ph-page-source')).toContainText('S. Wolfram');
	await expect(root.getByText('한 줄 규칙 256개에 번호가 붙다')).toBeVisible();
	expect(await repo.git('rev-parse', 'HEAD')).toBe(head);
	expect(worktreeChanges(before, await worktreeSnapshot(repo.root))).toEqual([]);
});

test('접힌 판정 안내는 가리켜 적기 옆에 보이고 좁은 화면에서는 숨긴다', async ({ page }) => {
	await page.setViewportSize({ width: 1100, height: 800 });
	await page.goto('/themes');
	const fold = review(page).locator('[data-fold]');
	const summary = fold.getByText('이유 · 상태 · 언어 · 메모 · 요청', { exact: true });
	const point = button(page, '가리켜 적기');
	await expect(point).toBeVisible({ timeout: WAIT });
	await expect(fold).toHaveAttribute('aria-expanded', 'false');
	await expect(summary).toBeVisible();

	for (const width of [1040, 390]) {
		await page.setViewportSize({ width, height: 844 });
		await expect(page.locator('.docked')).toHaveCount(0);
		await expect(fold).toBeVisible();
		await expect(summary).toBeHidden();
		await expect(point).toBeVisible();
	}
});

test('판정 칸은 이름과 좋아요·싫어요만 한 줄로 접혀 있고, 판정을 고르거나 이름을 누르면 펴져 테마를 바꿔도 이어진다', async ({ page, library }) => {
	test.setTimeout(90_000);
	const hub = await library.start();
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto(hub.url + '/themes');
	const form = review(page, PAPER);
	const fold = (id: string) => review(page, id).locator('[data-fold]');
	const note = (id: string) => review(page, id).getByRole('textbox', { name: '메모' });
	await expect(button(form, '좋아요')).toBeEnabled({ timeout: WAIT });
	await expect(note(PAPER)).toHaveCount(0);
	await expect(button(form, '저장')).toHaveCount(0);
	const height = () => page.locator('.docked').evaluate((el: HTMLElement) => el.offsetHeight);
	expect(await height()).toBeLessThanOrEqual(48);

	// 저장은 펴진 칸에 있다. 판정만 고르고 저장할 자리를 찾지 못하는 일이 없어야 한다.
	await button(form, '좋아요').click();
	await expect(fold(PAPER)).toHaveAttribute('aria-expanded', 'true');
	await expect(button(form, '저장')).toBeEnabled();
	await note(PAPER).fill('접어도 남는 메모');
	await choose(page, NIGHT).click();
	await expect(note(NIGHT)).toBeVisible();
	await choose(page, PAPER).click();
	await expect(note(PAPER)).toHaveValue('접어도 남는 메모');

	// 접어도 초안과 저장 단추가 남고, 접힌 채로 저장한다.
	await fold(PAPER).focus();
	await page.keyboard.press('Enter');
	await expect(note(PAPER)).toHaveCount(0);
	await expect(form.getByRole('status')).toHaveText('저장 전');
	await button(form, '저장').click();
	await expect(form.getByRole('status')).toHaveText('저장됨', { timeout: WAIT });
	expect(JSON.parse(await library.repo.git('show', 'HEAD:themes/' + PAPER + '/theme.json')).marks)
		.toEqual({ like: true, reasons: [], note: '접어도 남는 메모' });
	expect(await height()).toBeLessThanOrEqual(48);
});

test('견본 덱을 보는 동안에는 덱을 고르면 테마를 쓸 수 있다고 덱 고르개에 적고, 덱을 고르면 거둔다', async ({ page, library }) => {
	const hub = await library.start();
	const line = page.getByText('덱을 고르면 그 덱에 쓸 수 있습니다');
	await page.goto(hub.url + '/themes');
	await expect(line).toBeVisible({ timeout: WAIT });
	await expect(deck(page)).toHaveAccessibleDescription('덱을 고르면 그 덱에 쓸 수 있습니다');
	await expect(page.locator('[data-use]')).toHaveCount(0);
	await deck(page).selectOption('pages');
	await expect(page.locator('[data-use]').first()).toBeEnabled({ timeout: WAIT });
	await expect(line).toHaveCount(0);
	await expect(page.getByRole('link', { name: '덱 편집 열기' })).toHaveAttribute('href', '/decks/pages/edit?panel=deck');
	const search = page.getByRole('searchbox', { name: '테마 검색' });
	const beforeSearch = await page.getByRole('combobox', { name: '테마 선택' }).inputValue();
	await search.fill('no-match-xyz');
	await expect(page.getByText('검색에 맞는 테마가 없습니다.')).toBeVisible();
	// 검색 중에도 비교 미리보기와 기존 적용 기준은 유지되고, 고르기 전까지 선택은 바뀌지 않는다.
	await expect(page.locator('[data-board]')).toBeVisible();
	await expect(page.locator('[data-use]').first()).toBeEnabled();
	await expect(page.getByRole('combobox', { name: '테마 선택' })).toHaveValue(beforeSearch);
	await search.fill(PAPER);
	await search.press('Enter');
	await expect(search).toHaveValue('');
	await expect(page.getByRole('combobox', { name: '테마 선택' })).toHaveValue(PAPER);
	// 저장할 수 없는 곳에서는 약속하지 않는다.
	await page.goto('/themes');
	await expect(page.locator('[data-review]')).toBeVisible({ timeout: WAIT });
	await expect(line).toHaveCount(0);
});

/** 실제 덱 문서만 센다. 출처 대화창의 샌드박스는 별도 문서다. */
async function peakStages(page: Page) {
	await page.addInitScript(() => {
		let max = 0;
		new MutationObserver(() => {
			max = Math.max(max, document.querySelectorAll('iframe[src*="/capture?"]').length);
		}).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
		Object.assign(window, { peakStages: () => max });
	});
	return () => page.evaluate(() => Reflect.get(window, 'peakStages')());
}

test('확대 무대가 본문 폭을 다 쓰고, 접어 둔 근거 표를 펴고 출처를 열고 닫아도 무대와 판정의 위치가 유지된다', async ({ page }) => {
	test.setTimeout(90_000);
	const peak = await peakStages(page);
	await page.goto('/themes?theme=' + PAPER);
	const links = sourceLinks(page, PAPER);
	await expect(unfold(page, PAPER)).toHaveText(/출처 5 .*4쪽/, { timeout: WAIT });
	await expect(links).toHaveCount(0);
	await unfold(page, PAPER).click();
	await expect(unfold(page, PAPER)).toHaveAttribute('aria-expanded', 'true');
	await expect(links).toHaveCount(5);
	const fourth = links.first();
	await fourth.click();
	const reference = page.getByRole('dialog', { name: TITLE });
	await expect(button(reference, '4쪽')).toHaveAttribute('aria-pressed', 'true');
	await loaded(reference.getByRole('img'));
	await page.keyboard.press('Escape');
	await expect(fourth).toBeFocused();
	expect(await peak()).toBe(0);

	const open = row(page, PAPER).locator('[data-expand]');
	await open.click();
	const active = await readyStage(page, PAPER, 0);
	await expect(active.locator('h1')).toHaveText('점으로 그리는 삼각수');
	await expect(active.locator('.ph-page-frame')).toHaveCount(0);
	const table = page.locator('[data-table]');
	const rows = table.locator('tbody tr');
	await expect(table.locator('table')).toBeHidden();
	await table.getByText('이 테마를 만든 근거').click();
	await expect(table.locator('table')).toBeVisible();
	const data = JSON.parse(await readFile(join(HUB, 'examples/content/themes', PAPER, 'theme.json'), 'utf8'));
	await expect(rows).toHaveCount(data.reinterpret.length);
	for (const [i, entry] of data.reinterpret.entries()) {
		await expect(rows.nth(i)).toContainText(entry.why);
		if (entry.ours) await expect(rows.nth(i)).toContainText(entry.ours);
	}
	for (const mode of ['격자', '나란히']) {
		if (mode === '나란히') {
			await page.locator('#close-stage').click();
			await button(page, mode).click();
			await open.click();
			await readyStage(page, PAPER, 0);
		}
		const box = await stage(page).boundingBox();
		const below = await table.boundingBox();
		const marks = await review(page).boundingBox();
		if (!box || !below || !marks) throw new Error('확대 무대·근거 표·판정 위치를 읽지 못했습니다.');
		// 무대 테두리 1px 을 뺀 본문 폭이다.
		expect(box.width).toBeGreaterThanOrEqual(marks.width - 2);
		expect(below.y).toBeGreaterThanOrEqual(box.y + box.height);
		// 판정 칸은 창 아래에 붙어 있고, 접은 동안 무대를 가리지 않는다.
		expect(marks.y).toBeGreaterThanOrEqual(box.y + box.height);
		expect(marks.y + marks.height).toBeLessThanOrEqual(900);
	}
	const taste = links.nth(2);
	await taste.click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('combobox')).toHaveValue('generations');
	await expect(dialog.locator('iframe[sandbox]')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(taste).toBeFocused();
	await expect(table).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(open).toBeFocused();
	await expect(stage(page)).toHaveCount(0);
	expect(await peak()).toBe(1);
});

test('크게 보기의 도구 줄은 한 줄이고, 테마 고르개에서 위아래 화살표로 앞뒤 테마를 바로 견준다', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto('/themes?deck=pages&large=1&theme=' + PAPER);
	await readyStage(page, PAPER, 0);
	expect(await page.locator('[data-slot=toolbar]').evaluate((el: HTMLElement) => el.offsetHeight)).toBeLessThanOrEqual(44);
	const theme = page.getByRole('combobox', { name: '테마 선택' });
	const ids = await theme.locator('option').evaluateAll((options) => options.map((option) => option.getAttribute('value') ?? ''));
	const at = ids.indexOf(PAPER);
	const [next, key, back] = at + 1 < ids.length ? [ids[at + 1], 'ArrowDown', 'ArrowUp'] : [ids[at - 1], 'ArrowUp', 'ArrowDown'];
	await theme.focus();
	await page.keyboard.press(key);
	await expect(theme).toHaveValue(next);
	await expect(theme).toBeFocused();
	await readyStage(page, next, 0);
	await page.keyboard.press(back);
	await readyStage(page, PAPER, 0);
	// 끝에서는 다른 테마로 넘어가지 않는다.
	for (let i = 0; i < ids.length; i++) await page.keyboard.press('ArrowUp');
	await expect(theme).toHaveValue(ids[0]);
});

test('어느 테마를 골라도 그 줄과 판정 칸이 한 화면에 있고, 좁은 화면에서는 판정 칸을 그 줄 바로 아래에 편다', async ({ page }) => {
	test.setTimeout(90_000);
	const inside = async (id: string, last: number) => {
		const [slides, form] = [row(page, id).locator('[data-slides]'), review(page, id)];
		await expect(form).toBeVisible({ timeout: WAIT });
		await expect.poll(async () => {
			const [a, b] = [await slides.boundingBox(), await form.boundingBox()];
			return a && b && { shown: a.y >= 0 && b.y + b.height <= last, apart: a.y + a.height <= b.y };
		}).toEqual({ shown: true, apart: true });
	};
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto('/themes?deck=pages');
	await expect(row(page, NIGHT)).toBeAttached({ timeout: WAIT });
	expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(720);
	for (const id of [NIGHT, 'default', PAPER]) {
		await page.getByRole('combobox', { name: '테마 선택' }).selectOption(id);
		await inside(id, 720);
	}
	await page.goto('/themes?deck=pages&theme=' + NIGHT);
	await inside(NIGHT, 720);

	// 남긴 요청은 판정 칸보다 늦게 온다. 판정 칸이 길어진 뒤에도 고른 줄이 가리지 않는다.
	await page.route('**/api/requests', async (route) => {
		const answer = await route.fetch();
		const body = await answer.json() as { requests: unknown[] };
		const id = 'edc47f50-3188-4ad8-8020-1268eb153303';
		const request = { id, at: '2026-12-22T08:00:00Z', target: { theme: NIGHT }, text: '밤 배경의 대비를 높여 주세요.', status: 'doing' };
		await route.fulfill({ response: answer, json: { ...body, requests: [
			...body.requests, { file: `library/requests/${id}.json`, deck: null, id, request, issues: [], etag: '"' + 'a'.repeat(64) + '"', raw: JSON.stringify(request) }
		] } });
	});
	await page.goto('/themes?deck=pages&theme=' + NIGHT);
	await unfoldReview(page, NIGHT);
	await expect(page.locator('.docked')).toContainText('밤 배경의 대비를 높여 주세요.', { timeout: WAIT });
	await inside(NIGHT, 720);
	await page.unroute('**/api/requests');

	await page.setViewportSize({ width: 390, height: 844 });
	for (const id of [PAPER, NIGHT]) {
		await choose(page, id).click();
		await expect(page.locator('[data-review]')).toHaveCount(1);
		await inside(id, 844);
	}
	const [strip, form] = [await sources(page, NIGHT).boundingBox(), await review(page, NIGHT).boundingBox()];
	if (!strip || !form) throw new Error('출처와 판정 칸이 보여야 합니다.');
	expect(form.y - strip.y - strip.height).toBeLessThan(40);
});

for (const { width, touch } of [{ width: 1100, touch: false }, { width: 390, touch: true }]) {
	test.describe(`${width}px 창`, () => {
		test.use({ viewport: { width, height: 844 }, hasTouch: touch, isMobile: touch });
		test('출처마다 종류가 아니라 제목과 쪽이 보인다', async ({ page }) => {
			await page.goto('/themes?theme=' + PAPER);
			await unfold(page, PAPER).click();
			const links = sourceLinks(page, PAPER);
			await expect(links).toHaveText([/^한 칸에서 시작하는 무늬\s+4쪽$/, '같은 시작, 다른 규칙', /^규칙 30의 비대칭무늬\s+generations$/, '두 규칙을 나누는 색', '한글과 숫자를 함께 쓰는 서체'], { useInnerText: true });
			for (const link of await links.all()) {
				const box = await link.boundingBox();
				if (!box) throw new Error('출처 단추의 자리를 읽지 못했습니다.');
				expect(box.x + box.width).toBeLessThanOrEqual(width);
				if (touch) expect(box.height).toBeGreaterThanOrEqual(44);
			}
		});
	});
}

test('격자에서 늦게 돌아온 이전 덱의 자리 목록이 나란히의 최종 선택을 바꾸지 않는다', async ({ page }) => {
	test.setTimeout(90_000);
	const held = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const done = Promise.withResolvers<void>();
	await page.route('**/decks/demo/stops*', async (route) => {
		try {
			const response = await route.fetch();
			expect(response.status()).toBe(200);
			held.resolve();
			await release.promise;
			await route.fulfill({ response });
		} finally {
			done.resolve();
		}
	}, { times: 1 });
	try {
		await page.goto('/themes?theme=' + NIGHT);
		await expect(cell(page, NIGHT, 0)).toBeVisible();
		await deck(page).selectOption('demo');
		await held.promise;
		await deck(page).selectOption('pages');
		await expect(stop(page).locator('option')).toHaveCount(11);
		await stop(page).selectOption('10');
		await button(page, '나란히').click();
		await loaded(cell(page, NIGHT, 10).locator('img'));
		release.resolve();
		await done.promise;
		await cell(page, NIGHT, 10).click();
		const root = await readyStage(page, NIGHT, 10);
		await expect(root.getByText('규칙은 짧고, 따라가 본 결과는 길다')).toBeVisible();
		await expect(stop(page).locator('option')).toHaveCount(11);
		await expect(stage(page)).toHaveAttribute('src', /\/decks\/pages\/capture\?/);
	} finally {
		release.resolve();
	}
});

test('덱을 바꾸면 그리던 앞 덱의 그림을 기다리지 않는다', async ({ page, baseURL }) => {
	const relay = await holdingRelay(baseURL ?? '', (path) => path.startsWith('/themes/specimen/thumbnails/'));
	try {
		await page.goto(relay.url + '/themes');
		await expect.poll(() => relay.held.size, { timeout: WAIT }).toBeGreaterThanOrEqual(2);
		await deck(page).selectOption('pages');
		await expect(stop(page).locator('option')).toHaveCount(11);
		await loaded(cell(page, PAPER, 0).locator('img'));
	} finally {
		relay.close();
	}
});

for (const chosen of ['', SET]) {
	test(`묶음 이름이 늦게 도착하면 ${chosen ? '고른 묶음을 유지한다' : '선택 칸의 폭을 그 이름에 맞춘다'}`, async ({ page }) => {
		const held = Promise.withResolvers<void>();
		await page.route((url) => url.pathname.startsWith('/api/') && url.pathname.endsWith('/library'), async (route) => {
			await held.promise;
			await route.continue();
		});
		await page.goto('/themes?set=' + chosen);
		const option = group(page).locator('option').nth(1);
		await expect(option).toHaveText(SET);
		await expect(group(page)).toHaveValue(chosen);
		held.resolve();
		await expect(option).toHaveText('규칙을 한눈에 보여 주는 화면');
		await expect(group(page)).toHaveValue(chosen);
		// 처음부터 같은 이름으로 만든 칸이 기준이다. Chrome은 있던 option의 글자만 바뀌면 이전 폭을 그대로 둔다.
		await expect.poll(() => group(page).evaluate((select) => {
			const label = select.parentElement;
			const fresh = label?.cloneNode(true);
			if (!label || !(fresh instanceof HTMLElement)) throw new Error('묶음 선택 칸을 복사하지 못했습니다.');
			label.after(fresh);
			const expected = fresh.querySelector('select')?.getBoundingClientRect().width;
			fresh.remove();
			return expected === select.getBoundingClientRect().width;
		})).toBe(true);
	});
}

test('작업 공간의 빠른 테마·자리 변경과 새 세대 교체 중 확대 무대는 최대 하나다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const draft = await library.repo.addWorktree('draft', 'draft');
	const hub = await library.start();
	const peak = await peakStages(page);
	await page.goto(hub.url + '/themes');
	await expect(row(page, PAPER)).toBeVisible({ timeout: WAIT });
	await page.getByTestId('workspace-menu').click();
	await page.locator('[data-workspace-name="draft"]').click();
	await expect(page).toHaveURL((url) => url.pathname === '/w/draft/themes', { timeout: WAIT });
	await expect(row(page, NIGHT)).toBeVisible({ timeout: WAIT });
	await row(page, NIGHT).scrollIntoViewIfNeeded();
	await row(page, PAPER).scrollIntoViewIfNeeded();
	expect(await peak()).toBe(0);
	await cell(page, PAPER, 0).click();
	await readyStage(page, PAPER, 0);
	await expect(stage(page)).toHaveAttribute('src', /\/w\/draft\/themes\/specimen\/capture\?/);
	for (const id of [NIGHT, PAPER, NIGHT, PAPER]) await page.getByRole('combobox', { name: '테마 선택' }).selectOption(id);
	for (const at of [7, 2, 5, 0, 4, 1, 6, 3]) await stop(page).selectOption(String(at));
	const active = await readyStage(page, PAPER, 3);
	await expect(active.locator('.bar')).toHaveCount(24);
	const generation = () => stage(page).evaluate((el: HTMLIFrameElement) => new URL(el.src).searchParams.get('generation'));
	const first = await generation();
	expect(first).toMatch(/^[a-f0-9]{16}$/);

	// 실제 감시 빌드가 새 세대를 올린다. 같은 자리에 도착해야 한다.
	const scene = join(draft, 'scenes/sample-card/Scene.svelte');
	const old = await readFile(scene, 'utf8');
	expect(old).toContain('<h2>{title}');
	await writeFile(scene, old.replace('<h2>{title}', '<h2>작업 공간 {title}'));
	await expect.poll(generation, { timeout: WAIT }).not.toBe(first);
	await readyStage(page, PAPER, 3);
	expect(await generation()).toMatch(/^[a-f0-9]{16}$/);
	await expect(active.locator('.bar')).toHaveCount(24);
	await page.locator('#close-stage').click();
	await expect(stage(page)).toHaveCount(0);
	await expect(cell(page, PAPER, 3).locator('img')).toHaveAttribute('src', /\/w\/draft\/themes\/specimen\/thumbnails\/3\?/);
	await page.getByTestId('workspace-menu').click();
	await page.getByTestId('workspace-menu-live').click();
	await expect(page).toHaveURL((url) => url.pathname === '/themes', { timeout: WAIT });
	await expect(cell(page, PAPER, 0)).toBeVisible({ timeout: WAIT });
	expect(await peak()).toBe(1);
});

test('장표 한 칸의 일시 실패와 검사에서 빠진 테마가 정상 행을 막지 않는다', async ({ page, library }) => {
	test.setTimeout(90_000);
	const css = join(library.repo.root, 'themes', NIGHT, 'theme.css');
	await writeFile(css, themeCss(NIGHT, '', ['--color-accent']));
	await library.repo.git('add', css);
	await library.repo.git('commit', '-qm', '강조색 토큰이 빠진 테마');
	const hub = await library.start();
	await page.route((url) => url.pathname === '/themes/specimen/thumbnails/0' && url.searchParams.get('theme') === PAPER,
		(route) => route.fulfill({ status: 503, body: '' }), { times: 1 });
	const second = Promise.withResolvers<void>();
	await page.route((url) => url.pathname === '/themes/specimen/thumbnails/1' && url.searchParams.get('theme') === PAPER,
		async (route) => { await second.promise; await route.continue(); });
	await page.goto(hub.url + '/themes?theme=' + PAPER);
	const issue = page.locator(`[data-theme-error="${NIGHT}"]`);
	await expect(issue).toBeVisible();
	await expect(issue).toContainText('--color-accent');
	const failed = cell(page, PAPER, 0);
	await expect(failed).toContainText('미리보기를 만들지 못했습니다.', { timeout: WAIT });
	// 기다리는 칸에는 실패한 칸과 다른 표시가 서고, 다 받으면 걷힌다.
	await expect(cell(page, PAPER, 1).locator('svg')).toBeVisible();
	await expect(cell(page, PAPER, 1)).not.toContainText('만들지 못했습니다');
	second.resolve();
	await loaded(cell(page, PAPER, 1).locator('img'));
	await expect(cell(page, PAPER, 1).locator('svg')).toHaveCount(0);
	await failed.getByRole('button', { name: /다시|재시도/ }).click();
	await loaded(failed.locator('img'));
	await expect(failed).not.toContainText('미리보기를 만들지 못했습니다.');
	await cell(page, PAPER, 1).click();
	await readyStage(page, PAPER, 1);
});

test('기본 테마만 있는 내용에서도 견본을 열고 흡수 방법을 찾는다', async ({ page, library }) => {
	test.setTimeout(90_000);
	const { root, git } = library.repo;
	await rename(join(root, 'themes'), join(root, 'unlisted'));
	await git('add', '-A');
	await git('commit', '-qm', '내용 테마 없음');
	const hub = await library.start();
	await page.goto(hub.url + '/themes');
	const guide = page.getByRole('link', { name: '테마 흡수 방법' });
	await expect(guide).toBeVisible({ timeout: WAIT });
	await expect(guide).toHaveAttribute('href', /^(https:\/\/|\/).+/);
	await expect(guide).toHaveAttribute('href', /\/skills\/absorbing-themes\/SKILL\.md$/);
	await loaded(cell(page, 'default', 0).locator('img'));
	await cell(page, 'default', 0).click();
	const rootTheme = await readyStage(page, 'default', 0);
	await expect(rootTheme.locator('h1')).toHaveText('점으로 그리는 삼각수');
});

test('키보드만으로 사이드바·덱·자리·확대·출처·복사와 판정을 걷고 한글 조합 중에는 이동하지 않는다', async ({ page, library }) => {
	test.setTimeout(120_000);
	// 네이티브 고르개에서 두 엔진 모두 실제 글쇠로 타이핑할 수 있는 제목을 쓴다.
	const { repo } = library;
	const path = join(repo.root, 'decks/pages/deck.json');
	const content = JSON.parse(await readFile(path, 'utf8'));
	await writeFile(path, JSON.stringify({ ...content, title: 'Pages' }));
	await repo.git('add', path);
	await repo.git('commit', '-qm', '키보드로 찾을 덱 제목');
	const hub = await library.start();
	const calls = await clipboard(page);
	await page.goto(hub.url + '/decks');
	const sidebar = page.locator('[data-slot="sidebar"]');
	await expect(sidebar.locator('[data-slot="kbd"]').first()).toBeVisible();
	await tabTo(page, sidebar.getByRole('link', { name: '테마', exact: true }));
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(hub.url + '/themes', { timeout: WAIT });
	await expect(deck(page).locator('option[value="pages"]')).toHaveText('Pages', { timeout: WAIT });
	await tabTo(page, deck(page));
	await page.keyboard.press('p');
	await expect(deck(page)).toHaveValue('pages');
	await expect(stop(page).locator('option')).toHaveCount(11);
	await tabTo(page, stop(page));
	await page.keyboard.press('3');
	await expect(stop(page)).toHaveValue('2');
	const open = row(page, PAPER).locator('[data-expand]');
	await tabTo(page, open);
	await page.keyboard.press('Enter');
	await readyStage(page, PAPER, 2);
	await expect(page.locator('#close-stage')).toBeFocused();
	const source = sources(page, PAPER).getByRole('button').first();
	await tabTo(page, source);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog', { name: TITLE })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(source).toBeFocused();
	await expect(stage(page)).toBeVisible();
	await page.keyboard.press('ArrowRight');
	await expect(stop(page)).toHaveValue('3');
	await page.keyboard.press('Escape');
	await expect(open).toBeFocused();
	const copy = row(page, PAPER).locator(`[title="theme:${PAPER}"]`);
	await tabTo(page, copy, 20, true);
	await page.keyboard.press('Enter');
	await expect.poll(() => calls).toEqual(['theme:' + PAPER]);

	// OS 입력기의 조합 상태는 자동화하지 못하므로 isComposing과 물리 키를 함께 보낸다.
	const compose = (key: string, code: string, isComposing: boolean) => page.evaluate((init) =>
		document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {
			...init, shiftKey: init.key === '?', bubbles: true, cancelable: true
		})), { key, code, isComposing });
	expect(await compose('ArrowLeft', 'ArrowLeft', true)).toBe(true);
	expect(await compose('?', 'Slash', true)).toBe(true);
	await expect(stop(page)).toHaveValue('3');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	expect(await compose('?', 'Slash', false)).toBe(false);
	const shortcuts = page.getByRole('dialog', { name: '단축키' });
	await expect(shortcuts).toContainText('이전 장면');
	await page.keyboard.press('Escape');
	await expect(shortcuts).toHaveCount(0);
	const form = review(page);
	await tabTo(page, button(form, '좋아요'), 80);
	await page.keyboard.press('Enter');
	await tabTo(page, button(form, '여백'));
	await page.keyboard.press('Space');
	await expect(button(form, '여백')).toHaveAttribute('aria-pressed', 'true');
	const note = form.getByRole('textbox', { name: '메모' });
	await tabTo(page, note);
	await page.keyboard.insertText('눈금 사이');
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('Shift+Slash');
	await expect(note).toHaveValue('눈금 사?이');
	await expect(stop(page)).toHaveValue('3');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await tabTo(page, button(form, '저장'));
	await page.keyboard.press('Enter');
	await expect(form).toContainText('저장됨', { timeout: WAIT });
});

test('비교할 장면의 두 테마 그림을 나머지 열보다 먼저 요청한다', async ({ page }) => {
	const first: URL[] = [];
	await page.route('**/thumbnails/*', (route) => {
		first.push(new URL(route.request().url()));
		return route.fulfill({ path: join(import.meta.dirname, 'present.spec.ts-snapshots', 'stop-1-chrome-linux.png') });
	});
	await page.goto('/themes?theme=' + NIGHT + '&other=' + PAPER + '&stop=3');
	await expect.poll(() => first.length).toBeGreaterThanOrEqual(2);
	expect(first.slice(0, 2).map((url) => url.pathname)).toEqual(Array(2).fill('/themes/specimen/thumbnails/3'));
	expect(first.slice(0, 2).map((url) => url.searchParams.get('theme')).sort()).toEqual([NIGHT, PAPER].sort());
});

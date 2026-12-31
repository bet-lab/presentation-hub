/** 한 테마의 견본 모음과 스펙을 연다. 스펙에 적힌 값은 같은 판의 무대가 실제로 계산하고 그린 것과 대조한다. */
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { button, loaded, test } from '../helpers/library-e2e.ts';
import { differingPixels } from '../helpers/png.ts';
import { deck, NIGHT, PAPER, readyStage, row, stage, stop, WAIT } from '../helpers/theme-e2e.ts';
import { worktreeChanges, worktreeSnapshot } from '../helpers/worktree.ts';

const LAYOUTS = ['표지', '두 단', '큰 숫자', '막대 차트', '선 차트', '도형 배치', '큰 그림', '그림 여러 장', '두 안 비교', '표', '타임라인'];
const cards = (page: Page) => page.locator('[data-layouts] > li');
const language = (page: Page) => page.getByRole('combobox', { name: '견본 언어' });
const ratio = (page: Page) => page.getByRole('combobox', { name: '견본 비율' });
const spec = (page: Page, id: string) => page.locator(`[data-spec="${id}"]`);
const color = (page: Page, name: string) => page.locator(`[data-spec-color="${name}"] span`).last();
const size = (page: Page, name: string, column: number) => page.locator(`[data-spec-size="${name}"] td`).nth(column);
const layout = (page: Page, label: string) => page.locator(`[data-spec-layout="${label}"] td`).first();
const read = async (locator: Locator) => (await locator.innerText()).trim();

test.use({ viewport: { width: 1440, height: 900 } });

test('견본 모음에서 고른 레이아웃을 크게 열어 테마·언어·비율을 바꿔도 자리가 남고 파일은 그대로다', async ({ page, library }) => {
	test.setTimeout(150_000);
	const { root } = library.repo;
	const before = await worktreeSnapshot(root);
	const hub = await library.start();
	const writes: string[] = [];
	page.on('request', (request) => { if (request.method() !== 'GET') writes.push(request.method() + ' ' + request.url()); });
	await page.goto(hub.url + '/themes?theme=' + PAPER);
	await button(page, '상세').click();
	await expect(page).toHaveURL(/view=detail/);
	await expect(cards(page)).toHaveCount(LAYOUTS.length, { timeout: WAIT });
	await expect(cards(page).locator('p > span:first-child')).toHaveText(LAYOUTS);
	await expect(page.locator('[data-layout="counts"]')).toContainText('템플릿');
	await expect(page.locator('[data-layout="rows"]')).toContainText('‘차트’ 템플릿');
	await expect(page.locator('[data-layout="sum"]')).toContainText('비교용 구성');

	// 여러 장면이 있는 슬라이드는 다 나타난 마지막 장면을 보인다.
	await expect(page.locator('#layout-7')).toBeVisible();
	await expect(page.locator('#layout-13')).toBeVisible();
	await page.locator('#layout-11').click();
	const paper = await readyStage(page, PAPER, 11);
	await expect(paper.locator('h2')).toHaveText('줄 수와 점의 수');
	await page.getByRole('combobox', { name: '테마 선택' }).selectOption(NIGHT);
	await readyStage(page, NIGHT, 11);
	await language(page).selectOption('en');
	const night = await readyStage(page, NIGHT, 11);
	await expect(night.locator('h2')).toHaveText('Rows and dots');
	await expect(stop(page).locator('option:checked')).toHaveText('표 · 슬라이드 10 / 11');
	await ratio(page).selectOption('800');
	await readyStage(page, NIGHT, 11);
	await expect(stage(page)).toHaveAttribute('src', /lang=en&height=800/);
	await stop(page).selectOption('6');
	await readyStage(page, NIGHT, 6);
	await language(page).selectOption('');
	const korean = await readyStage(page, NIGHT, 6);
	await expect(korean).toContainText('한 줄에 7개씩 모두 6줄');

	// 닫으면 같은 테마의 모음으로 돌아온다. 가운데 장면을 보고 있었어도 그 슬라이드의 칸이 지금 자리다.
	await page.locator('#close-stage').click();
	await expect(page.locator(`[data-detail="${NIGHT}"]`)).toBeVisible();
	await expect(ratio(page)).toHaveValue('800');
	await expect(page.locator('[data-layouts] [aria-current="true"]')).toHaveCount(1);
	await expect(page.locator('[data-layout="sum"] [aria-current="true"]')).toHaveCount(1);

	// 덱을 견주는 화면으로 이어지며 테마가 남는다. 덱에는 제 비율이 있어 견본의 고르개를 거둔다.
	await button(page, '격자').click();
	await deck(page).selectOption('pages');
	await expect(stop(page).locator('option')).toHaveCount(11, { timeout: WAIT });
	await expect(row(page, NIGHT)).toBeVisible();
	await expect(language(page)).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp('theme=' + NIGHT));
	expect(writes).toEqual([]);
	expect(worktreeChanges(before, await worktreeSnapshot(root))).toEqual([]);
});

test('1440×900에서 크게 연 견본의 요약과 견본 고르개가 판정 줄에 가리지 않는다', async ({ page }) => {
	await page.goto(`/themes?view=detail&large=1&stop=11&theme=${PAPER}`);
	await readyStage(page, PAPER, 11);
	const [picture, summary, dock] = [await stage(page).boundingBox(), await page.locator('[data-target-summary]').boundingBox(), await page.locator('.docked').boundingBox()];
	expect(picture?.width).toBeGreaterThan(1150);
	expect((summary?.y ?? 0) + (summary?.height ?? 0)).toBeLessThanOrEqual(dock?.y ?? 0);
	for (const select of [language(page), ratio(page)]) {
		await expect(select).toHaveCount(1);
		await expect(select).toBeInViewport({ ratio: 1 });
	}
});

test('나란히 볼 때 두 테마의 여백과 제목 자리를 함께 적고 다른 값을 가린다', async ({ page }) => {
	await page.goto(`/themes?view=pair&theme=${PAPER}&other=${NIGHT}&stop=1`);
	const facts = (id: string) => row(page, id).locator('[data-layout-facts]');
	await expect(facts(PAPER)).toHaveText(/좌우 여백\s*64px\s*위 여백\s*56px\s*제목 위치\s*위에서 56px\s*제목 맞춤\s*왼쪽\s*제목 아래\s*24px\s*단 간격\s*16px/, { timeout: WAIT });
	await expect(facts(NIGHT)).toHaveText(/좌우 여백\s*128px\s*위 여백\s*80px\s*제목 위치\s*위에서 80px\s*제목 맞춤\s*가운데\s*제목 아래\s*40px\s*단 간격\s*40px/);
	await expect(facts(PAPER).locator('[data-differs]')).toHaveCount(6);
	await page.getByRole('combobox', { name: '상대 테마' }).selectOption('default');
	await expect(facts('default').locator('[data-differs="--layout-margin-left"]')).toHaveText('80px', { timeout: WAIT });
	await expect(facts('default').locator('[data-differs="--layout-title-top"]')).toHaveCount(0);
});

test('스펙의 글꼴·색·레이아웃 값이 세 테마의 무대가 계산하고 그린 값과 같다', async ({ page, context }) => {
	test.setTimeout(150_000);
	const theater = await context.newPage();
	await theater.setViewportSize({ width: 1280, height: 720 });
	const seek = (index: number) => theater.evaluate(async (at) => {
		await window.__deck.seek(at);
		await window.__deck.ready();
	}, index);
	const css = (selector: string, property: string) => theater.locator('.ph-stage:not([inert]) .ph-theme').locator(selector).first()
		.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);
	const rgb = (hex: string) => `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;
	const px = (text: string) => Number(/([\d.]+)px/.exec(text)?.[1]);
	/** 그 글꼴과 굵기로 쓴 글의 그림 */
	const picture = async (font: string, weight: string, synthesis: string) => {
		await theater.evaluate(async ([family, asked, synthesize]) => {
			document.querySelector('#weight-probe')?.remove();
			const probe = document.createElement('div');
			probe.id = 'weight-probe';
			probe.textContent = '한글 Rows 123';
			probe.style.cssText = `position: fixed; inset: 0 auto auto 0; z-index: 9999; width: 640px; padding: 20px; background: #fff; color: #000;
				font: ${asked} 60px/1.3 var(${family}); font-synthesis: ${synthesize}`;
			document.querySelector('.ph-stage:not([inert]) .ph-theme')?.append(probe);
			await document.fonts.ready;
		}, [font, weight, synthesis] as const);
		return theater.locator('#weight-probe').screenshot();
	};
	for (const [id, supplied] of [['default', ['400, 600, 700', '400, 600, 700']], [PAPER, ['700', '500']], [NIGHT, ['300', '400']]] as const) {
		await page.goto('/themes?view=detail&spec=1&theme=' + id);
		await expect(spec(page, id)).toBeVisible({ timeout: WAIT });
		await theater.goto('/themes/specimen/capture?theme=' + id);

		for (const [at, name, heading] of [[0, '--font-size-3xl', 'h1'], [1, '--font-size-xl', 'h2']] as const) {
			await seek(at);
			expect(await css(heading, 'font-size'), id + name).toBe(await read(size(page, name, 0)));
			expect(Number.parseFloat(await css(heading, 'line-height')), id + name).toBeCloseTo(px(await read(size(page, name, 1))), 0);
			const spacing = Number.parseFloat(await read(size(page, name, 2)));
			expect(Number.parseFloat(await css(heading, 'letter-spacing'))).toBeCloseTo(spacing * Number.parseFloat(await css(heading, 'font-size')), 2);
			expect(await css(heading, 'color')).toBe(rgb(await read(color(page, '--color-text-primary'))));
			expect(await css(heading, 'font-weight')).toBe(await read(page.locator('[data-spec-weight="--font-weight-title"] td').first()));
		}
		expect(await css('.columns', 'column-gap')).toBe(await read(layout(page, '단 간격')));
		// 테마의 단 수가 12나 8이어도 두 단 템플릿은 두 단으로 그린다.
		await expect(layout(page, '단 수')).toHaveText(id === NIGHT ? '8단' : '12단');
		expect((await css('.columns', 'grid-template-columns')).split(' ')).toHaveLength(2);
		expect(await css('.ph-page-source', 'font-size')).toBe(await read(size(page, '--layout-source-font-size', 0)));
		await expect(layout(page, '출처')).toContainText(await css('.ph-page-source', 'bottom'));
		await seek(2);
		expect(await css('.value', 'font-size')).toBe(await read(size(page, '--font-number-huge', 0)));
		expect(await css('.value', 'color')).toBe(rgb(await read(color(page, '--color-accent'))));
		await expect(layout(page, '좌우 여백')).toContainText('왼쪽 ' + await css('.big-number', 'padding-left'));
		await seek(3);
		const series = await theater.locator('.ph-stage:not([inert]) .swatch').evaluateAll((all) => all.map((el) => getComputedStyle(el).backgroundColor));
		expect(series).toHaveLength(6);
		for (const [i, drawn] of series.entries()) expect(drawn).toBe(rgb(await read(color(page, '--chart-series-' + (i + 1)))));
		expect(await css('.legend li', 'font-size')).toBe(await read(size(page, '--chart-legend-font-size', 0)));
		expect(await css('.tick', 'font-size')).toBe(await read(size(page, '--chart-tick-font-size', 0)));

		for (const [i, label] of ['제목', '본문'].entries()) {
			await expect(page.locator(`[data-spec-font="${label}"] td`).first()).toContainText('Pretendard');
			await expect(page.locator(`[data-spec-font="${label}"] td`).nth(1)).toHaveText(supplied[i]);
		}
		// 요청한 굵기로 쓴 글을 스펙이 적은 파일의 굵기로 쓴 글과 견준다. 덧그린 굵은 글씨만 덧그리기를 막은 그림과 다르다.
		for (const name of ['light', 'normal', 'medium', 'semibold', 'bold', 'extrabold']) {
			const cells = page.locator(`[data-spec-weight="--font-weight-${name}"] td`);
			const asked = await read(cells.first());
			for (const [i, font] of ['--font-heading', '--font-sans'].entries()) {
				const cell = cells.nth(i + 1);
				const from = await cell.getAttribute('data-drawn');
				const file = /^\d+/.exec(await read(cell))?.[0] ?? '';
				const which = [id, font, asked, from].join(' ');
				const plain = await picture(font, file, 'none');
				expect(differingPixels(await picture(font, asked, 'none'), plain), which).toBe(0);
				expect(differingPixels(await picture(font, asked, 'weight'), plain) > 0, which).toBe(from === 'thickened');
			}
		}
	}
	await theater.close();
});

test('테마 파일이 바뀌면 새 값만 남고, 없거나 잘못된 값과 읽지 못한 CSS는 상태로 알린다', async ({ page, library }) => {
	test.setTimeout(150_000);
	const file = join(library.repo.root, 'themes', PAPER, 'theme.css');
	const original = await readFile(file, 'utf8');
	const hub = await library.start();
	await page.goto(hub.url + '/themes?view=detail&spec=1&theme=' + PAPER);
	await expect(layout(page, '단 수')).toHaveText('12단', { timeout: WAIT });
	await expect(color(page, '--color-accent')).toHaveText('#953427');
	await writeFile(file, original
		.replace('--layout-columns: 12;', '--layout-columns: 5;')
		.replace('--color-accent: #953427;', '--color-accent: #00804080;')
		.replace('--layout-title-gap: var(--spacing-6);', '--layout-title-gap: wide;')
		.replace('font-weight: 700;', 'font-weight: 500;'));
	await expect(layout(page, '단 수')).toHaveText('5단', { timeout: WAIT });
	await expect(color(page, '--color-accent')).toHaveText('#00804080');
	await expect(layout(page, '제목 아래 간격')).toHaveText('읽을 수 없는 값 (wide)');
	await expect(page.locator('[data-spec-weight="--font-weight-title"] [data-drawn]')).toHaveText('500 파일을 굵게');
	await expect(spec(page, PAPER)).not.toContainText('#953427');
	// 단 수를 바꿔도 ‘두 단’ 템플릿의 단은 둘이다.
	const pair = await page.context().newPage();
	await pair.goto(hub.url + '/themes/specimen/capture?theme=' + PAPER);
	await pair.evaluate(async () => { await window.__deck.seek(1); await window.__deck.ready(); });
	const columns = pair.locator('.ph-stage:not([inert]) .columns');
	expect((await columns.evaluate((el) => getComputedStyle(el).gridTemplateColumns)).split(' ')).toHaveLength(2);
	await pair.close();

	// 다른 테마로 옮기면 앞 테마의 값이 남지 않고, 읽지 못한 뒤에는 다시 불러올 수 있다.
	await page.route(/\/themes\/night-field\/theme-[^/]+\.css$/, (route) => route.fulfill({ status: 503, body: '' }), { times: 1 });
	await page.getByRole('combobox', { name: '테마 선택' }).selectOption(NIGHT);
	const failure = page.getByRole('alert').filter({ hasText: '테마의 값을 불러오지 못했습니다.' });
	await expect(failure).toBeVisible({ timeout: WAIT });
	await expect(page.locator('[data-spec]')).toHaveCount(0);
	await failure.getByRole('button').click();
	await expect(layout(page, '단 수')).toHaveText('8단', { timeout: WAIT });
	await expect(failure).toHaveCount(0);
});

test('계산식과 화면 비율에 따른 값은 그 캔버스의 무대와 같고, 글자 크기로 쓸 수 없는 값은 px로 바꾸지 않는다', async ({ page, library }) => {
	test.setTimeout(150_000);
	const file = join(library.repo.root, 'themes', PAPER, 'theme.css');
	const rule = `.ph-theme[data-theme="${PAPER}"]`;
	await writeFile(file, await readFile(file, 'utf8') + `
${rule} {
	--font-weight-title: calc(600 + 100); --font-size-3xl: auto; --font-size-xl: 41px; --leading-title-content: calc(1 + 0.25);
	--layout-margin-top: 84px; --layout-title-top: calc(40px + 4px); --color-accent: #345678;
}
@media (min-aspect-ratio: 17/10) { ${rule} { --font-size-xl: 45px; --color-accent: #ff0000; } }`);
	const hub = await library.start();
	const theater = await page.context().newPage();
	const drawn = (selector: string, property: string) => theater.locator('.ph-stage:not([inert]) .ph-theme ' + selector).first()
		.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);
	// 허브 창의 비율(1440×900은 16:10, 1800×900은 2:1)이 아니라 고른 견본의 비율을 따른다.
	await page.setViewportSize({ width: 1800, height: 900 });
	await page.goto(hub.url + '/themes?view=detail&spec=1&theme=' + PAPER);
	const picked = page.locator('[data-spec-weight="--font-weight-title"] td');
	await expect(picked).toHaveText(['700', '700 파일', '–'], { timeout: WAIT });
	await expect(size(page, '--font-size-3xl', 0)).toHaveText('읽을 수 없는 값 (auto)');
	for (const [height, title, accent] of [[720, '45px', '#ff0000'], [800, '41px', '#345678']] as const) {
		if (height === 800) await page.goto(hub.url + '/themes?view=detail&spec=1&height=800&theme=' + PAPER);
		await expect(size(page, '--font-size-xl', 0)).toHaveText(title, { timeout: WAIT });
		await expect(color(page, '--color-accent')).toHaveText(accent);
		await theater.setViewportSize({ width: 1280, height });
		await theater.goto(hub.url + '/themes/specimen/capture?theme=' + PAPER + '&height=' + height);
		await theater.evaluate(async () => { await window.__deck.seek(1); await window.__deck.ready(); });
		expect([await drawn('h2', 'font-size'), await drawn('h2', 'font-weight')]).toEqual([title, '700']);
		const lines = Number.parseFloat(await drawn('h2', 'line-height'));
		await expect(size(page, '--font-size-xl', 1)).toHaveText(`1.25 (${Number(lines.toFixed(1))}px)`);
	}
	// 값을 읽던 문서는 남지 않는다.
	await expect(page.locator('iframe')).toHaveCount(0);

	// 나란히 볼 때 위 여백과 제목 위치를 따로 적고, 비율을 바꾸면 새로 읽는다.
	await page.goto(hub.url + `/themes?view=pair&stop=1&theme=${PAPER}&other=default`);
	const facts = row(page, PAPER).locator('[data-layout-facts]');
	await expect(facts).toContainText(/위 여백\s*84px\s*제목 위치\s*위에서 44px/, { timeout: WAIT });
	await expect(facts.locator('[data-differs="--layout-title-top"]')).toHaveText('위에서 44px');
	await expect(facts.locator('[data-differs="--layout-margin-top"]')).toHaveText('84px');
	await button(page, '상세').click();
	await button(page, '견본').or(button(page, '스펙')).first().waitFor();
	await ratio(page).selectOption('800');
	await button(page, '스펙').click();
	await expect(size(page, '--font-size-xl', 0)).toHaveText('41px', { timeout: WAIT });
	await theater.close();
});

test('글꼴을 따르는 길이는 적은 식 그대로 보이고, 계산식으로 적은 글꼴 파일의 굵기는 수로 읽으며, 없는 글꼴 주소를 부르지 않는다', async ({ page, library }) => {
	test.setTimeout(150_000);
	const file = join(library.repo.root, 'themes', PAPER, 'theme.css');
	const css = await readFile(file, 'utf8');
	await writeFile(file, css.replace('font-weight: 700;', 'font-weight: calc(600 + 100);').replace('font-weight: 500;', 'font-weight: calc(300 + 100) 700;') + `
.ph-theme[data-theme="${PAPER}"] {
	--layout-column-gap: 2cap; --layout-title-gap: calc(10px + 1ic); --layout-margin-bottom: clamp(20px, 3rlh, 90px); --leading-title-content: calc(20px + 1cap);
	width: 40ch;
}`);
	const hub = await library.start();
	const fonts: string[] = [];
	page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/fonts/')) fonts.push(request.url()); });
	await page.goto(hub.url + '/themes?view=detail&spec=1&theme=' + PAPER);
	await expect(layout(page, '단 간격')).toHaveText('2cap', { timeout: WAIT });
	await expect(layout(page, '제목 아래 간격')).toHaveText('calc(10px + 1ic)');
	await expect(layout(page, '아래 여백')).toHaveText('clamp(20px, 3rlh, 90px)');
	await expect(size(page, '--font-size-xl', 1)).toHaveText('calc(20px + 1cap)');
	await expect(page.locator('[data-spec-font="제목"] td').nth(1)).toHaveText('700');
	await expect(page.locator('[data-spec-font="본문"] td').nth(1)).toHaveText('400–700');
	await expect(page.locator('[data-spec-weight="--font-weight-title"] td')).toHaveText(['700', '700 파일', '–']);
	await expect(page.locator('[data-spec-weight="--font-weight-semibold"] td').nth(2)).toHaveText('600 파일');
	await expect(spec(page, PAPER)).not.toContainText(/NaN|undefined/);
	await page.waitForLoadState('networkidle');
	expect(fonts).toEqual([]);

	await writeFile(file, css.replace('font-weight: 700;', 'font-weight: auto;'));
	await expect(page.locator('[data-spec-font="제목"] td').nth(1)).toHaveText('읽을 수 없는 값 (auto)', { timeout: WAIT });
	await expect(page.locator('[data-spec-weight="--font-weight-title"] td').nth(1)).toHaveText('읽을 수 없는 값 (auto)');
	await expect(spec(page, PAPER)).not.toContainText(/NaN|undefined/);
});

test('나란히 볼 때 한 테마의 CSS를 읽지 못하면 그 줄에서 알리고 다시 불러온다', async ({ page }) => {
	await page.route(/\/themes\/night-field\/theme-[^/]+\.css$/, (route) => route.fulfill({ status: 503, body: '' }), { times: 1 });
	await page.goto(`/themes?view=pair&theme=${PAPER}&other=${NIGHT}&stop=1`);
	const failure = row(page, NIGHT).getByRole('alert').filter({ hasText: '테마의 값을 불러오지 못했습니다.' });
	await expect(failure).toBeVisible({ timeout: WAIT });
	await expect(row(page, PAPER).locator('[data-layout-facts]')).toBeVisible();
	await expect(row(page, PAPER).getByRole('alert')).toHaveCount(0);
	await failure.getByRole('button').click();
	await expect(row(page, NIGHT).locator('[data-layout-facts]')).toBeVisible({ timeout: WAIT });
	await expect(failure).toHaveCount(0);
});

test('스펙과 근거 표의 열·행 이름은 셀보다 작지 않고 더 굵다', async ({ page }) => {
	await page.goto('/themes?view=detail&spec=1&theme=' + NIGHT);
	await expect(spec(page, NIGHT)).toBeVisible({ timeout: WAIT });
	const lighter = () => page.locator('table:visible').evaluateAll((tables) => tables.flatMap((table) => {
		const style = (el: Element) => { const { fontSize, fontWeight } = getComputedStyle(el); return [Number.parseFloat(fontSize), Number(fontWeight)]; };
		const cells = [...table.querySelectorAll('td')].map(style);
		const [large, heavy] = [Math.max(...cells.map(([size]) => size)), Math.max(...cells.map(([, weight]) => weight))];
		return [...table.querySelectorAll('th')].filter((th) => style(th)[0] < large || style(th)[1] <= heavy).map((th) => th.textContent);
	}));
	await expect(page.locator('[data-spec] td[data-drawn="thickened"]').first()).toBeVisible();
	expect(await lighter()).toEqual([]);
	await page.goto('/themes?large=1&theme=' + PAPER);
	await page.getByText('이 테마를 만든 근거').click({ timeout: WAIT });
	await expect(page.locator('[data-table] table')).toBeVisible();
	expect(await lighter()).toEqual([]);
});

test('기본 테마만 있는 내용과 작업 공간에서도 견본과 스펙을 오간다', async ({ page, library }) => {
	test.setTimeout(150_000);
	const { root, git } = library.repo;
	const draft = await library.repo.addWorktree('draft', 'draft');
	const css = join(draft, 'themes', NIGHT, 'theme.css');
	await writeFile(css, (await readFile(css, 'utf8')).replace('--layout-columns: 8;', '--layout-columns: 6;'));
	await rename(join(root, 'themes'), join(root, 'unlisted'));
	await git('add', '-A');
	await git('commit', '-qm', '내용 테마 없음');
	const hub = await library.start();
	await page.goto(hub.url + '/themes?view=detail');
	await expect(cards(page)).toHaveCount(LAYOUTS.length, { timeout: WAIT });
	await loaded(page.locator('#layout-0 img'));
	await button(page, '스펙').click();
	await expect(spec(page, 'default')).toBeVisible({ timeout: WAIT });
	await expect(layout(page, '단 수')).toHaveText('12단');
	await expect(language(page)).toHaveCount(0);
	await button(page, '견본').click();
	await expect(cards(page)).toHaveCount(LAYOUTS.length);
	await page.goto(hub.url + '/w/draft/themes?view=detail&theme=' + NIGHT);
	await loaded(page.locator('#layout-0 img'));
	await expect(page.locator('#layout-0 img')).toHaveAttribute('src', /\/w\/draft\/themes\/specimen\/thumbnails\/0\?/);
	await button(page, '스펙').click();
	await expect(layout(page, '단 수')).toHaveText('6단', { timeout: WAIT });
});

test.describe('휴대폰', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('레이아웃 고르기와 큰 견본이 한 화면에 들고, 누르는 곳은 44px 이상이며 옆으로 넘치지 않는다', async ({ page }) => {
		test.setTimeout(120_000);
		const fits = async () => {
			expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
			expect(await page.locator('[data-comparison] :is(button, select):visible').evaluateAll((all) => all.flatMap((el) => {
				const { width, height } = el.getBoundingClientRect();
				return height > 0 && Math.min(width, height) < 44 ? [(el.getAttribute('aria-label') ?? el.textContent?.trim()) + ` ${width}×${height}`] : [];
			}))).toEqual([]);
		};
		await page.goto('/themes?view=detail&theme=' + PAPER);
		await loaded(page.locator('#layout-1 img'));
		await fits();
		await page.locator('#layout-1').tap();
		await readyStage(page, PAPER, 1);
		await expect(stop(page)).toBeInViewport({ ratio: 1 });
		await expect(stage(page)).toBeInViewport({ ratio: 1 });
		await fits();
		await page.locator('#close-stage').tap();
		await button(page, '스펙').tap();
		await expect(spec(page, PAPER)).toBeVisible({ timeout: WAIT });
		await fits();
	});

	test('도구 줄이 세 줄이어도 첫 견본이 첫 화면에 들고, 못 누르는 앞뒤 단추도 한 쌍으로 보인다', async ({ page }) => {
		await page.goto('/themes?theme=' + PAPER);
		const first = row(page, PAPER).locator('[data-slides] img').first();
		await loaded(first);
		await page.evaluate(() => scrollTo(0, 0));
		await expect(first).toBeInViewport({ ratio: 1 });
		// 덱을 바꿀 수 있는 허브에서는 안내 한 줄(약 20px)이 더 선다
		expect((await first.boundingBox())?.y).toBeLessThanOrEqual(455);
		const top = async (name: string) => Math.round((await button(page, name).boundingBox())?.y ?? 0);
		const theme = await page.getByRole('combobox', { name: '테마 선택' }).boundingBox();
		for (const name of ['격자', '나란히', '상세']) expect(await top(name), name).toBe(Math.round(theme?.y ?? 0));
		const edge = (name: string) => button(page, name).evaluate((node) => { const { opacity, borderTopColor } = getComputedStyle(node); return [opacity, borderTopColor]; });
		await expect(button(page, '이전 장면')).toBeDisabled();
		expect(await edge('이전 장면')).toEqual(await edge('다음 장면'));
	});

	test('스펙의 글꼴 이름과 굵기가 낱말 가운데서 끊기지 않는다', async ({ page }) => {
		await page.goto('/themes?view=detail&spec=1&theme=default');
		await expect(spec(page, 'default')).toBeVisible({ timeout: WAIT });
		const broken = await page.locator('[data-spec-font] td').evaluateAll((cells) => cells.flatMap((cell) => {
			const words = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT), split: string[] = [];
			for (let node = words.nextNode(); node; node = words.nextNode()) for (const word of node.textContent?.matchAll(/\S+/g) ?? []) {
				const range = document.createRange();
				range.setStart(node, word.index); range.setEnd(node, word.index + word[0].length);
				if (new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size > 1) split.push(word[0]);
			}
			return split;
		}));
		expect(broken).toEqual([]);
	});

	test('도구 줄의 덱 고르개에서 고른 덱의 이름이 잘리지 않는다', async ({ page, library }) => {
		const hub = await library.start();
		for (const width of [390, 360, 320]) {
			await page.setViewportSize({ width, height: 844 });
			await page.goto(hub.url + '/themes?theme=' + PAPER);
			await expect(deck(page).locator('option')).not.toHaveCount(1, { timeout: WAIT });
			const shown = await deck(page).evaluate((select: HTMLSelectElement) => {
				const { font, paddingLeft, paddingRight } = getComputedStyle(select);
				const pen = document.createElement('canvas').getContext('2d');
				if (!pen) throw new Error('글의 폭을 잴 수 없다');
				pen.font = font;
				const room = select.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight);
				return { room, text: pen.measureText(select.selectedOptions[0].text).width, width: select.offsetWidth, height: select.offsetHeight };
			});
			expect(shown.width, String(width)).toBeGreaterThanOrEqual(44);
			expect(shown.height, String(width)).toBeGreaterThanOrEqual(44);
			expect(shown.room, String(width)).toBeGreaterThanOrEqual(shown.text);
			expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
		}
	});

	test('덱에 쓰는 단추와 크게 보기가 테마 이름 아래에 나란히 놓인다', async ({ page }) => {
		await page.goto('/themes?deck=pages&theme=' + PAPER);
		const line = row(page, PAPER);
		await expect(line.locator('[data-use]')).toBeVisible({ timeout: WAIT });
		const [name, use, expand] = await Promise.all(['[data-choose]', '[data-use]', '[data-expand]'].map((selector) => line.locator(selector).boundingBox()));
		if (!name || !use || !expand) throw new Error('테마 줄의 단추가 보이지 않는다');
		expect(use.y).toBeGreaterThanOrEqual(name.y + name.height);
		expect(expand.y).toBe(use.y);
		expect(use.x).toBe(name.x);
		expect(expand.x - use.x - use.width).toBeLessThan(12);
	});
});

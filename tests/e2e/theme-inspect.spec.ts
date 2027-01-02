/** 크게 본 그림에서 여백과 글꼴을 재는 모드. 값은 그림의 틀 안에서 따로 잰 것, 적용한 뒤의 발표, 내보낸 파일과 대조한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { bake, offline, ready } from '../helpers/baked-deck.ts';
import { tempDir } from '../helpers/build.ts';
import type { ContentRepo } from '../helpers/content-repo.ts';
import { button, test } from '../helpers/library-e2e.ts';
import { PAPER, readyStage, stop, WAIT } from '../helpers/theme-e2e.ts';
import { worktreeChanges, worktreeSnapshot } from '../helpers/worktree.ts';

const RULE = 5;
const TITLE = '한 줄 규칙 256개에 번호가 붙다';
const POINT = '번호 30을 이진수로 쓴';
const query = `/themes?theme=${PAPER}&deck=pages&large=1&stop=${RULE}`;
const inspect = (page: Page) => button(page, '여백·글꼴 검사');
const panel = (page: Page) => page.locator('[data-inspect-panel="ready"]');
const layer = (page: Page) => page.getByRole('button', { name: '그림에서 요소 고르기' });
const element = (page: Page) => page.getByRole('combobox', { name: '검사할 요소' });
const value = (page: Page, id: string) => page.locator(`[data-inspect-value="${id}"] [data-value]`);
const source = (page: Page, id: string) => page.locator(`[data-inspect-value="${id}"] [data-source]`);
const guides = (page: Page) => page.locator('[data-inspect-guide]').evaluateAll((rows) =>
	rows.map((row) => [...row.children].map((cell) => cell.textContent?.trim())));
const layerBottom = (page: Page) => page.locator('.enlarged').evaluate((stage) => stage.getBoundingClientRect().bottom);
const values = (page: Page) => page.locator('[data-inspect-value]').allInnerTexts();

async function choose(page: Page, text: string) {
	const label = await element(page).locator('option', { hasText: text }).innerText();
	await element(page).selectOption({ label });
	await expect(page.locator('[data-inspect-element]')).toBeVisible();
	await expect(element(page).locator('option:checked')).toHaveText(label);
}

/** 덱 전체 글자 설정과 한 요소에만 정한 값이 함께 있는 덱을 커밋한다 */
async function lettered(repo: ContentRepo) {
	const path = join(repo.root, 'decks/pages/deck.json');
	const deck = JSON.parse(await readFile(path, 'utf8'));
	deck.footer = { text: '겨울 강의', date: '12월 31일' };
	deck.type = { scale: 1.25, title: { weight: 600 } };
	const segment = deck.segments.find(({ id }: { id: string }) => id === 'rule-30');
	segment.adjust = [{ at: '/points/1', text: segment.props.points[1], size: 40, weight: 700 }];
	await writeFile(path, JSON.stringify(deck, null, 2) + '\n');
	await repo.git('commit', '--quiet', '-am', 'letters');
}

/** 테마 뿌리의 왼쪽 위에서 잰 논리 px. 줄마다의 상자까지 적어 줄바꿈도 견준다 */
const drawn = (root: Locator) => root.evaluate((theme) => {
	const outer = theme.getBoundingClientRect();
	const scale = outer.width / 1280;
	return [...theme.querySelectorAll('h2, li > span, figcaption')].map((node) => {
		const range = document.createRange();
		range.selectNodeContents(node);
		const css = getComputedStyle(node);
		return {
			text: node.textContent?.trim(), size: css.fontSize, weight: css.fontWeight, leading: css.lineHeight, family: css.fontFamily,
			lines: [...range.getClientRects()].map(({ x, y, width, height }) =>
				[(x - outer.x) / scale, (y - outer.y) / scale, width / scale, height / scale])
		};
	});
});
type Drawn = Awaited<ReturnType<typeof drawn>>;

/** 글자 값과 줄 수는 같고, 줄의 자리는 화면 배율의 반올림만큼만 다르다 */
function expectSame(found: Drawn, wanted: Drawn) {
	const letters = (all: Drawn) => all.map(({ lines, ...rest }) => ({ ...rest, lines: lines.length }));
	expect(letters(found)).toEqual(letters(wanted));
	const [a, b] = [found, wanted].map((all) => all.flatMap(({ lines }) => lines.flat()));
	expect(Math.max(...a.map((at, i) => Math.abs(at - b[i])))).toBeLessThanOrEqual(1);
}

test.use({ viewport: { width: 1440, height: 900 } });

test('확대율이 달라도 같은 값을 재고, 두 기준의 출처를 가르며, 닫으면 보던 테마와 정지 자리가 남고 파일은 그대로다', async ({ page, library }) => {
	test.setTimeout(150_000);
	await lettered(library.repo);
	const before = await worktreeSnapshot(library.repo.root);
	const hub = await library.start();
	const writes: string[] = [];
	page.on('request', (request) => { if (request.method() !== 'GET') writes.push(request.method() + ' ' + request.url()); });
	await page.goto(hub.url + query);
	const root = await readyStage(page, PAPER, RULE);
	const markup = await root.evaluate((node) => node.outerHTML);
	await expect(page.locator('[data-inspect-layer]')).toHaveCount(0);
	await inspect(page).click();
	await expect(page).toHaveURL(/inspect=1/);
	await expect(panel(page)).toBeVisible({ timeout: WAIT });
	await expect(panel(page)).toContainText('덱에 이 테마를 적용한 결과에서 잰 값입니다.');
	expect(await guides(page)).toEqual(expect.arrayContaining([
		['위 여백', '56px', '같음'], ['오른쪽 여백', '62px', '64px'], ['왼쪽 여백', '64px', '같음'], ['단 간격', '16px', '같음'], ['2단의 폭', '568px, 568px', '–']
	]));

	// 기준선은 그 줄에 높이 없는 상자를 세워 따로 잰다.
	const line = await root.locator('h2').evaluate((heading) => {
		const probe = document.createElement('span');
		probe.style.display = 'inline-block';
		heading.prepend(probe);
		const outer = heading.closest('.ph-theme')?.getBoundingClientRect() ?? new DOMRect();
		const at = (probe.getBoundingClientRect().bottom - outer.y) / (outer.width / 1280);
		probe.remove();
		return at;
	});
	const baseline = Number.parseFloat(await page.locator('[data-inspect-guide="baseline"] td').first().innerText());
	expect(Math.abs(baseline - line)).toBeLessThanOrEqual(1);
	expect(Number(await page.locator('[data-guide="baseline"]').getAttribute('y1'))).toBeCloseTo(baseline, 0);

	// 그림에서 제목을 누른다. 값은 덱 전체 글자 설정까지 둔 것이다.
	const area = await layer(page).boundingBox();
	if (!area) throw new Error('검사 층이 없다');
	await page.mouse.click(area.x + area.width * 0.1, area.y + area.height * 0.11);
	await expect(element(page).locator('option:checked')).toContainText(TITLE);
	await expect(value(page, 'size')).toHaveText('45px');
	await expect(source(page, 'size')).toHaveText('덱 전체 글자 · --font-size-xl');
	await expect(value(page, 'weight')).toHaveText('600');
	await expect(source(page, 'weight')).toHaveText('덱 전체 글자 · --font-weight-title');
	await expect(source(page, 'leading')).toHaveText('테마 · --leading-title-content');
	await expect(source(page, 'tracking')).toHaveText('테마 · --tracking-title-content');
	await expect(source(page, 'width')).toHaveText('출처 알 수 없음');
	await expect(value(page, 'families')).toHaveText('heading (테마에 포함), sans-serif');
	await expect(page.locator('[data-inspect-value="families"]')).toContainText('글꼴 후보');
	await expect(page.locator('[data-inspect-value="families"]')).toContainText('실제로 그린 글꼴은 확인할 수 없습니다');
	const wide = { guides: await guides(page), values: await values(page) };

	// 좁은 창은 그림을 다른 비율로 줄여 그린다. 새로 열어도 주소에서 검사 모드로 돌아온다.
	const widthOf = async () => (await layer(page).boundingBox())?.width ?? 0;
	const first = await widthOf();
	await page.setViewportSize({ width: 640, height: 900 });
	await page.reload();
	await readyStage(page, PAPER, RULE);
	await expect(panel(page)).toBeVisible({ timeout: WAIT });
	await choose(page, TITLE);
	expect(Math.abs(await widthOf() - first)).toBeGreaterThan(50);
	expect({ guides: await guides(page), values: await values(page) }).toEqual(wide);

	// 테마 자체로 바꾸면 덱 전체 글자 설정이 빠지고, 고른 요소는 그대로다.
	await button(page, '테마 자체').click();
	await expect(page).toHaveURL(/basis=theme/);
	await expect(value(page, 'size')).toHaveText('36px', { timeout: WAIT });
	await expect(source(page, 'size')).toHaveText('테마 · --font-size-xl');
	await expect(value(page, 'weight')).toHaveText('700');
	await expect(element(page).locator('option:checked')).toContainText(TITLE);
	await expect(panel(page)).toContainText('덱 전체 글자 설정은 뺐고, 요소에 따로 정한 값은 남아 있습니다');
	for (const basis of ['테마 자체', '내 덱에 적용한 결과']) {
		await button(page, basis).click();
		await readyStage(page, PAPER, RULE);
		await expect(panel(page)).toBeVisible({ timeout: WAIT });
		await choose(page, POINT);
		await expect(value(page, 'size')).toHaveText('40px');
		for (const id of ['size', 'weight']) await expect(source(page, id)).toHaveText('요소에 따로 정한 값');
	}

	// 무대가 그린 줄의 글자를 누를 때만 쪽 틀이라고 알린다.
	await layer(page).scrollIntoViewIfNeeded();
	const picture = await layer(page).boundingBox();
	if (!picture) throw new Error('그림을 찾지 못했다');
	const theme = await readyStage(page, PAPER, RULE);
	for (const name of ['number', 'footer', 'source']) {
		const place = await theme.locator('.ph-page-' + name).evaluate(line => {
			const range = document.createRange();
			range.selectNodeContents(line);
			const rect = range.getClientRects()[0];
			const stage = line.closest('.ph-stage') ?? line.ownerDocument.querySelector('.ph-stage:not([inert])');
			if (!stage) throw new Error('무대를 찾지 못했다');
			const box = stage.getBoundingClientRect();
			return { x: (rect.left + rect.width / 2 - box.left) / box.width, y: (rect.top + rect.height / 2 - box.top) / box.height };
		});
		await page.mouse.click(picture.x + picture.width * place.x, picture.y + picture.height * place.y);
		await expect(page.locator('[data-inspect-missed="page-frame"]')).toBeVisible();
		await page.mouse.click(picture.x + 4, picture.y + 4);
		await expect(page.locator('[data-inspect-missed="empty"]')).toBeVisible();
	}

	// 재는 동안 바꿔 본 값은 남지 않는다.
	expect(await (await readyStage(page, PAPER, RULE)).evaluate((node) => node.outerHTML)).toBe(markup);
	await inspect(page).click();
	await expect(page.locator('[data-inspect-layer], [data-inspect-panel]')).toHaveCount(0);
	await readyStage(page, PAPER, RULE);
	await inspect(page).click();
	await expect(panel(page)).toBeVisible({ timeout: WAIT });
	await page.locator('#close-stage').click();
	await expect(stop(page)).toHaveValue(String(RULE));
	await expect(page).toHaveURL(new RegExp('theme=' + PAPER));
	expect(writes).toEqual([]);
	expect(worktreeChanges(before, await worktreeSnapshot(library.repo.root))).toEqual([]);
});

test('적용한 결과로 본 글자·줄바꿈·여백은 실제로 적용한 발표와 오프라인 HTML 과 같고, 두 곳에는 검사 표시가 없다', async ({ page, library }) => {
	test.setTimeout(240_000);
	await lettered(library.repo);
	const hub = await library.start();
	await page.goto(hub.url + query + '&inspect=1');
	const shown = await drawn(await readyStage(page, PAPER, RULE));
	expect(shown.find(({ text }) => text === TITLE)).toMatchObject({ size: '45px', weight: '600' });
	expect(shown.find(({ text }) => text?.startsWith(POINT))).toMatchObject({ size: '40px', weight: '700' });

	await page.goto(hub.url + `/themes?theme=${PAPER}&deck=pages&stop=${RULE}`);
	await page.locator(`[data-use="${PAPER}"]`).click();
	const path = join(library.repo.root, 'decks/pages/deck.json');
	await expect.poll(async () => JSON.parse(await readFile(path, 'utf8')).theme, { timeout: WAIT }).toBe(PAPER);

	const root = page.locator('.ph-stage:not([inert]) .ph-theme').filter({ hasText: TITLE });
	const marks = page.locator('[data-inspect-layer], [data-inspect-panel], [data-guide]');
	const seek = async () => {
		await ready(page);
		await page.evaluate((at) => window.__deck.seek(at), RULE);
		await ready(page);
		await expect(root).toBeVisible();
	};
	await page.goto(hub.url + `/decks/pages/capture`);
	await seek();
	expectSame(await drawn(root), shown);
	await page.goto(hub.url + `/decks/pages/present#s=0123456789abcdef0123456789abcdef&at=${RULE}`);
	await expect(root).toBeVisible({ timeout: WAIT });
	await expect.poll(async () => (await drawn(root)).length).toBe(shown.length);
	expectSame(await drawn(root), shown);
	await expect(marks).toHaveCount(0);

	// 굽기는 저장소 안의 폴더를 거절한다.
	const out = await tempDir('ph-theme-inspect-');
	try {
		const exported = await bake(out.dir, 'pages', 'inline', library.repo.root);
		const html = await readFile(new URL(exported.url), 'utf8');
		for (const mark of ['picture-inspect', 'data-inspect', '여백·글꼴 검사']) expect(html.includes(mark), mark).toBe(false);
		const checkOffline = await offline(page, exported);
		await seek();
		expectSame(await drawn(root), shown);
		await expect(marks).toHaveCount(0);
		checkOffline();
	} finally {
		await out.cleanup();
	}
});

test('창 크기를 바꾸면 새로고침하지 않아도 안내선과 고른 요소를 다시 재고, 덱 전체 본문 굵기의 출처와 요청 그림의 기준을 밝힌다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const path = join(library.repo.root, 'decks/pages/deck.json');
	const css = join(library.repo.root, `themes/${PAPER}/theme.css`);
	await writeFile(path, JSON.stringify({ ...JSON.parse(await readFile(path, 'utf8')), type: { body: { weight: 600 } } }, null, 2) + '\n');
	await writeFile(css, await readFile(css, 'utf8')
		+ `\n@media (max-width: 700px) { .ph-theme[data-theme='${PAPER}'] { --font-size-xl: 25px; --layout-margin-left: 96px; } }\n`);
	await library.repo.git('commit', '--quiet', '-am', 'narrow');
	const hub = await library.start();
	await page.goto(hub.url + query + '&inspect=1');
	await expect(panel(page)).toBeVisible({ timeout: WAIT });
	const margin = page.locator('[data-inspect-guide="left"] td').first();
	await choose(page, POINT);
	await expect(value(page, 'weight')).toHaveText('600');
	await expect(source(page, 'weight')).toHaveText('덱 전체 글자');
	// 컴포넌트의 규칙이 덱의 굵기를 물려받게 적었어도 정한 곳은 덱이다. 수를 직접 적었을 때만 컴포넌트다.
	const root = await readyStage(page, PAPER, RULE);
	const written = (rule: string) => root.evaluate((theme, text) => {
		const sheet = theme.ownerDocument.querySelector<HTMLLinkElement>('link[data-scene-style]')?.sheet;
		if (!sheet) throw new Error('컴포넌트의 스타일이 없다');
		if (sheet.cssRules[0]?.cssText.includes('--written')) sheet.deleteRule(0);
		sheet.insertRule(`.ph-theme li { --written: 1; ${text} }`, 0);
		// 규칙을 바꿔 시작한 전환은 끝낸다. 멎은 화면을 잰다
		theme.getBoundingClientRect();
		for (const motion of theme.getAnimations({ subtree: true })) if (motion instanceof CSSTransition) motion.finish();
	}, rule);
	const expectWeight = async (rule: string, weight: string, from: string) => {
		await written(rule);
		await choose(page, TITLE);
		await choose(page, POINT);
		await expect.soft(value(page, 'weight'), rule).toHaveText(weight);
		await expect.soft(source(page, 'weight'), rule).toHaveText(from);
	};
	for (const [rule, weight, from] of [
		['font-weight: inherit', '600', '덱 전체 글자'], ['font-weight: unset', '600', '덱 전체 글자'], ['transition: all 1s', '600', '덱 전체 글자'],
		['ul:has(&) { transition: all 1s }', '600', '덱 전체 글자'], ['ul:has(&) { font-weight: 800 } font-weight: inherit', '800', '컴포넌트에서 정한 값'],
		['font-weight: bolder', '900', '덱 전체 글자 값에 따라 달라짐'], ['font-weight: 300', '300', '컴포넌트에서 정한 값'],
		['font-weight: var(--font-weight-body)', '600', '덱 전체 글자 · --font-weight-body'],
		// 재는 동안 조상에 없던 속성이 생기면 켜지는 규칙이다. 화면에는 걸리지 않으므로 출처도 아니다
		['ul[style] & { font-weight: 300 } font-weight: inherit', '600', '덱 전체 글자'],
		...[':is(ul, div):has(&), & { transition: all 1s 1s }', ':is(ul, div):has(&), & { transition: all 1s 1s !important }',
			'@layer slow { :is(ul, div):has(&), & { transition: all 1s 1s !important } }'].flatMap((slow) => [
			[slow + '; font-weight: bolder', '900', '덱 전체 글자 값에 따라 달라짐'], [slow + '; font-weight: inherit', '600', '덱 전체 글자'],
			[slow + '; font-weight: var(--font-weight-body)', '600', '덱 전체 글자 · --font-weight-body'], [slow + '; font-weight: 300', '300', '컴포넌트에서 정한 값']
		])
	]) await expectWeight(rule, weight, from);
	// 요소의 style 에 적은 전환은 어느 규칙보다 앞선다. 재고 나면 적힌 글이 그대로다.
	const slow = 'transition: all 1s 1s !important';
	const list = root.locator('ul');
	await list.evaluate((node, text) => node.setAttribute('style', text), slow);
	await expectWeight('font-weight: bolder', '900', '덱 전체 글자 값에 따라 달라짐');
	await expectWeight('font-weight: inherit', '600', '덱 전체 글자');
	await expectWeight(`ul[style="${slow}"] & { font-weight: 300 }`, '300', '컴포넌트에서 정한 값');
	await expect(list).toHaveAttribute('style', slow);
	// 바꿔 보면서 시작된 전환을 남기지 않는다
	expect(await root.evaluate((theme) => theme.getAnimations({ subtree: true }).filter((motion) => motion instanceof CSSTransition).length)).toBe(0);
	await list.evaluate((node) => node.removeAttribute('style'));
	// 물음을 받기 직전에 장면이 시작한 전환은 그대로 돈다
	expect(await root.locator('figcaption').evaluate((node, at) => {
		node.setAttribute('style', 'opacity: 1; transition: opacity 60s');
		node.getBoundingClientRect();
		node.style.opacity = '0.6';
		const [motion] = node.getAnimations();
		const data = { type: 'picture-inspect', serial: 1, stop: at, w: 1280, h: 720, pick: { at: 1 } };
		dispatchEvent(new MessageEvent('message', { origin: location.origin, source: window.parent, data }));
		const state = motion?.playState;
		node.removeAttribute('style');
		return state;
	}, RULE)).toBe('running');
	await written('');
	await choose(page, TITLE);
	await expect(value(page, 'size')).toHaveText('36px');
	await expect(margin).toHaveText('64px');
	await page.setViewportSize({ width: 640, height: 900 });
	await expect(value(page, 'size')).toHaveText('25px');
	await expect(margin).toHaveText('96px');
	await expect(element(page).locator('option:checked')).toContainText(TITLE);
	await expect(page.locator('[data-guide="left"]')).toHaveAttribute('x1', '96');
	await page.setViewportSize({ width: 1440, height: 900 });
	await expect(value(page, 'size')).toHaveText('36px');
	await expect(margin).toHaveText('64px');

	// 요청의 그림은 어느 기준에서 열어도 하나다. 보던 그림과 다르면 알린다.
	const note = page.locator('[data-request-picture] [data-without-type]');
	await page.keyboard.press('r');
	await expect(note).toHaveText('요청의 그림에는 덱 전체 글자 설정을 반영하지 않습니다.');
	await page.keyboard.press('Escape');
	await expect(page.locator('[data-request-picture]')).toHaveCount(0);
	await button(page, '테마 자체').click();
	await expect(panel(page)).toBeVisible({ timeout: WAIT });
	await page.keyboard.press('r');
	await expect(page.locator('[data-request-picture] [data-stage="ready"]')).toBeVisible({ timeout: WAIT });
	await expect(note).toHaveCount(0);
});

test('여백은 상자가 아니라 글이 시작하는 자리까지 재고, 화면 밖으로 밀려난 카드는 고르개와 여백에 넣지 않는다', async ({ page }) => {
	const heading = '생명 게임의 규칙은 두 줄이다';
	await page.goto(`/themes?theme=${PAPER}&deck=pages&large=1&stop=2&inspect=1`);
	const root = await readyStage(page, PAPER, 2);
	await expect(panel(page)).toBeVisible({ timeout: WAIT });
	const edges = await root.evaluate((theme) => {
		const outer = theme.getBoundingClientRect();
		const at = (node: Element | null) => {
			if (!node) throw new Error('잴 요소가 없다');
			const range = document.createRange();
			range.selectNodeContents(node);
			return (range.getBoundingClientRect().x - outer.x) / (outer.width / 1280);
		};
		return { text: at(theme.querySelector('h2')), video: at(theme.querySelector('video')?.parentElement ?? null) };
	});
	expect(edges.text).toBeCloseTo(64, 0);
	expect(edges.video).toBeGreaterThan(1280);
	const rows = Object.fromEntries((await guides(page)).map(([name, ...rest]) => [name, rest]));
	expect(rows['왼쪽 여백']).toEqual(['64px', '같음']);
	expect(rows['위 여백']).toEqual(['56px', '같음']);
	const names = await element(page).locator('option').allInnerTexts();
	expect(names.filter((name) => /^(?:영상|설명 글)/.test(name))).toEqual([]);
	await choose(page, heading);
	await expect(value(page, 'size')).toHaveText('36px');
});

test('휴대폰에서도 단추와 고르개를 손가락으로 누르고, 견본에는 덱 기준 전환이 없다', async ({ browser, baseURL }) => {
	test.setTimeout(90_000);
	const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	try {
		const page = await context.newPage();
		await page.goto(`/themes?theme=${PAPER}&large=1&stop=1`);
		await readyStage(page, PAPER, 1);
		await expect(button(page, '테마 자체')).toHaveCount(0);
		await inspect(page).tap();
		await expect(panel(page)).toContainText('견본에서 잰 값입니다.', { timeout: WAIT });
		await choose(page, '삼각수를 세는');
		await expect(value(page, 'size')).toHaveText('36px');
		for (const target of [inspect(page), element(page)]) expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

		// 표까지 내려가 그림이 화면 밖으로 나가도 다른 요소를 골라 잰다.
		const first = await page.locator('[data-inspect-element]').getAttribute('data-inspect-element');
		await element(page).evaluate((select) => scrollBy(0, select.getBoundingClientRect().top - 80));
		await expect.poll(() => layerBottom(page)).toBeLessThan(0);
		// 화면 밖의 무대를 떼는 관찰이 돌 시간을 준다
		await page.waitForTimeout(500);
		await element(page).selectOption({ index: 2 });
		await expect(page.locator('[data-inspect-element]')).not.toHaveAttribute('data-inspect-element', first ?? '');
		await expect(value(page, 'size')).not.toHaveText('36px');
	} finally {
		await context.close();
	}
});

/** 모든 덱의 슬라이드를 모은 화면에서 찾고, 크게 보고, 골라서 넣고 지우고 새 덱을 만든다. 편집기에서 만든 슬라이드를 넣는 것도 본다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import type { DeckJson, SegmentJson } from '../../src/slices/deck-editing/index.ts';
import { axe, hydrated, hydratedNarrow } from '../helpers/hub-screen.ts';
import { clipboard, tabTo } from '../helpers/library-e2e.ts';
import { article, book, button, first, format, heading, open, order, outline, second, test, type Site } from './editor-list-fixture.ts';

/** 첫 세대를 짓고 그림을 그리는 동안 기다린다 */
const WAIT = { timeout: 45_000 };
/** 저장 하나는 후보를 지어 장면을 그려 본 뒤에 끝난다 */
const SAVED = { timeout: 90_000 };
const PAGES = '세포 자동자를 알린 세 편의 글';
const DEMO = '작은 규칙이 만드는 무늬';

test.use({ viewport: { width: 1440, height: 900 } });

const tiles = (page: Page | Locator) => page.locator('[data-slide]');
const tile = (page: Page, key: string) => page.locator(`[data-slide="${key}"]`);
const search = (page: Page) => page.getByRole('searchbox', { name: '슬라이드 검색' });
const viewer = (page: Page) => page.locator('[data-slide-viewer]');
const bar = (page: Page) => page.getByRole('region', { name: '고른 슬라이드' });
const told = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });

/** 화면에 놓인 칸을 차례대로 읽는다 */
const keys = (page: Page) => tiles(page).evaluateAll((all) => all.map((one) => one.getAttribute('data-slide')));

/** 칸 위에 마우스를 올려야 보이는 고르기 단추를 누른다 */
async function pick(page: Page, key: string, modifiers: 'Shift'[] = []) {
	await tile(page, key).hover();
	await tile(page, key).locator('[data-slide-pick]').click({ modifiers });
}

/** 화면에 놓인 칸의 높이(반올림한 px)를 겹치지 않게 모은다 */
const heights = (page: Page) => tiles(page).evaluateAll((all) => [...new Set(all.map((one) => Math.round(one.getBoundingClientRect().height)))]);

const fileOf = (site: Site, id: string) => readFile(join(site.root, 'decks', id, 'deck.json'), 'utf8');
const deckOf = async (site: Site, id: string): Promise<DeckJson> => JSON.parse(await fileOf(site, id));
/** 슬라이드에서 그 덱에 놓인 자리만 가리키는 값을 뺀 내용 */
const bodyOf = (segment: SegmentJson): SegmentJson => ({ ...segment, id: '', part: undefined, takes: undefined });

test('덱 줄의 첫 그림은 화면 노출 알림이 없어도 받고 먼 칸은 기다린다', async ({ page }) => {
	await page.addInitScript(() => {
		const observe = IntersectionObserver.prototype.observe;
		IntersectionObserver.prototype.observe = function (target) {
			if (!target.matches('[data-slide-row] [data-picture]')) observe.call(this, target);
		};
	});
	await page.goto('/slides');
	const deck = page.getByRole('region', { name: PAGES });
	await expect(tiles(deck).first().locator('[data-picture] img')).toBeVisible(WAIT);
	await expect(tiles(deck).last().locator('[data-picture]')).toHaveAttribute('data-picture', 'waiting');
});

test('덱 줄 아래 손잡이를 끌고 트랙을 누르거나 키보드로 옮기면 보이는 장과 위치가 일치한다', async ({ page }) => {
	await page.goto('/slides');
	await hydrated(page);
	const deck = page.getByRole('region', { name: PAGES });
	const rail = deck.getByRole('slider', { name: /슬라이드 가로 이동/ });
	await expect(rail).toHaveValue('0', WAIT);
	await expect(page.getByRole('region', { name: DEMO }).getByRole('slider')).toHaveCount(0);
	const box = await rail.boundingBox();
	if (!box) throw new Error('덱 줄의 스크롤바가 보이지 않습니다.');
	const y = box.y + box.height / 2;
	await page.mouse.move(box.x + 14, y);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width - 2, y, { steps: 12 });
	await page.mouse.up();
	await expect(tiles(deck).last()).toBeInViewport({ ratio: 0.99 });
	await expect(rail).toHaveAttribute('aria-valuetext', /~9번$/);
	await page.mouse.click(box.x + 4, y);
	await expect(tiles(deck).first()).toBeInViewport({ ratio: 0.99 });
	await rail.press('ArrowRight');
	await expect(rail).toHaveValue('1');
	await expect(tiles(deck).first()).not.toBeInViewport();
	await expect(viewer(page)).toHaveCount(0);
});

test('덱 줄에서 가로로 끝까지 훑고, 모두 보기와 크게 보기를 닫아도 보던 장에 남는다', async ({ page }) => {
	await page.goto('/slides');
	await hydrated(page);
	const deck = page.getByRole('region', { name: PAGES });
	const row = deck.getByRole('list');
	const first = tiles(deck).first().locator('[data-slide-open]');
	const last = tiles(deck).last().locator('[data-slide-open]');
	await expect(first).toBeVisible(WAIT);
	// 가로로 넘긴 뒤에야 받기 시작하면 빠르게 훑는 동안 빈칸만 보인다.
	const next = tiles(deck).nth(5).locator('[data-picture]');
	await expect(next).not.toBeInViewport();
	await expect(next).toHaveAttribute('data-picture', 'drawn', WAIT);
	await row.hover();
	const y = await page.evaluate(() => scrollY);
	await page.mouse.wheel(2400, 0);
	await expect(last).toBeInViewport({ ratio: 0.99 });
	expect(await page.evaluate(() => scrollY)).toBe(y);
	await expect(button(deck, '다음 슬라이드')).toBeDisabled();
	await expect(deck.getByRole('slider')).toHaveAttribute('aria-valuetext', /~9번$/);
	await button(deck, `「${PAGES}」 모두 보기`).click();
	await button(page, '전체 슬라이드로 돌아가기').click();
	await expect(last).toBeInViewport({ ratio: 0.99 });
	await last.click();
	await expect(viewer(page).getByRole('status')).toHaveText('9 / 9');
	await page.keyboard.press('Escape');
	await expect(last).toBeFocused();
	await page.keyboard.press('Home');
	await expect(first).toBeFocused();
	await expect(first).toBeInViewport({ ratio: 0.99 });
	await page.keyboard.press('ArrowRight');
	await expect(tiles(deck).nth(1).locator('[data-slide-open]')).toBeFocused();
	await button(deck, '다음 슬라이드').click();
	await expect(last).toBeInViewport({ ratio: 0.99 });
	await button(deck, '이전 슬라이드').click();
	await expect(first).toBeInViewport({ ratio: 0.99 });
});

test('덱마다 한 줄로 놓고, 찾거나 덱 하나를 골라도 칸의 높이가 모두 같다', async ({ page }) => {
	await page.goto('/slides');
	await expect(page.locator('[data-slide-count]')).toHaveText('13장', WAIT);
	const pages = page.getByRole('region', { name: PAGES });
	const demo = page.getByRole('region', { name: DEMO });
	await expect(tiles(demo)).toHaveCount(4);
	// 한 줄에 다 놓지 못한 덱에만 「모두 보기」가 있다
	await expect(tiles(pages)).toHaveCount(9);
	await expect(tiles(pages).last()).not.toBeInViewport();
	await expect(demo.getByRole('button', { name: /모두 보기$/ })).toHaveCount(0);
	expect(await heights(page)).toHaveLength(1);

	await button(pages, `「${PAGES}」 모두 보기`).click();
	await expect(page).toHaveURL((url) => url.searchParams.get('from') === 'pages');
	await expect(page.getByRole('combobox', { name: '덱' })).toHaveValue('pages');
	expect(await keys(page)).toEqual(['cover', 'part', 'life', 'rule-30', 'count', 'rule-90', 'density', 'rule-110', 'closing'].map((id) => 'pages/' + id));
	await page.getByRole('combobox', { name: '차례' }).selectOption({ label: '제목순' });
	await expect.poll(() => keys(page)).not.toEqual(expect.arrayContaining(['demo/local-rule']));
	expect((await keys(page))[0]).not.toBe('pages/cover');
	await page.getByRole('combobox', { name: '덱' }).selectOption('');
	await page.getByRole('combobox', { name: '차례' }).selectOption('recent');

	// 제목에서만 맞은 것과 노트에서 맞은 것이 섞여도 줄 수가 같다
	await search(page).fill('규칙');
	await expect(page.locator('[data-slide] mark').first()).toHaveText('규칙');
	const matched = await tiles(page).count();
	expect(matched).toBeGreaterThan(4);
	await expect(page.locator('[data-slide-count]')).toHaveText(`${matched}장`);
	expect(await heights(page)).toHaveLength(1);
	await expect(tile(page, 'pages/rule-110')).toContainText(`8번 · ${PAGES}`);

	// 찾는 말은 주소에 남아 다시 읽어도 같다
	const before = await keys(page);
	await page.reload();
	await expect(search(page)).toHaveValue('규칙');
	await expect.poll(() => keys(page), WAIT).toEqual(before);
	await search(page).fill('없는 말 하나');
	await expect(page.getByText('검색에 맞는 슬라이드가 없습니다.')).toBeVisible();
});

test('크게 보고 방향키로 넘기며, 닫으면 보던 칸으로 돌아온다', async ({ page }) => {
	await page.goto('/slides?from=pages');
	await hydrated(page);
	// 덱 하나를 볼 때는 칸마다 덱 이름을 되풀이하지 않는다
	await expect(tile(page, 'pages/life')).not.toContainText(PAGES);
	await tile(page, 'pages/cover').locator('[data-slide-open]').press('Enter');
	await expect(viewer(page).getByRole('heading', { level: 2 })).toHaveText(PAGES);
	await expect(viewer(page).getByRole('status')).toHaveText('1 / 9');
	await page.keyboard.press('ArrowLeft');
	await expect(viewer(page).getByRole('status')).toHaveText('1 / 9');
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowRight');
	await expect(viewer(page).getByRole('status')).toHaveText('3 / 9');
	await expect(viewer(page).locator('[data-picture="drawn"]')).toBeVisible(WAIT);
	await expect(viewer(page).getByRole('link', { name: `${PAGES} · 3번` })).toHaveAttribute('href', '/decks/pages/edit?segment=life&beat=0');
	await expect(viewer(page).getByRole('heading', { name: '노트' })).toBeVisible();
	// 저장할 수 없는 허브에서는 덱을 바꾸는 단추가 없다
	await expect(button(viewer(page), '덱에 넣기')).toHaveCount(0);
	await expect(button(viewer(page), '삭제')).toHaveCount(0);
	expect((await axe(page)).filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
	await page.keyboard.press('Escape');
	await expect(viewer(page)).toHaveCount(0);
	await expect(tile(page, 'pages/life').locator('[data-slide-open]')).toBeFocused();
});

test('고른 차례가 번호로 보이고 Shift 로 이어 고르며, 에이전트용 주소를 그 차례로 복사한다', async ({ page }) => {
	const copies = await clipboard(page);
	await page.goto('/slides?from=pages');
	await hydrated(page);
	await pick(page, 'pages/life');
	await pick(page, 'pages/cover');
	await expect(tile(page, 'pages/life').locator('[data-slide-pick]')).toHaveText('1');
	await expect(tile(page, 'pages/cover').locator('[data-slide-pick]')).toHaveText('2');
	await pick(page, 'pages/count', ['Shift']);
	await expect(bar(page).getByRole('status')).toHaveText('5장 고름');
	await expect(tile(page, 'pages/part').locator('[data-slide-pick]')).toHaveText('3');
	// 저장할 수 없는 허브에서는 주소만 복사한다
	for (const name of ['새 덱 만들기', '덱에 넣기', '삭제']) await expect(button(bar(page), name)).toHaveCount(0);
	await button(bar(page), '에이전트용 주소 복사').click();
	await expect.poll(() => copies.length).toBe(1);
	expect(copies[0].split('\n').filter((line) => line.startsWith('- ')).map((line) => /id (\S+)$/.exec(line)?.[1])).toEqual(['life', 'cover', 'part', 'rule-30', 'count']);
	await button(bar(page), '모두 해제').click();
	await expect(bar(page)).toHaveCount(0);
});

test.describe('손가락 화면', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
	for (const width of [390, 768]) {
		test(`${width}px 덱 줄을 손가락으로 밀면 이웃 슬라이드가 보이고 크게 보기는 열리지 않는다`, async ({ page }) => {
			await page.setViewportSize({ width, height: 844 });
			await page.goto('/slides');
			await expect(page.locator('[data-slide-count]')).toHaveText('13장', WAIT);
			const row = page.getByRole('region', { name: PAGES }).getByRole('list');
			const rail = page.getByRole('region', { name: PAGES }).getByRole('slider');
			await expect(rail).toBeVisible();
			await row.scrollIntoViewIfNeeded();
			const box = await row.boundingBox();
			if (!box) throw new Error('덱 줄이 보이지 않는다');
			const client = await page.context().newCDPSession(page);
			const y = box.y + box.height / 2;
			const x = box.x + box.width * 0.85;
			await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
			for (let i = 1; i <= 8; i++) {
				await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - box.width * i / 12, y }] });
			}
			await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await expect.poll(() => row.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
			await expect(viewer(page)).toHaveCount(0);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
		});
	}

	test('폭을 넘지 않고, 크게 보기에서 고르기 시작한다', async ({ page }) => {
		await page.goto('/slides');
		await hydratedNarrow(page);
		await expect(tiles(page).first()).toBeVisible(WAIT);
		const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(await sideways()).toBeLessThanOrEqual(0);
		expect(await heights(page)).toHaveLength(1);
		// 손가락으로는 칸을 누르면 크게 보이므로, 고르기 전에는 고르는 단추를 감춘다
		await expect(page.locator('[data-slide-pick]').first()).toBeHidden();
		await tiles(page).first().locator('[data-slide-open]').tap();
		await expect(viewer(page)).toBeVisible();
		expect(await viewer(page).evaluate((box) => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(0);
		// 고르면 창이 닫혀 다음 슬라이드를 바로 고를 수 있다
		await button(viewer(page), '여러 장 고르기').tap();
		await expect(viewer(page)).toBeHidden();
		await expect(bar(page).getByRole('status')).toHaveText('1장 고름');
		await page.locator('[data-slide-pick]').nth(1).tap();
		await expect(bar(page).getByRole('status')).toHaveText('2장 고름');
		const low = await bar(page).locator('button').evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 44).length);
		expect(low).toBe(0);
		expect(await sideways()).toBeLessThanOrEqual(0);
	});
});

test.describe('덱을 바꾸는 일', () => {
	test.setTimeout(300_000);
	/** 책의 첫 슬라이드와 내용이 같은 슬라이드가 있고, 쓰지 않는 버전도 하나 있는 덱 */
	const twin: DeckJson = { ...book, id: 'twin', title: '같은 글', segments: [
		{ ...first, id: 'copied' },
		{ ...second, id: 'kept', props: { title: '버전이 있는 글' }, takes: [
			{ id: 'now', name: '지금', made: '2026-12-01', use: true },
			{ id: 'old', name: '앞의 것', made: '2026-12-01', scene: 'title', sceneVersion: 1, seed: 5, props: { title: '앞의 글' }, beats: [] }
		] },
		{ ...first, id: 'rest', props: { title: '남는 글' } }
	] };
	/** 「책」과 구간 id가 같고 내용은 다른 덱 */
	const other: DeckJson = { ...article, id: 'other', title: '다른 책', segments: [{ ...first, id: 'a', props: { title: '다른 책의 글' } }] };
	test.use({ more: { decks: [twin, other] } });

	/** 화면을 열고 저장할 수 있는지 알 때까지 기다린다 */
	async function start(page: Page, site: Site, path = '/slides') {
		await page.goto(site.url + path);
		await expect(tiles(page).first()).toBeVisible(WAIT);
		await hydrated(page);
	}

	test('고른 차례대로 있는 덱의 고른 자리에 한 번에 넣고, 알림에서 되돌린다', async ({ page, site }) => {
		const before = await fileOf(site, 'article');
		const puts: string[] = [];
		page.on('request', (request) => { if (request.method() !== 'GET') puts.push(new URL(request.url()).pathname); });
		await start(page, site, '/slides?from=outline');
		await pick(page, 'outline/r');
		await pick(page, 'outline/p');
		const opener = button(bar(page), '덱에 넣기');
		await tabTo(page, opener);
		await page.keyboard.press('Enter');
		const dialog = page.getByRole('dialog', { name: '슬라이드 2장을 덱에 넣기' });
		await expect(button(dialog, '넣기')).toBeDisabled();
		expect((await axe(page)).filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(opener).toBeFocused();

		await opener.click();
		await dialog.getByRole('searchbox', { name: '덱 검색' }).fill('글');
		await dialog.getByRole('radio', { name: /^글 / }).check();
		await dialog.getByRole('combobox', { name: '넣을 위치' }).click();
		await page.getByRole('option', { name: '맨 앞' }).click();
		await button(dialog, '넣기').click();
		await expect(told(page, '슬라이드 2장을 「글」 덱에 넣었습니다.')).toBeVisible(SAVED);
		await expect(bar(page)).toHaveCount(0);
		expect(puts).toEqual(['/api/decks/article']);
		const after = await deckOf(site, 'article');
		expect(after.segments.map(bodyOf)).toEqual([outline.segments[2], outline.segments[0], article.segments[0]].map(bodyOf));

		await button(told(page, '덱에 넣었습니다.'), '되돌리기').click();
		await expect(told(page, '되돌렸습니다.')).toBeVisible(SAVED);
		expect(await fileOf(site, 'article')).toBe(before);
	});

	test('여러 덱에 있는 슬라이드는 범위를 묻고 지우며, 한 번에 되돌린다', async ({ page, site }) => {
		const [bookFile, twinFile] = await Promise.all(['book', 'twin'].map((id) => fileOf(site, id)));
		await start(page, site);
		await expect(tile(page, 'book/a')).toContainText('다른 덱 1곳에도');
		await pick(page, 'book/a');
		await pick(page, 'twin/kept');
		await expect(tile(page, 'twin/kept').locator('[data-slide-open]')).toHaveAttribute('tabindex', '0');
		await button(bar(page), '삭제').click();
		const dialog = page.locator('[data-slide-remove]');
		await expect(dialog.getByRole('heading')).toHaveText('슬라이드 2장 삭제');
		await expect(dialog).toContainText('쓰지 않는 버전 1개도 함께 삭제됩니다.');
		await dialog.getByRole('radio', { name: '같은 것까지 3장' }).click();
		await expect(dialog.getByRole('heading')).toHaveText('슬라이드 3장 삭제');
		await expect(dialog.getByRole('list')).toContainText('1, 2번');
		await button(dialog, '삭제').click();
		// 저장을 기다리지 않고 화면에서 바로 사라진다
		await expect(tile(page, 'book/a')).toHaveCount(0);
		await expect(tile(page, 'twin/copied')).toHaveCount(0);
		// 초점이 있던 두 번째 장을 지워도 남은 한 장에 Tab으로 갈 수 있다.
		await expect(tile(page, 'twin/rest').locator('[data-slide-open]')).toHaveAttribute('tabindex', '0');
		await expect(told(page, '슬라이드 3장을 삭제했습니다.')).toBeVisible(SAVED);
		expect((await deckOf(site, 'book')).segments.map(({ id }) => id)).toEqual(['b', 'c']);
		expect((await deckOf(site, 'twin')).segments.map(({ id }) => id)).toEqual(['rest']);

		await button(told(page, '삭제했습니다.'), '되돌리기').click();
		await expect(told(page, '되돌렸습니다.')).toBeVisible(SAVED);
		expect(await fileOf(site, 'book')).toBe(bookFile);
		expect(await fileOf(site, 'twin')).toBe(twinFile);
		await expect(tile(page, 'book/a')).toBeVisible(WAIT);
	});

	test('고른 뒤에 다른 덱이 그 덱의 이름을 이어 쓰면, 넣지 않고 고른 표시도 남기지 않는다', async ({ page, site }) => {
		const before = await fileOf(site, 'article');
		await start(page, site);
		await pick(page, 'book/a');
		await button(bar(page), '덱에 넣기').click();
		const dialog = page.getByRole('dialog', { name: '슬라이드 1장을 덱에 넣기' });
		await dialog.getByRole('radio', { name: /^글 / }).check();
		await expect(button(dialog, '넣기')).toBeEnabled();
		for (const [id, to] of [['book', 'archive'], ['other', 'book']]) {
			expect(await page.evaluate(async ([from, name]) => {
				const read = await fetch(`/api/decks/${from}`);
				const headers = { 'content-type': 'application/json', 'if-match': read.headers.get('etag') ?? '' };
				return (await fetch(`/api/decks/${from}/rename`, { method: 'POST', headers, body: JSON.stringify({ to: name }) })).status;
			}, [id, to])).toBe(204);
		}
		await button(dialog, '넣기').click();
		await expect(dialog.getByRole('alert')).toHaveText('고른 슬라이드가 바뀌었습니다. 다시 고르세요.');
		expect(await fileOf(site, 'article')).toBe(before);
		await page.keyboard.press('Escape');
		await expect(tile(page, 'archive/a')).toBeVisible(WAIT);
		await expect(tile(page, 'book/a')).toContainText('다른 책의 글');
		await expect(bar(page)).toHaveCount(0);
	});

	test('여러 덱에서 고른 슬라이드로 새 덱을 만들고 편집기로 간다', async ({ page, site }) => {
		await start(page, site);
		await pick(page, 'outline/q');
		await pick(page, 'book/b');
		await button(bar(page), '새 덱 만들기').click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('textbox', { name: '제목' }).fill('묶음');
		await dialog.getByRole('button', { name: /^주소 편집/ }).click();
		await dialog.getByLabel('덱 id').fill('kit');
		await button(dialog, '만들기').click();
		await expect(page).toHaveURL((url) => url.pathname === '/decks/kit/edit', SAVED);
		await expect(page.locator('[data-segment-id]')).toHaveCount(2, WAIT);
		const made: DeckJson = JSON.parse(await site.git('show', 'HEAD:decks/kit/deck.json'));
		expect(made).toMatchObject({ title: '묶음', theme: 'default', canvas: { w: 1280, h: 720 } });
		expect(made.segments.map(bodyOf)).toEqual([outline.segments[1], second].map(bodyOf));
	});

	test('편집기에서 만든 슬라이드를 검색해 Enter로 넣으면 새 슬라이드가 골라지고 초점을 받는다', async ({ page, site }) => {
		await open(page, site, outline);
		await heading(page, 'q').click();
		await button(page, '슬라이드 추가').click();
		await page.locator('[data-scene-browser]').getByRole('radio', { name: /^만든 슬라이드/ }).click();
		const search = page.getByRole('searchbox', { name: '추가할 슬라이드 검색' });
		await search.fill('가운데');
		await expect(page.locator('[data-made-slide="book/b"]')).toBeVisible(WAIT);
		await search.press('Enter');
		await expect(page.locator('[data-segment-id]')).toHaveCount(outline.segments.length + 1, WAIT);
		const added = page.locator('[data-segment-id]').nth(2);
		await expect(added).toContainText('가운데');
		await expect(added).toHaveAttribute('aria-pressed', 'true');
		await expect(added).toBeFocused();
	});

	test('만든 슬라이드를 넣는 동안 다른 것을 찾기 시작했으면 슬라이드만 들어가고, 목록과 찾던 말과 초점은 그대로다', async ({ page, site }) => {
		await open(page, site, outline);
		await heading(page, 'q').click();
		const list = page.locator('[data-editor-list] [data-scene-browser]');
		const search = page.getByRole('searchbox', { name: '추가할 슬라이드 검색' });
		await button(page, '슬라이드 추가').click();
		const result = list.locator('[data-made-slide]').first();
		const [main, templates, made] = [page.getByRole('main'), list.getByRole('radio', { name: /^템플릿/ }), list.getByRole('radio', { name: /^만든 슬라이드/ })];
		const meanwhile: [() => Promise<void>, Locator, string, Locator][] = [
			[() => search.fill('처음'), search, '처음', made],
			// 새로 찾은 결과로 내려가 있다
			[async () => { await search.fill('처음'); await expect(result).toContainText('처음'); await search.press('ArrowDown'); }, result, '처음', made],
			// 새로 찾은 결과를 보며 빈 곳을 눌렀다
			[async () => { await search.fill('처음'); await list.getByRole('heading', { name: '슬라이드 추가' }).click(); }, main, '처음', made],
			// 다른 묶음에서 같은 말을 찾는다
			[async () => { await templates.click(); await search.click(); }, search, '가운데', templates],
			// 목록을 닫았다가 다시 열었다
			[async () => { await search.press('Escape'); await expect(list).toHaveCount(0); await button(page, '슬라이드 추가').click(); await search.fill('처음'); }, search, '처음', made]
		];
		for (const [index, [act, focused, sought, group]] of meanwhile.entries()) {
			await made.click();
			await search.fill('가운데');
			await expect(page.locator('[data-made-slide="book/b"]')).toBeVisible(WAIT);
			let go = () => {};
			const held = new Promise<void>((resolve) => { go = resolve; });
			await page.route('**/api/decks/book', async (route) => { await held; await route.continue(); }, { times: 1 });
			const asked = page.waitForRequest('**/api/decks/book');
			await search.press('Enter');
			await asked;
			await act();
			await expect(focused).toBeFocused();
			go();
			await expect(page.locator('[data-segment-id]')).toHaveCount(outline.segments.length + index + 1, WAIT);
			// 넣은 뒤에 이어지는 일까지 끝나도 그대로인지 본다
			await expect(list.locator('[aria-busy="true"]')).toHaveCount(0);
			await expect(focused).toBeFocused();
			await expect(search).toHaveValue(sought);
			await expect(group).toHaveAttribute('aria-checked', 'true');
			await expect(heading(page, 'q')).toHaveAttribute('aria-pressed', 'true');
		}
	});

	test('만든 슬라이드를 넣는 동안 목록을 닫거나 빈 곳을 눌러도 새 슬라이드가 골라지고 초점을 받는다', async ({ page, site }) => {
		await open(page, site, outline);
		const list = page.locator('[data-editor-list] [data-scene-browser]');
		const search = page.getByRole('searchbox', { name: '추가할 슬라이드 검색' });
		const meanwhile: [() => Promise<void>, Locator][] = [
			[() => search.press('Escape'), button(page, '슬라이드 추가')],
			[() => list.getByRole('heading', { name: '슬라이드 추가' }).click(), page.getByRole('main')]
		];
		for (const [index, [act, focused]] of meanwhile.entries()) {
			await heading(page, 'q').click();
			await button(page, '슬라이드 추가').click();
			await list.getByRole('radio', { name: /^만든 슬라이드/ }).click();
			await search.fill('가운데');
			await expect(page.locator('[data-made-slide="book/b"]')).toBeVisible(WAIT);
			let go = () => {};
			const held = new Promise<void>((resolve) => { go = resolve; });
			await page.route('**/api/decks/book', async (route) => { await held; await route.continue(); }, { times: 1 });
			const asked = page.waitForRequest('**/api/decks/book');
			await search.press('Enter');
			await asked;
			await act();
			await expect(focused).toBeFocused();
			go();
			await expect(page.locator('[data-segment-id]')).toHaveCount(outline.segments.length + index + 1, WAIT);
			const added = page.locator('[data-segment-id]').nth(2);
			await expect(added).toContainText('가운데');
			await expect(added).toHaveAttribute('aria-pressed', 'true');
			await expect(added).toBeFocused();
			await expect(list).toHaveCount(0);
		}
	});

	/** 원본 덱의 답을 붙들어 두고, 풀어 줄 함수를 준다 */
	async function holdSource(page: Page): Promise<() => void> {
		const { promise, resolve } = Promise.withResolvers<void>();
		await page.route('**/api/decks/book', async (route) => { await promise; await route.continue(); }, { times: 1 });
		return resolve;
	}

	test('만든 슬라이드를 넣는 동안 이 덱이 다른 곳에서 바뀌어도 새 슬라이드가 골라지고 초점을 받는다', async ({ page, site }) => {
		await open(page, site, outline);
		await heading(page, 'q').click();
		await button(page, '슬라이드 추가').click();
		const list = page.locator('[data-editor-list] [data-scene-browser]');
		await list.getByRole('radio', { name: /^만든 슬라이드/ }).click();
		const go = await holdSource(page);
		const asked = page.waitForRequest('**/api/decks/book');
		await page.locator('[data-made-slide="book/b"]').click(WAIT);
		await asked;
		const [head, ...rest] = outline.segments;
		const changed = format({ ...outline, segments: [{ ...head, props: { ...head.props, title: '다른 곳에서 고친 첫 장' } }, ...rest] });
		expect(await page.evaluate(async (body) => {
			const read = await fetch('/api/decks/outline');
			const headers = { 'content-type': 'application/json', 'if-match': read.headers.get('etag') ?? '' };
			return (await fetch('/api/decks/outline', { method: 'PUT', headers, body })).ok;
		}, changed)).toBe(true);
		await expect(page.locator('[data-segment-id]').first()).toContainText('다른 곳에서 고친 첫 장', SAVED);
		go();
		await expect(page.locator('[data-segment-id]')).toHaveCount(outline.segments.length + 1, WAIT);
		const added = page.locator('[data-segment-id]').nth(2);
		await expect(added).toContainText('가운데');
		await expect(added).toHaveAttribute('aria-pressed', 'true');
		await expect(added).toBeFocused();
	});

	test('만든 슬라이드를 넣는 동안 다른 칸을 누르거나 목록을 다시 열어 눌러도 누른 차례대로 모두 들어간다', async ({ page, site }) => {
		await open(page, site, outline);
		const list = page.locator('[data-editor-list] [data-scene-browser]');
		const made = (key: string) => page.locator(`[data-made-slide="${key}"]`);
		const again: (() => Promise<void>)[] = [
			async () => {},
			async () => { await page.keyboard.press('Escape'); await expect(list).toHaveCount(0); await button(page, '슬라이드 추가').click(); }
		];
		for (const [index, reopen] of again.entries()) {
			await heading(page, 'q').click();
			await button(page, '슬라이드 추가').click();
			await list.getByRole('radio', { name: /^만든 슬라이드/ }).click();
			const go = await holdSource(page);
			const asked = page.waitForRequest('**/api/decks/book');
			await made('book/b').click(WAIT);
			await asked;
			// 넣고 있는 칸을 같은 자리에 또 눌러도 한 번만 들어간다
			await made('book/b').click();
			await reopen();
			const read = page.waitForResponse('**/api/decks/article');
			await made(`article/${article.segments[0].id}`).click(WAIT);
			await read;
			await expect(page.locator('[data-segment-id]')).toHaveCount(outline.segments.length + index * 2);
			go();
			await expect(page.locator('[data-segment-id]')).toHaveCount(outline.segments.length + (index + 1) * 2, WAIT);
			await expect(page.locator('[data-segment-id]').nth(2)).toContainText('가운데');
			const added = page.locator('[data-segment-id]').nth(3);
			await expect(added).toHaveAttribute('aria-pressed', 'true');
			await expect(added).toBeFocused();
			await expect(list).toHaveCount(0);
		}
	});

	test('편집기에서 만든 슬라이드를 눌러 넣고 끌어 놓으면 그 글과 노트가 들어가고, 한 번에 되돌린다', async ({ page, site }) => {
		await open(page, site, article);
		await button(page, '슬라이드 추가').click();
		const browser = page.locator('[data-scene-browser]');
		await expect(page.getByRole('searchbox', { name: '추가할 슬라이드 검색' })).toBeFocused();
		await browser.getByRole('radio', { name: /^만든 슬라이드/ }).click();
		await page.getByRole('searchbox', { name: '추가할 슬라이드 검색' }).fill('가운데');
		await browser.locator('[data-made-slide="book/b"]').click();
		await expect(page.locator('[data-segment-id]')).toHaveCount(2, WAIT);
		const status = page.locator('[data-save-status]');
		await expect(status).toHaveText('저장됨', SAVED);
		const added = await deckOf(site, 'article');
		expect(added.segments.map(bodyOf)).toEqual([article.segments[0], second].map(bodyOf));

		// 두 번째 것은 첫 줄 앞으로 끌어 놓는다
		if (await browser.count() === 0) await button(page, '슬라이드 추가').click();
		await browser.getByRole('radio', { name: /^만든 슬라이드/ }).click();
		await page.getByRole('searchbox', { name: '추가할 슬라이드 검색' }).fill('구간 2');
		const source = await browser.locator('[data-made-slide="outline/q"]').boundingBox();
		const goal = await heading(page, 'opening').boundingBox();
		if (!source || !goal) throw new Error('끌 자리를 찾지 못했다');
		await page.mouse.move(source.x + source.width / 2, source.y + source.height / 3);
		await page.mouse.down();
		await page.mouse.move(goal.x + goal.width / 2, goal.y + 4, { steps: 20 });
		await expect(page.locator('[data-drop]')).toHaveCount(1);
		await page.mouse.up();
		await expect(page.locator('[data-segment-id]')).toHaveCount(3, WAIT);
		await expect(status).toHaveText('저장됨', SAVED);
		expect((await deckOf(site, 'article')).segments.map(bodyOf)).toEqual([outline.segments[1], article.segments[0], second].map(bodyOf));

		await page.keyboard.press('Escape');
		await button(page, '되돌리기').click();
		await button(page, '되돌리기').click();
		await order(page, article.segments);
		await expect(status).toHaveText('저장됨', SAVED);
		expect(await fileOf(site, 'article')).toBe(format(article));
	});
});

test('슬라이드 검색 결과에서 앞 장의 멈춤 지점을 건너뛰고 원래 덱의 해당 장부터 발표한다', async ({ page }) => {
	await page.setViewportSize({ width: 852, height: 640 });
	await page.goto('/slides?from=pages');
	await hydratedNarrow(page);
	await tile(page, 'pages/rule-30').locator('[data-slide-open]').click();
	const start = viewer(page).getByRole('button', { name: '여기부터 슬라이드 쇼 · ' + PAGES + ' · 4번 (새 탭)' });
	await expect(start).toBeInViewport({ ratio: 1 });
	const [show] = await Promise.all([page.waitForEvent('popup'), start.click()]);
	try {
		// 앞의 세 장 중 세 번째 장에 멈춤 지점이 둘 더 있다.
		await expect(show).toHaveURL(/\/decks\/pages\/present#s=[0-9a-f]{32}&at=5$/);
		await expect(show.locator('.ph-stage:not([inert])')).toContainText('한 줄 규칙 256개에 번호가 붙다', WAIT);
		await expect(viewer(page)).toBeVisible();
	} finally {
		await show.close();
	}
});

test('덱과 슬라이드는 한 메뉴에서 전환하고 모두 보기는 버튼과 뒤로 가기로 닫는다', async ({ page }) => {
	await page.goto('/decks');
	await hydrated(page);
	const menu = page.getByRole('navigation', { name: '허브' });
	const views = page.getByRole('navigation', { name: '덱 보기 방식' });
	await expect(menu.getByRole('link', { name: '슬라이드' })).toHaveCount(0);
	await views.getByRole('link', { name: '슬라이드 보기' }).click();
	await expect(menu.getByRole('link', { name: '덱', exact: true })).toHaveAttribute('aria-current', 'page');
	await expect(views.getByRole('link', { name: '슬라이드 보기' })).toHaveAttribute('aria-current', 'page');
	await page.setViewportSize({ width: 768, height: 420 });
	const expand = button(page, `「${PAGES}」 모두 보기`);
	const back = button(page, '전체 슬라이드로 돌아가기');
	await expect(expand).toBeVisible(WAIT);
	await expand.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	const y = await page.evaluate(() => scrollY);
	await expand.click();
	await expect(back).toBeFocused();
	await expect(page.getByRole('link', { name: '덱 편집', exact: true })).toHaveAttribute('href', '/decks/pages/edit');
	await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
	await expect(back).toBeInViewport({ ratio: 1 });
	await back.click();
	await expect(expand).toBeFocused();
	await expect.poll(() => page.evaluate(() => scrollY)).toBe(y);
	await expand.click();
	await expect(back).toBeVisible();
	await page.goBack();
	await expect(expand).toBeVisible();
	await expect(page).toHaveURL(/\/slides$/);
	await page.goForward();
	await expect(back).toBeVisible();
	await page.goto('/slides?from=pages&q=규칙');
	await back.click();
	await expect(search(page)).toHaveValue('규칙');
	await expect(page).toHaveURL(/\/slides\?q=/);
	await views.getByRole('link', { name: '덱 보기', exact: true }).click();
	await expect(page).toHaveURL(/\/decks$/);
	await views.getByRole('link', { name: '슬라이드 보기' }).click();
	await expect(search(page)).toHaveValue('규칙');
});

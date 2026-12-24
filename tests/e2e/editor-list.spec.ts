/** 목록에서 확정한 한 동작이 새 탭과 커밋에 그대로 보이고 한 번에 되돌아가는지 확인한다. */
import { expect, type Locator, type Page, type Request } from '@playwright/test';
import {
	article, book, button, first, heading, missing, open, order, roundTrip, saved, second, test
} from './editor-list-fixture.ts';
import { deckMenu, deckMenuItem, pressDeckMenu } from '../helpers/deck-menu.ts';
import { loaded } from '../helpers/library-e2e.ts';
import { press } from '../helpers/pointer.ts';
import { holdingRelay } from '../helpers/relay.ts';

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);

/** 실제 포인터로 목적지를 가리키고 삽입선이 생긴 뒤 놓거나 취소한다. */
async function drag(page: Page, source: Locator, target: Locator, cancel: boolean) {
	await source.scrollIntoViewIfNeeded();
	const from = await source.boundingBox();
	const to = await target.boundingBox();
	if (!from || !to) throw new Error('끌기 시작 또는 도착 위치를 찾지 못했다');
	await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
	await page.mouse.down();
	try {
		await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
		await expect(page.locator('[data-drop]')).toHaveCount(1);
		if (cancel) await page.keyboard.press('Escape');
	} finally {
		await page.mouse.up();
	}
}

test('구간을 끌다가 취소하면 그대로이고 다시 놓으면 한 번에 이동하고 되돌린다', async ({ page, site }) => {
	await open(page, site);
	const source = heading(page, 'b');
	const target = heading(page, 'a');
	await expect(page.locator('[data-group="c"]')).toContainText('장면 없음 · lost-scene');
	await expect(page.locator('[data-stop-grid="c"] img')).toHaveCount(0);
	const picture = page.locator('[data-stop-grid="a"] img');
	await expect(picture).toBeVisible({ timeout: 30_000 });
	await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth), { timeout: 30_000 }).toBeGreaterThan(0);
	await drag(page, source, target, true);
	await expect(source).toBeFocused();
	await order(page, book.segments);
	await expect(button(page, '되돌리기')).toBeDisabled();
	await drag(page, source, target, false);
	await expect(source).toBeFocused();
	await expect(source).toHaveAttribute('aria-current', 'true');
	await roundTrip(page, site, [second, first, missing]);
});

test('구간 그림이 느려도 두 장만 연결을 쓰고, 실패한 자리는 다음 그림이 받으며 다른 화면으로 바로 옮긴다', async ({ page, baseURL }) => {
	const relay = await holdingRelay(baseURL ?? '', (path) => path.startsWith('/decks/demo/thumbnails/'));
	const pictures = page.locator('[data-editor-list] [data-picture] img');
	const again = page.getByRole('button', { name: /그림 다시 시도$/ });
	try {
		await page.goto(relay.url + '/decks/demo/edit');
		await expect(pictures).toHaveCount(9, { timeout: 45_000 });
		await expect.poll(() => relay.held.size).toBe(2);
		await expect(page.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-stop', '0', { timeout: 45_000 });
		expect(relay.held.size).toBe(2);
		for (const response of relay.held) response.writeHead(503).end();
		await expect(again).toHaveCount(2);
		await expect.poll(() => relay.held.size).toBe(2);
		await expect(pictures).toHaveCount(7);
		await page.locator('[data-slot="sidebar"]').getByRole('link', { name: '장면' }).click();
		await expect(page.getByTestId('scene-item').first()).toBeVisible();
		expect(relay.held.size).toBe(2);
	} finally {
		relay.close();
	}
	await page.goto('/decks/demo/edit');
	await expect(pictures).toHaveCount(9, { timeout: 45_000 });
	await loaded(pictures, 9);
});

test('글을 쓰다가 다른 구간의 그림을 누르면 그사이 저장이 시작되어 그림이 바뀌어도 그 구간으로 옮기고 쓴 글을 저장한다', async ({ page, site }) => {
	await open(page, site);
	const stop = page.locator('[data-stop-grid="b"] [data-stop]').first();
	const picture = stop.locator('[data-picture]');
	await loaded(picture.locator('img'));
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	await page.getByRole('textbox', { name: '구간 노트', exact: true }).fill('누르기 직전까지 쓴 글');
	await press(page, picture);
	// 누를 때 칸을 떠나며 저장이 시작된다. 놓기 전에 그림 자리가 저장 표시로 바뀐다.
	await expect(stop).toHaveAttribute('title', '저장 후 그림이 표시됩니다');
	await expect(picture.locator('img')).toHaveCount(0);
	await page.mouse.up();
	await expect(heading(page, 'b')).toHaveAttribute('aria-current', 'true');
	await saved(page, site, { ...book, segments: [{ ...first, notes: '누르기 직전까지 쓴 글' }, second, missing] });
});

test('스페이스로 집어 취소한 뒤 두 칸을 옮기고 한 번에 되돌리고 다시 실행한다', async ({ page, site }) => {
	await open(page, site);
	const source = heading(page, 'a');
	await source.press('Space');
	await page.keyboard.press('ArrowDown');
	await expect(page.locator('[data-segment-index="1"]')).toHaveAttribute('data-drop', 'after');
	await page.keyboard.press('Escape');
	await expect(source).toBeFocused();
	await expect(button(page, '되돌리기')).toBeDisabled();
	await source.press('Space');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await order(page, book.segments);
	await page.keyboard.press('Space');
	await expect(source).toBeFocused();
	const moved = [second, missing, first];
	await roundTrip(page, site, moved);
	await page.keyboard.press('ControlOrMeta+Shift+z');
	await order(page, moved);
	await expect(source).toBeFocused();
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 90_000 });
});

test('Alt 방향키로 옮긴 뒤 돌아와 단추로 복제·삭제하고 키보드로도 삭제한다', async ({ page, site }) => {
	// 저장과 새 탭 확인을 열 번 차례로 한다.
	test.setTimeout(240_000);
	await open(page, site);
	const source = heading(page, 'b');
	await source.press('Enter');
	await source.press('Alt+ArrowUp');
	await expect(source).toBeFocused();
	await roundTrip(page, site, [second, first, missing]);
	await source.press('Alt+ArrowDown');
	await roundTrip(page, site, [first, missing, second]);
	await button(page, '구간 복제').click();
	const id = await added(page, 2);
	await roundTrip(page, site, [first, second, { ...second, id }, missing]);
	await source.press('Enter');
	await button(page, '구간 삭제').click();
	await expect(heading(page, 'c')).toBeFocused();
	await roundTrip(page, site, [first, missing]);
	await source.press('Enter');
	await page.keyboard.press('Delete');
	await expect(heading(page, 'c')).toBeFocused();
	await roundTrip(page, site, [first, missing]);
});

/** 새 구간의 초점과 선택을 확인하고 저장 결과와 견줄 id를 읽는다. */
async function added(page: Page, index: number) {
	const item = page.locator('[data-segment-id]').nth(index);
	await expect(item).toBeFocused();
	await expect(item).toHaveAttribute('aria-current', 'true');
	const id = await item.getAttribute('data-segment-id');
	if (!id) throw new Error('새 구간 id가 없다');
	expect(book.segments.map((row) => row.id)).not.toContain(id);
	return id;
}

test('다른 덱에서 복사해 붙이면 새 id로 내용과 씨앗을 가져오고 원본은 남는다', async ({ page, site }) => {
	await open(page, site);
	await heading(page, 'b').press('Enter');
	await page.keyboard.press('ControlOrMeta+c');
	const tab = await page.context().newPage();
	await open(tab, site, article);
	await heading(tab, 'opening').press('Enter');
	await tab.keyboard.press('ControlOrMeta+v');
	const id = await added(tab, 1);
	await roundTrip(tab, site, [...article.segments, { ...second, id }], article);
	expect(await site.git('show', 'HEAD:decks/book/deck.json')).toBe(JSON.stringify(book, null, 2) + '\n');
});

test('새 덱 대화창을 취소하면 초점이 돌아오고 빈 덱을 만들면 가운데에서 장면을 고른다', async ({ page, site }) => {
	await page.goto(site.url + '/decks');
	const create = button(page, '새 덱');
	await expect(create).toBeEnabled({ timeout: 45_000 });
	await create.press('Enter');
	const dialog = page.getByRole('dialog', { name: '새 덱' });
	await dialog.getByLabel('제목').fill('새 책');
	await page.keyboard.press('Escape');
	await expect(create).toBeFocused();
	await create.click();
	await dialog.getByLabel('제목').fill('새 책');
	await dialog.getByLabel('덱 id').fill('new-book');
	await dialog.getByRole('button', { name: '만들기' }).click();
	const blank = { ...book, id: 'new-book', title: '새 책', segments: [] };
	// 덱을 만드는 저장이 끝난 뒤에 옮긴다. 저장은 후보를 빌드해 모든 장면을 그려 본다.
	await expect(page).toHaveURL((url) => url.pathname === '/decks/new-book/edit', { timeout: 45_000 });
	const choice = page.locator('[data-editor-stage] [data-scene-id="title"]');
	await expect(choice).toBeVisible({ timeout: 45_000 });
	await saved(page, site, blank);
	const writing = nextWrite(page);
	await choice.click();
	const id = await added(page, 0);
	await roundTrip(page, site, [inserted(await writing, id)], blank);
	await expect(page.getByRole('searchbox', { name: '장면 검색' })).toBeFocused();
});

test('표에서 복제한 덱은 첨부와 없는 장면도 보존하고 원본을 건드리지 않는다', async ({ page, site }) => {
	await page.goto(site.url + '/decks');
	await page.getByRole('radio', { name: '표로 보기' }).click();
	const menu = deckMenu(page, '책');
	await pressDeckMenu(page, '책');
	const copy = page.getByRole('menuitem', { name: '복제', exact: true });
	await expect(copy).toBeEnabled({ timeout: 45_000 });
	await copy.press('Enter');
	const dialog = page.getByRole('dialog', { name: '덱 복제' });
	await expect(dialog.getByLabel('덱 id')).toHaveValue('book-copy');
	await dialog.getByRole('button', { name: '취소' }).click();
	await expect(menu).toBeFocused();
	await (await deckMenuItem(page, '책', '복제')).click();
	await dialog.getByRole('button', { name: '복제', exact: true }).click();
	await expect(page).toHaveURL((url) => url.pathname === '/decks/book-copy/edit', { timeout: 45_000 });
	await expect(page.locator('[data-group="c"]')).toContainText('장면 없음 · lost-scene');
	const { segments, ...fields } = book;
	await saved(page, site, { ...fields, id: 'book-copy', title: '책 사본', derivedFrom: 'book', segments });
	expect(await site.git('show', 'HEAD:decks/book-copy/notes.txt')).toBe('부록');
	expect(await site.git('diff', 'HEAD^', 'HEAD', '--', 'decks/book')).toBe('');
});

// 무작위 씨앗은 브라우저가 내보낸 값과 커밋의 값이 일치해야 한다.
function nextWrite(page: Page) {
	return page.waitForRequest((r) => r.method() === 'PUT' && r.url().includes('/api/decks/'));
}

/** 씨앗 외의 값은 장면 미리보기와 기본 멈춤점에서 정한 값이다. */
function inserted(request: Request, id: string) {
	const deck: { segments: { id: string; seed: number }[] } = request.postDataJSON();
	const seed = deck.segments.find((item) => item.id === id)?.seed;
	if (seed === undefined || !Number.isSafeInteger(seed) || seed < 0) throw new Error('새 장면 씨앗이 없다');
	return { ...first, id, seed, props: { title: '발표 허브' } };
}

for (const mode of ['끌기', '팔레트', '단추']) {
	test(mode + '로 장면을 넣고 한 번에 되돌린다', async ({ page, site }) => {
		await open(page, site);
		await heading(page, 'b').press('Enter');
		const opener = button(page, '장면 넣기');
		const search = page.getByRole('searchbox', { name: '장면 검색' });
		await opener.click();
		await expect(search).toBeFocused();
		await search.press('Escape');
		await expect(opener).toBeFocused();
		await expect(button(page, '되돌리기')).toBeDisabled();
		if (mode === '팔레트') {
			await page.keyboard.press('ControlOrMeta+k');
			const palette = page.getByRole('dialog', { name: '명령 팔레트' });
			const option = palette.getByRole('option', { name: /장면 넣기/ });
			await expect(option).toBeEnabled({ timeout: 45_000 });
			await palette.getByPlaceholder('페이지, 덱, 장면, 참고 찾기').fill('장면 넣기');
			await expect(option).toHaveAttribute('aria-selected', 'true');
			await page.keyboard.press('Enter');
		} else await opener.click();
		await expect(search).toBeFocused();
		await search.fill('title');
		const choice = page.locator('[data-editor-list] [data-scene-id="title"]');
		const writing = nextWrite(page);
		if (mode === '끌기') {
			await drag(page, choice, heading(page, 'a'), true);
			await expect(choice).toBeFocused();
			await expect(button(page, '되돌리기')).toBeDisabled();
			await drag(page, choice, heading(page, 'a'), false);
		} else if (mode === '팔레트') {
			await search.press(page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab');
			await expect(choice).toBeFocused();
			await page.keyboard.press('Enter');
		} else await choice.click();
		const index = mode === '끌기' ? 0 : 2;
		const id = await added(page, index);
		const segments = book.segments.toSpliced(index, 0, inserted(await writing, id));
		await roundTrip(page, site, segments);
	});
}

test('구간 제목과 장면은 오래 눌렀다 떼도 끌리지 않고 골라진다', async ({ page, site }) => {
	await open(page, site);
	// 끌기는 포인터를 옮겨야 시작한다. 화면이 바쁘면 짧게 눌러도 놓기가 늦게 전해진다.
	const held = { delay: 500 };
	await heading(page, 'b').click(held);
	await expect(heading(page, 'b')).toHaveAttribute('aria-current', 'true');
	await expect(button(page, '되돌리기')).toBeDisabled();
	await button(page, '장면 넣기').click();
	await page.getByRole('searchbox', { name: '장면 검색' }).fill('title');
	const writing = nextWrite(page);
	await page.locator('[data-editor-list] [data-scene-id="title"]').click(held);
	const id = await added(page, 2);
	await saved(page, site, { ...book, segments: book.segments.toSpliced(2, 0, inserted(await writing, id)) });
});

test('목록 폭을 기억하고 내용 패널을 접었다 펼쳐도 선택을 유지한다', async ({ page, site }) => {
	await open(page, site);
	const list = page.locator('[data-editor-list]');
	const width = () => list.evaluate((el) => el.clientWidth);
	const initial = await width();
	await page.getByLabel('구간 목록 너비').press('ArrowRight');
	await expect.poll(width).toBeGreaterThan(initial);
	const changed = await width();
	await heading(page, 'b').press('Enter');
	await button(page, '내용 접기').click();
	await expect(button(page, '내용 펼치기')).toHaveAttribute('aria-expanded', 'false');
	await expect(page.locator('#editor-details')).toHaveJSProperty('clientWidth', 0);
	await button(page, '내용 펼치기').click();
	await expect(button(page, '내용 접기')).toHaveAttribute('aria-expanded', 'true');
	await expect.poll(width).toBe(changed);
	await expect(heading(page, 'b')).toHaveAttribute('aria-current', 'true');
	await expect(page.locator('[data-drawn-segment="b"]')).toBeVisible({ timeout: 45_000 });
	// 폭은 잠시 모았다가 저장된다. 그 전에 새로고침하면 남지 않는다.
	await expect.poll(() => page.evaluate(() =>
		Object.values<{ layout: number[] }>(JSON.parse(localStorage.getItem('paneforge:deck-editor') ?? '{}'))[0]?.layout
	)).toEqual([25, 47, 28]);
	await page.reload();
	await expect(heading(page, 'b')).toHaveAttribute('aria-current', 'true', { timeout: 45_000 });
	await expect.poll(width).toBe(changed);
	await expect(button(page, '되돌리기')).toBeDisabled();
});

test('입력 칸과 한글 조합, 열린 대화창에서는 목록 단축키가 구간을 바꾸지 않는다', async ({ page, site }) => {
	await open(page, site);
	const source = heading(page, 'b');
	await source.press('Enter');
	const search = page.getByRole('searchbox', { name: '구간 검색' });
	await search.fill('가운데');
	await expect(page.locator('[data-segment-id]')).toHaveCount(1);
	await search.press('Backspace');
	await expect(search).toHaveValue('가운');
	await search.fill('');
	await source.focus();
	await source.dispatchEvent('compositionstart');
	await page.keyboard.press('Delete');
	await source.dispatchEvent('compositionend');
	await source.dispatchEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', altKey: true, isComposing: true, keyCode: 229 });
	await page.keyboard.press('Shift+Slash');
	const dialog = page.getByRole('dialog', { name: '단축키' });
	await expect(dialog).toBeVisible();
	await page.keyboard.press('b');
	await page.keyboard.press('Escape');
	await expect(source).toBeFocused();
	await order(page, book.segments);
	await expect(button(page, '되돌리기')).toBeDisabled();
});

test('팔레트에서 권한 응답보다 먼저 찾은 단일 명령도 Enter로 실행한다', async ({ page, site }) => {
	await open(page, site);
	const ready = Promise.withResolvers<void>();
	await page.route('**/api/library', async (route) => {
		await ready.promise;
		await route.continue();
	});
	await heading(page, 'b').press('Enter');
	const palette = page.getByRole('dialog', { name: '명령 팔레트' });
	const option = palette.getByRole('option', { name: /장면 넣기/ });
	try {
		await page.keyboard.press('ControlOrMeta+k');
		await palette.getByPlaceholder('페이지, 덱, 장면, 참고 찾기').fill('장면 넣기');
		await expect(palette.getByRole('option')).toHaveCount(1);
		await expect(option).toBeDisabled();
	} finally {
		ready.resolve();
	}
	await expect(option).toBeEnabled({ timeout: 45_000 });
	await page.keyboard.press('Enter');
	await expect(page.getByRole('searchbox', { name: '장면 검색' })).toBeFocused();
});

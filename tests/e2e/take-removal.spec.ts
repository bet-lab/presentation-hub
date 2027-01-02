/** 버전 고르기의 「전체」에서 여러 슬라이드의 버전을 골라 한 번에 삭제한다. 화면에 보이는 것과 보낸 저장, 저장된 원문을 함께 본다. */
import { expect, type Page } from '@playwright/test';
import { axe } from '../helpers/hub-screen.ts';
import { BEATS, button, deckOf, kept, lines, restored, savedDeck, SAVED, slide, testWith, used, WAIT } from './take-fixture.ts';

const test = testWith((bare) => [
	deckOf('sweep', [
		slide('open', '여는 글'),
		slide('body', '가 하나', { takes: [used('a1', '하나'), kept('a2', '둘', '가 둘'), kept('a3', '셋', '가 셋')] }),
		slide('map', '지도 가', { takes: [used('map-a', '가', { pair: 'a' }), kept('map-b', '나', '지도 나', { pair: 'b' })] }),
		slide('table', '표 가', { takes: [used('table-a', '가', { pair: 'a' }), kept('table-b', '나', '표 나', { pair: 'b' })] }),
		slide('tail', '맺는 글')
	]),
	deckOf('solo', [slide('only', '쓰는 글', { takes: [used('o1', '하나'), kept('o2', '둘', '남긴 글')] }), slide('end', '맺는 글')]),
	deckOf('look', [
		slide('first', '앞 하나', { beats: BEATS, takes: [used('f1', '하나'), kept('f2', '둘', '앞 둘', { beats: BEATS }), kept('f3', '셋', '그릴 수 없는 글', { at: bare })] }),
		...Array.from({ length: 5 }, (_, index) => slide('n' + index, index + '번째 글', { takes: [used('u' + index, '하나'), kept('k' + index, '둘', index + '번째 다른 글')] }))
	])
]);

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);

const board = (page: Page, id: string) => page.locator('[data-board-slide="' + id + '"]');
const card = (page: Page, id: string) => page.locator('[data-card="' + id + '"]');
const mark = (page: Page, id: string) => page.locator('[data-mark="' + id + '"]');
const bar = (page: Page) => page.locator('[data-removal]');
const remove = (page: Page) => page.locator('[data-remove-marked]');
const view = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });

async function openAll(page: Page, url: string, at: string) {
	await page.goto(url + '/decks/' + at);
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', WAIT);
	await expect(page.locator('[data-films="all"]')).toBeVisible();
}

test('여러 슬라이드의 버전을 쓰는 것까지 골라 한 번에 삭제하고, 한 번에 모두 되돌린다', async ({ page, site }) => {
	const before = await site.raw('sweep');
	const sent: string[] = [];
	page.on('request', (request) => { if (request.method() === 'PUT') sent.push(request.url()); });
	await page.goto(site.url + '/decks/sweep/versions');
	await expect(page.locator('[data-films="side"]')).toBeVisible(WAIT);
	await expect(bar(page)).toHaveCount(0);
	await view(page, '전체').click();
	await expect(page).toHaveURL(/[?&]view=all(&|$)/);
	expect(await page.locator('[data-board-slide]').evaluateAll((all) => all.map((one) => one.getAttribute('data-board-slide')))).toEqual(['body', 'map', 'table']);
	await expect(page.locator('[data-mark]')).toHaveCount(7);
	await expect(remove(page)).toBeDisabled();

	// 쓰는 버전을 고르면 대신 쓸 것을 정할 때까지 삭제하지 못한다
	await mark(page, 'a1').check();
	await expect(bar(page)).toContainText('버전 1개를 골랐습니다. 2번 슬라이드 2번에서 대신 쓸 버전을 정하세요.');
	await expect(remove(page)).toBeDisabled();
	await button(page, '셋 · 대신 쓰기').focus();
	await page.keyboard.press('Enter');
	await expect(card(page, 'a3')).toContainText('대신 쓸 버전');
	// 누른 단추가 글로 바뀌어도 그 자리에서 이어 간다
	await expect(mark(page, 'a3')).toBeFocused();
	await expect(remove(page)).toBeEnabled();
	await mark(page, 'a2').check();
	// 하나는 남긴다
	await expect(mark(page, 'a3')).toBeDisabled();

	// 남는 것이 하나면 그것을 쓰고, 함께 바뀌는 짝을 알린다
	await mark(page, 'map-a').check();
	await expect(card(page, 'map-b')).toContainText('대신 쓸 버전');
	await expect(card(page, 'table-b')).toContainText('대신 쓸 버전');
	const note = board(page, 'map').locator('[data-removal-note]');
	await expect(note).toContainText('삭제하면 짝인 4번도 함께 바뀝니다.');
	await expect(note).toContainText('짝인 4번의 「가」 버전은 고르지 않았습니다.');
	await expect(bar(page)).toContainText('버전 3개를 골랐습니다. 2~3번 슬라이드 · 2~4번은 쓰는 버전이 바뀝니다 · 3~4번의 짝이 풀립니다');

	// 고른 것은 새로 고쳐도, 다른 보기로 가도 남고 저장하지 않는다
	await page.reload();
	await expect(bar(page)).toContainText('버전 3개를 골랐습니다.', WAIT);
	await view(page, '나란히').click();
	await expect(bar(page)).toContainText('버전 3개를 골랐습니다.');
	await view(page, '전체').click();
	expect(sent).toEqual([]);
	expect(await site.raw('sweep')).toBe(before);

	await remove(page).click();
	await expect(page.getByText('버전 3개를 삭제했습니다. 하나만 남은 슬라이드 2장은 이 화면에서 빠졌습니다.')).toBeVisible();
	const deck = await savedDeck(page, () => site.raw('sweep'), before);
	expect(sent).toHaveLength(1);
	expect(deck.segments.map(({ props }) => props.title)).toEqual(['여는 글', '가 셋', '지도 나', '표 나', '맺는 글']);
	expect(deck.segments.map(({ take, takes }) => takes?.map(({ id, use }) => (use ? '*' : '') + id) ?? take)).toEqual([undefined, 'a3', 'map-b', ['table-a', '*table-b'], undefined]);
	expect(await page.locator('[data-board-slide]').evaluateAll((all) => all.map((one) => one.getAttribute('data-board-slide')))).toEqual(['table']);

	await page.locator('[data-sonner-toast]').getByRole('button', { name: '되돌리기' }).click();
	await expect(page.locator('[data-mark]')).toHaveCount(7);
	await expect(card(page, 'a1')).toContainText('쓰는 중');
	await restored(page, site, 'sweep');
	await button(page, '모두 해제').click();
	await expect(remove(page)).toBeDisabled();

	// 키로 삭제하면 꺼진 단추 대신 되돌리기에 초점이 간다. 그 뒤에 다른 것을 고치면 알림은 걷힌다
	await mark(page, 'a2').check();
	await remove(page).press('Enter');
	await expect(page.locator('[data-take-chooser]').getByRole('button', { name: '되돌리기', exact: true })).toBeFocused();
	const toast = page.locator('[data-sonner-toast]').filter({ hasText: '버전 1개를 삭제했습니다.' });
	await expect(toast).toBeVisible();
	await button(page, '셋 · 이걸로 쓰기').click();
	await expect(card(page, 'a3')).toContainText('쓰는 중', WAIT);
	await expect(toast).toHaveCount(0);
	for (const id of ['a1', 'a2']) {
		await button(page, '되돌리기').click();
		await expect(card(page, id)).toBeVisible();
	}
	await restored(page, site, 'sweep');
});

test('버전 목록을 모두 없앤 삭제가 다른 곳에서 고친 것과 어긋나도 그 화면에서 다시 읽는다', async ({ page, site }) => {
	const [first, ...rest] = site.original('solo').segments;
	const theirs = { ...site.original('solo'), title: '다른 곳에서 고친 제목', segments: [{ ...first, notes: '다른 곳에서 쓴 노트' }, ...rest] };
	const release = Promise.withResolvers<void>();
	await page.route('**/api/decks/solo', async (route) => {
		if (route.request().method() === 'PUT') await release.promise;
		await route.continue();
	});
	await openAll(page, site.url, 'solo/versions?view=all');
	await mark(page, 'o1').check();
	await remove(page).click();
	await expect(page.getByText('버전이 있는 슬라이드가 없습니다.')).toBeVisible();
	await site.save(theirs);
	release.resolve();
	const banner = page.locator('[data-save-banner]');
	await expect(banner).toContainText('다른 곳에서 바뀜', SAVED);
	await button(banner, '다시 읽기').click();
	await button(page, '그 덱 열기').click();
	await expect(page.locator('[data-mark]')).toHaveCount(2, WAIT);
	await expect(page.getByRole('heading', { name: '다른 곳에서 고친 제목' })).toBeVisible();
	expect(JSON.parse(await site.raw('solo'))).toEqual(theirs);
});

test('그림을 누르면 크게 보고, 한 슬라이드씩 움직여 보며, 쓰는 것 빼고 모두 고른다', async ({ page, site }) => {
	await openAll(page, site.url, 'look/versions?view=all&segment=first');
	const first = board(page, 'first');
	await expect(card(page, 'f3').getByRole('button', { name: /크게 보기/ })).toHaveCount(0);
	await expect(first.locator('iframe')).toHaveCount(0);
	await button(first, '움직여 보기').first().click();
	const film = (id: string) => lines(card(page, id).locator('iframe'));
	await expect.poll(() => film('f2'), WAIT).toEqual(['앞 둘', '첫 줄', '둘째 줄']);
	await page.keyboard.press('ArrowLeft');
	await expect.poll(() => film('f1'), WAIT).toEqual(['앞 하나', '첫 줄']);
	await expect.poll(() => film('f2'), WAIT).toEqual(['앞 둘', '첫 줄']);
	await button(first, '그림으로 보기').click();
	await expect(first.locator('iframe')).toHaveCount(0);

	// 그릴 수 없는 버전도 고를 수 있지만 대신 쓸 수는 없다
	await button(first, '쓰는 것 빼고 모두 고르기').click();
	await expect(bar(page)).toContainText('버전 2개를 골랐습니다. 1번 슬라이드');
	await mark(page, 'f2').uncheck();
	await mark(page, 'f3').uncheck();
	await mark(page, 'f1').check();
	await expect(card(page, 'f2')).toContainText('대신 쓸 버전');
	await expect(button(page, '셋 · 대신 쓰기')).toBeDisabled();
	await button(page, '모두 해제').click();

	// 움직여 보던 슬라이드가 있어도 크게 본 슬라이드로 돌아온다
	await button(first, '움직여 보기').first().click();
	await expect(first.locator('iframe').first()).toBeAttached();
	await card(page, 'k2').getByRole('button', { name: '4번 둘 크게 보기' }).click();
	await expect(page).toHaveURL(/segment=n2/);
	await expect(page.locator('[data-films]')).toHaveAttribute('data-films', 'big');
	await expect(page.locator('[data-look="k2"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(bar(page)).toHaveCount(0);
	await view(page, '전체').click();
	await expect(card(page, 'k2')).toBeInViewport();
	await expect(first).not.toBeInViewport();
	await expect(first.locator('iframe')).toHaveCount(0);
});

test('짝 안내가 위에 생겨도 누른 칸은 제자리에 있고, 굴리면 주소가 따라오며, 휴대폰에서 넘치지 않는다', async ({ page, site }) => {
	await page.setViewportSize({ width: 1440, height: 620 });
	await openAll(page, site.url, 'sweep/versions?view=all&segment=map');
	const at = async (id: string) => Math.round((await mark(page, id).boundingBox())?.y ?? NaN);
	// 누르느라 구르는 것이 섞이지 않게, 칸이 다 보이는 자리에서 멈춘 뒤에 잰다
	await mark(page, 'map-a').scrollIntoViewIfNeeded();
	await mark(page, 'map-a').hover();
	const was = await at('map-a');
	await mark(page, 'map-a').check();
	await expect(board(page, 'map').locator('[data-removal-note]')).toBeVisible();
	expect(Math.abs(await at('map-a') - was)).toBeLessThanOrEqual(1);
	await button(page, '짝도 고르기').click();
	await expect(mark(page, 'table-a')).toBeChecked();
	await expect(board(page, 'map').locator('[data-removal-note]')).not.toContainText('짝이 풀립니다');
	// 남길 버전은 짝이어도 고르지 않는다
	await mark(page, 'map-a').uncheck();
	await mark(page, 'map-b').check();
	await expect(board(page, 'map').locator('[data-removal-note]')).toHaveText('짝인 4번의 「나」 버전은 그 슬라이드에 남길 버전이라 함께 고를 수 없습니다. 삭제하면 짝이 풀립니다.');
	await button(page, '모두 해제').click();

	// 버전 하나의 메뉴에서도 짝에 생기는 일을 적는다
	await view(page, '나란히').click();
	await button(page, '나 메뉴').click();
	await expect(page.getByRole('menuitem').last()).toHaveText(/^이 버전 삭제\s+4번의 「나」 버전과 짝이 풀립니다$/, { useInnerText: true });
	await page.keyboard.press('Escape');
	await button(page, '가 메뉴').click();
	await expect(page.getByRole('menuitem').last()).toHaveText(/^나\s+4번도 함께 바뀝니다\s+4번의 「가」 버전과 짝이 풀립니다$/, { useInnerText: true });
	await page.keyboard.press('Escape');

	await page.setViewportSize({ width: 390, height: 844 });
	await openAll(page, site.url, 'look/versions?view=all&segment=first');
	await board(page, 'n3').scrollIntoViewIfNeeded();
	await expect(page).not.toHaveURL(/segment=first/);
	await mark(page, 'u3').check();
	await expect(bar(page)).toBeInViewport({ ratio: 1 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
	for (const colorScheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme });
		expect((await axe(page)).filter(({ impact }) => impact === 'serious' || impact === 'critical'), colorScheme).toEqual([]);
	}
});

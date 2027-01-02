/** 버전 고르기 화면에서 버전을 견주고 고른다. 플레이어가 실제로 그린 글과 주소, 저장 요청과 저장된 원문을 함께 본다. */
import { expect, type Page } from '@playwright/test';
import { BEATS, button, deckOf, kept, lines, openEditor, restored, savedDeck, slide, staged, testWith, used, WAIT } from './take-fixture.ts';

/** 앞 슬라이드와 겹치며 들어온다. 그동안에도 키를 누를 수 있다 */
const FADE = { kind: 'fade', dur: 1500 };

const test = testWith((bare) => [
	deckOf('side', [
		slide('open', '여는 글'),
		slide('body', '둘째 모습', { beats: [{ at: 1 }], takes: [
			kept('one', '버전 1', '첫 모습', { beats: BEATS, why: '줄이 하나씩 는다' }), used('two', '버전 2'), kept('gone', '버전 3', '그릴 수 없는 글', { at: bare })
		] }),
		slide('between', '사이 글'),
		slide('tail', '맺는 글 가', { takes: [used('tail-a', '가'), kept('tail-b', '나', '맺는 글 나')] })
	]),
	deckOf('big', [
		slide('a', '앞 가', { beats: BEATS, takes: [used('a1', '가'), kept('a2', '나', '앞 나', { beats: BEATS })] }),
		slide('mid', '사이 글', { enter: FADE }),
		slide('b', '뒤 가', { beats: BEATS, enter: FADE, takes: [used('b1', '가'), kept('b2', '나', '뒤 나', { beats: BEATS })] }),
		slide('end', '맺는 글')
	]),
	deckOf('trial', [slide('body', '쓰는 글', { takes: [used('now', '버전 1'), kept('other', '버전 2', '다른 글')] })])
]);

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);

const film = (page: Page, id: string) => page.locator('[data-films] [data-film="' + id + '"]');
/** 그 버전의 플레이어가 그린 글 */
const drawn = (page: Page, id: string, ...expected: string[]) =>
	expect.poll(() => lines(film(page, id).locator('iframe[data-drawn]')), WAIT).toEqual(expected);
/** 하나만 보일 때 눈에 보이는 것이 그 글이다 */
async function seen(page: Page, ...expected: string[]) {
	const shown = page.locator('[data-films] [data-film]:visible');
	await expect(shown).toHaveCount(1);
	await expect.poll(() => lines(shown.locator('iframe[data-drawn]')), WAIT).toEqual(expected);
}
const mode = (page: Page, name: 'side' | 'big' | 'full') => expect(page.locator('[data-films]')).toHaveAttribute('data-films', name);
const current = (page: Page, id: string) => expect(page.locator('[data-take-row="' + id + '"]')).toHaveAttribute('aria-current', 'true');
const step = (page: Page, name: string) => page.getByRole('group', { name: '장면', exact: true }).getByRole('button', { name, exact: true });

/** 보낸 저장 요청을 센다 */
function saves(page: Page) {
	const seen = { count: 0 };
	page.on('request', (request) => { if (request.method() === 'PUT') seen.count++; });
	return seen;
}

test('나란히 보기는 버전마다 같은 단계를 함께 보이고, 고른 것을 쓰고 되돌리며, 위아래 키로 버전이 있는 슬라이드만 오간다', async ({ page, site }) => {
	const before = await site.raw('side');
	const sent = saves(page);
	await openEditor(page, site.url, 'side?segment=body');
	await page.getByRole('link', { name: '나란히 보기', exact: true }).click();
	await expect(page).toHaveURL(site.url + '/decks/side/versions?segment=body');
	await expect(page.locator('[data-take-chooser="side"]')).toBeVisible(WAIT);
	await mode(page, 'side');
	await expect(page.locator('[data-films] [data-film]')).toHaveCount(3);
	expect(await page.locator('[data-take-row]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-take-row')))).toEqual(['body', 'tail']);
	await current(page, 'body');
	await expect(film(page, 'one')).toContainText('줄이 하나씩 는다');
	await expect(film(page, 'two')).toContainText('쓰는 중');
	await expect(film(page, 'gone')).toContainText('지금 그릴 수 없습니다');
	await expect(film(page, 'gone').locator('[data-use]')).toBeDisabled();

	// 다 펼친 모습부터 보인다. 단계가 적은 버전은 마지막 단계에서 기다린다
	const [one, two] = [['첫 모습', '첫 줄', '둘째 줄'], ['둘째 모습', '첫 줄', '둘째 줄']];
	await drawn(page, 'one', ...one);
	await drawn(page, 'two', ...two);
	for (const [key, first, second] of [
		['ArrowLeft', one.slice(0, 2), two], ['ArrowLeft', one.slice(0, 1), two.slice(0, 1)], ['ArrowRight', one.slice(0, 2), two], ['ArrowRight', one, two]
	] as const) {
		await page.keyboard.press(key);
		await drawn(page, 'one', ...first);
		await drawn(page, 'two', ...second);
	}
	expect(sent.count).toBe(0);

	await film(page, 'one').locator('[data-use]').click();
	await expect(film(page, 'one')).toContainText('쓰는 중');
	await expect(film(page, 'two').locator('[data-use]')).toBeVisible();
	const deck = await savedDeck(page, () => site.raw('side'), before);
	expect(deck.segments.map(({ id }) => id)).toEqual(['open', 'body', 'between', 'tail']);
	expect(deck.segments[1]).toMatchObject({ props: { title: '첫 모습' }, takes: [{ id: 'one', use: true }, { id: 'two', props: { title: '둘째 모습' } }, { id: 'gone' }] });
	await button(page, '되돌리기').click();
	await expect(film(page, 'two')).toContainText('쓰는 중');
	await restored(page, site, 'side');

	await page.locator('[data-films]').click({ position: { x: 4, y: 4 } });
	await page.keyboard.press('ArrowDown');
	await current(page, 'tail');
	await expect(page).toHaveURL(/[?&]segment=tail(&|$)/);
	await drawn(page, 'tail-a', '맺는 글 가');
	await drawn(page, 'tail-b', '맺는 글 나');
	await page.keyboard.press('ArrowUp');
	await current(page, 'body');
	await drawn(page, 'one', ...one);

	// 폭이 휴대폰만 해도 가로로 넘치지 않고, 목록 대신 고르는 칸으로 옮긴다
	await page.setViewportSize({ width: 390, height: 844 });
	const wide = () => page.evaluate(() => [document.documentElement, ...document.querySelectorAll('[data-take-chooser], [data-films]')]
		.map((node) => node.scrollWidth - node.clientWidth));
	const slides = page.getByRole('combobox', { name: '슬라이드', exact: true });
	await expect(slides).toHaveValue('body');
	await expect.poll(wide).toEqual([0, 0, 0]);
	await slides.selectOption('tail');
	await drawn(page, 'tail-b', '맺는 글 나');
	await page.getByRole('radio', { name: '크게', exact: true }).click();
	await mode(page, 'big');
	await expect.poll(wide).toEqual([0, 0, 0]);
});

test('크게 보면서 넘겨 보는 동안에는 저장하지 않고 Enter 로 쓰며, 화면 가득 이어 넘기다 나오면 보던 슬라이드와 단계에 머문다', async ({ page, site }) => {
	const before = await site.raw('big');
	const sent = saves(page);
	await page.goto(site.url + '/decks/big/versions?segment=a');
	await drawn(page, 'a2', '앞 나', '첫 줄', '둘째 줄');
	await page.getByRole('radio', { name: '크게', exact: true }).click();
	await mode(page, 'big');
	await seen(page, '앞 가', '첫 줄', '둘째 줄');
	await page.keyboard.press('v');
	await seen(page, '앞 나', '첫 줄', '둘째 줄');
	await page.keyboard.press('ArrowLeft');
	await seen(page, '앞 나', '첫 줄');
	await page.keyboard.press('Shift+V');
	await seen(page, '앞 가', '첫 줄');
	await page.keyboard.press('v');
	await seen(page, '앞 나', '첫 줄');
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨');
	expect(sent.count).toBe(0);

	await page.keyboard.press('Enter');
	const used = await savedDeck(page, () => site.raw('big'), before);
	expect(used.segments.map(({ props }) => props.title)).toEqual(['앞 나', '사이 글', '뒤 가', '맺는 글']);
	expect(sent.count).toBe(1);
	await page.keyboard.press('ControlOrMeta+z');
	await seen(page, '앞 가', '첫 줄');
	await restored(page, site, 'big');

	await page.keyboard.press('f');
	await mode(page, 'full');
	await seen(page, '앞 가', '첫 줄');
	await page.keyboard.press('ArrowRight');
	await seen(page, '앞 가', '첫 줄', '둘째 줄');
	await page.keyboard.press('v');
	await seen(page, '앞 나', '첫 줄', '둘째 줄');
	// 다음 슬라이드가 들어오는 동안에 누른 키도 앞 슬라이드가 아니라 그 슬라이드의 것이다
	const count = sent.count;
	await page.keyboard.press('ArrowRight');
	await seen(page, '사이 글');
	await page.keyboard.press('Enter');
	await page.keyboard.press('ArrowRight');
	await seen(page, '뒤 가');
	await page.keyboard.press('v');
	await seen(page, '뒤 나');
	expect(sent.count).toBe(count);
	await page.keyboard.press('Enter');
	const next = await savedDeck(page, () => site.raw('big'), before);
	expect(next.segments.map(({ props }) => props.title)).toEqual(['앞 가', '사이 글', '뒤 나', '맺는 글']);
	await page.keyboard.press('ArrowRight');
	await seen(page, '뒤 나', '첫 줄');
	await page.keyboard.press('Escape');
	await mode(page, 'big');
	await current(page, 'b');
	await expect(step(page, '2')).toHaveAttribute('aria-pressed', 'true');
	await seen(page, '뒤 나', '첫 줄');

	await page.getByRole('link', { name: '덱 편집으로', exact: true }).click();
	await expect(page).toHaveURL(/\/decks\/big\/edit\?segment=b(&|$)/);
	await expect(page.locator('[data-segment-id="b"]')).toHaveAttribute('aria-current', 'true', WAIT);
	await staged(page, '뒤 나');
});

test('실험에서도 줄과 고르기 화면이 같고, 고른 것은 그 실험에만 저장된다', async ({ page, site }) => {
	const live = await site.raw('trial');
	const paper = await site.experiment('paper');
	await openEditor(page, site.url + '/w/paper', 'trial?segment=body');
	const list = page.getByRole('navigation', { name: '현재 경로' }).getByRole('link', { name: '덱 목록' });
	await expect(list).toHaveAttribute('href', '/w/paper/decks');
	await expect(page.locator('[data-takes="body"] [data-take]')).toHaveCount(2);
	await page.getByRole('link', { name: '나란히 보기', exact: true }).click();
	await expect(page).toHaveURL(site.url + '/w/paper/decks/trial/versions?segment=body');
	await expect(list).toHaveAttribute('href', '/w/paper/decks');
	await drawn(page, 'now', '쓰는 글');
	await drawn(page, 'other', '다른 글');
	await film(page, 'other').locator('[data-use]').click();
	const deck = await savedDeck(page, () => paper.raw('trial'), live);
	expect(deck.segments[0].props.title).toBe('다른 글');
	expect(await site.raw('trial')).toBe(live);
});

test('펼친 화면에서 크게 보기는 두 목록에 가리지 않고 회전 후에도 고른 버전을 보여 준다', async ({ page, site }) => {
	await page.setViewportSize({ width: 768, height: 960 });
	await page.goto(site.url + '/decks/big/versions?segment=a');
	await drawn(page, 'a2', '앞 나', '첫 줄', '둘째 줄');
	await page.getByRole('radio', { name: '크게', exact: true }).click();
	await seen(page, '앞 가', '첫 줄', '둘째 줄');
	for (const viewport of [{ width: 768, height: 960 }, { width: 852, height: 640 }]) {
		await page.setViewportSize(viewport);
		await expect(page.getByRole('combobox', { name: '슬라이드', exact: true })).toHaveValue('a');
		await expect.poll(() => film(page, 'a1').locator('iframe').evaluate((node) => node.getBoundingClientRect().width)).toBeGreaterThan(viewport.width * 0.7);
		await expect(film(page, 'a1').locator('[data-take-label]')).toBeInViewport({ ratio: 1 });
		await expect(film(page, 'a1').locator('iframe')).toBeInViewport({ ratio: 1 });
	}
	await page.setViewportSize({ width: 1280, height: 800 });
	await expect(page.locator('[data-take-row="a"]')).toBeVisible();
	await seen(page, '앞 가', '첫 줄', '둘째 줄');
});

test('편집기의 버전 고르기는 저장할 것이 없을 때 Enter로도 열린다', async ({ page, site }) => {
	await openEditor(page, site.url, 'trial?segment=body');
	const link = page.locator('[data-choose-takes]');
	await expect(link).toBeVisible(WAIT);
	await link.focus();
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(site.url + '/decks/trial/versions?segment=body');
	await expect(page.locator('[data-take-chooser="trial"]')).toBeVisible(WAIT);
});

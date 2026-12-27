/** 버전을 다루다 어긋나기 쉬운 자리를 본다. 아직 커밋하지 않은 장면, 쓰던 글, 받지 못했거나 늦게 온 그림, 되돌리기와 초점이다. */
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { sceneSvelte } from '../helpers/pinned.ts';
import {
	button, deckOf, kept, lines, openEditor, restored, row, savedDeck, slide, staged, take, testWith, used, WAIT
} from './take-fixture.ts';

/** 쓰는 버전과 그 글을 가진 남긴 버전. 슬라이드마다 버전의 id가 같다 */
const two = (title: string) => ({ takes: [used('now', '버전 1'), kept('other', '버전 2', title)] });
const typed = (now: boolean) => deckOf('typed', [
	slide('note', now ? '쓰는 글' : '다른 글', { notes: '적어 둔 노트', takes: now ?
		[used('now', '버전 1'), kept('other', '버전 2', '다른 글', { notes: '적어 둔 노트' })] :
		[kept('now', '버전 1', '쓰는 글', { notes: '적어 둔 노트' }), used('other', '버전 2')] })
]);

const test = testWith(() => [
	deckOf('late', [{ ...slide('a', '글'), scene: 'board' }]),
	typed(true),
	deckOf('lost', Array.from({ length: 8 }, (_, index) => slide('n' + (index + 1), index + 1 + '번째 글', index ? {} : two('첫째의 다른 글')))),
	deckOf('moved', [slide('a', '앞 글', two('앞의 다른 글')), slide('b', '뒤 글', two('뒤의 다른 글'))]),
	deckOf('solo', [slide('only', '쓰는 글', two('남긴 글')), slide('end', '맺는 글')])
], { board: sceneSvelte('첫 코드') });

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);

/** 목록과 줄과 고르기 화면이 청하는 그림의 주소 */
const PICTURE = /\/picture\?/;
const film = (page: Page, id: string) => page.locator('[data-films] [data-film="' + id + '"]');
const remove = (page: Page) => page.getByRole('menuitem', { name: '이 버전 삭제', exact: true });
const wanted = (route: Route) => new URL(route.request().url()).searchParams;

test('장면을 커밋하기 전에 연 화면에서 남긴 버전도 그때의 코드에 묶여, 장면을 또 고쳐도 같은 모습이다', async ({ page, site }) => {
	// 장면을 두 번 고쳐 세대를 세 번 짓는다
	test.slow();
	const before = await site.raw('late');
	await openEditor(page, site.url, 'late?segment=a');
	await staged(page, '첫 코드 글');
	await site.code('board', sceneSvelte('둘째 코드'));
	await staged(page, '둘째 코드 글');
	// 파일이 바뀌지 않는 커밋은 화면에 알려지지 않는다
	const commit = await site.commit('장면을 고친다');
	const keep = page.locator('[data-keep-look]');
	await expect(keep).toBeEnabled(WAIT);
	await keep.click();
	const deck = await savedDeck(page, () => site.raw('late'), before);
	expect(deck.segments[0].takes).toMatchObject([{ name: '버전 1', scene: 'board', at: commit }, { name: '버전 2', use: true }]);

	await site.code('board', sceneSvelte('셋째 코드'));
	await site.commit('장면을 또 고친다');
	await staged(page, '셋째 코드 글');
	const first = page.locator('[data-takes] [data-take]').first();
	await expect(first).toBeEnabled(WAIT);
	await first.click();
	const preview = page.locator('[data-take-preview] iframe[data-drawn]');
	await expect.poll(async () => (await lines(preview))[0], WAIT).toBe('둘째 코드 글');
	await button(page, '이걸로 쓰기').click();
	await expect(preview).toHaveCount(0);
	await staged(page, '둘째 코드 글');
});

test('노트를 쓰는 동안 다른 곳에서 버전을 바꿔 저장하면, 쓰던 글은 바뀐 버전에 들어가지 않고 따로 남는다', async ({ page, site }) => {
	await openEditor(page, site.url, 'typed?segment=note');
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	const field = page.getByRole('textbox', { name: '슬라이드 노트', exact: true });
	await field.fill('쓰던 노트');
	await site.save(typed(false));
	await expect(take(page, 'other')).toHaveAttribute('aria-pressed', 'true', WAIT);
	await expect(field).toHaveValue('적어 둔 노트');
	await expect(page.getByRole('textbox', { name: '저장하지 못한 슬라이드 노트', exact: true })).toHaveValue('쓰던 노트');
	expect(JSON.parse(await site.raw('typed'))).toEqual(typed(false));
});

test('받지 못한 그림은 다른 슬라이드를 골라도 되풀이해 청하지 않고, 누르거나 다시 이어지면 받는다', async ({ page, site }) => {
	const asked: string[] = [];
	await page.route(PICTURE, (route) => {
		const at = wanted(route);
		const id = at.get('segment') ?? '';
		if (!['n7', 'n8'].includes(id) && at.get('take') !== 'other') return route.continue();
		asked.push(id);
		return route.fulfill({ status: 503 });
	});
	await openEditor(page, site.url, 'lost?segment=n1');
	const phase = (id: string) => row(page, id).locator('[data-picture]');
	const strip = take(page, 'other').locator('[data-picture]');
	const failed = (at: Locator) => expect(at).toHaveAttribute('data-picture', 'failed', WAIT);
	const drawn = (at: Locator) => expect(at).toHaveAttribute('data-picture', 'drawn', WAIT);
	for (const at of [phase('n7'), phase('n8'), strip]) await failed(at);
	expect([...asked].sort()).toEqual(['n1', 'n7', 'n8']);
	for (const id of ['n2', 'n3', 'n1']) {
		await page.locator('[data-segment-id="' + id + '"]').click();
		await staged(page, id.slice(1) + '번째 글');
	}
	await failed(strip);
	expect(asked.filter((id) => id !== 'n1').sort()).toEqual(['n7', 'n8']);

	await page.unroute(PICTURE);
	const again = button(page, '그림 다시 받기');
	await again.click();
	await drawn(strip);
	await expect(again).toHaveCount(0);
	await failed(phase('n8'));
	await page.context().setOffline(true);
	await expect(page.locator('[data-save-banner]')).toContainText('연결 끊김');
	await page.context().setOffline(false);
	for (const id of ['n7', 'n8']) await drawn(phase(id));
});

test('그림이 늦게 와도 앞에 보던 슬라이드의 그림을 새 슬라이드의 버전에 두지 않는다', async ({ page, site }) => {
	const gate = Promise.withResolvers<void>();
	await page.route(PICTURE, async (route) => {
		if (wanted(route).get('segment') === 'b') await gate.promise;
		await route.continue();
	});
	await openEditor(page, site.url, 'moved?segment=a');
	const strip = take(page, 'other');
	await expect(strip.locator('[data-picture]')).toHaveAttribute('data-picture', 'drawn', WAIT);
	await page.locator('[data-segment-id="b"]').click();
	await expect(page.locator('[data-takes="b"]')).toBeVisible();
	await expect(strip.locator('[data-picture]')).toHaveAttribute('data-picture', 'waiting');
	await expect(strip.locator('img')).toHaveCount(0);

	await page.goto(site.url + '/decks/moved/versions?segment=a');
	const chosen = film(page, 'other').locator('[data-picture]');
	await expect(chosen).toHaveAttribute('data-picture', 'drawn', WAIT);
	await page.locator('[data-take-row="b"]').click();
	await expect(page.locator('[data-take-row="b"]')).toHaveAttribute('aria-current', 'true');
	await expect(chosen).toHaveAttribute('data-picture', 'waiting');
	await expect(chosen.locator('img')).toHaveCount(0);
	gate.resolve();
	await expect(chosen).toHaveAttribute('data-picture', 'drawn', WAIT);
});

test('키보드로 쓰거나 지운 뒤의 초점은 다음에 누를 자리로 가고, 남은 버전이 없어도 되돌리기가 듣는다', async ({ page, site }) => {
	const before = await site.raw('solo');
	await page.goto(site.url + '/decks/solo/versions?segment=only');
	await film(page, 'other').locator('[data-use]').press('Enter', WAIT);
	await expect(film(page, 'other')).toContainText('쓰는 중');
	await expect(button(page, '버전 2 메뉴')).toBeFocused();
	await savedDeck(page, () => site.raw('solo'), before);
	await page.keyboard.press('ControlOrMeta+z');
	await expect(film(page, 'now')).toContainText('쓰는 중');
	await restored(page, site, 'solo');

	// 앞에 고른 버전의 단추에 초점이 있어도 Enter는 V로 넘겨 보고 있는 버전을 쓴다
	await page.getByRole('radio', { name: '크게', exact: true }).click();
	await page.locator('[data-look="now"]').press('Enter');
	await page.keyboard.press('v');
	await expect(page.locator('[data-look="other"]')).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Enter');
	expect((await savedDeck(page, () => site.raw('solo'), before)).segments[0].props.title).toBe('남긴 글');
	await page.keyboard.press('ControlOrMeta+z');
	await restored(page, site, 'solo');

	await page.getByRole('radio', { name: '나란히', exact: true }).click();
	await button(page, '버전 2 메뉴').press('Enter');
	await remove(page).press('Enter');
	await expect(page.getByText('버전이 있는 슬라이드가 없습니다.')).toBeVisible();
	expect((await savedDeck(page, () => site.raw('solo'), before)).segments[0].takes).toBeUndefined();
	await page.keyboard.press('ControlOrMeta+z');
	await expect(film(page, 'other')).toBeVisible();
	await restored(page, site, 'solo');

	await openEditor(page, site.url, 'solo?segment=only');
	await button(page, '버전 2 메뉴').press('Enter');
	await remove(page).press('Enter');
	await expect(page.locator('[data-keep-look]')).toBeFocused();
	await page.keyboard.press('ControlOrMeta+z');
	await expect(take(page, 'other')).toBeVisible();
	await restored(page, site, 'solo');
});

test('화면 가득 보다가 저장하지 못하면 그 자리에서 알리고, 저장 키를 누르면 다시 저장한다', async ({ page, site }) => {
	const before = await site.raw('solo');
	let broken = true;
	await page.route('**/api/decks/solo', (route) => broken && route.request().method() === 'PUT' ? route.abort() : route.continue());
	await page.goto(site.url + '/decks/solo/versions?segment=only&view=big');
	await expect(film(page, 'now').locator('iframe[data-drawn]')).toBeVisible(WAIT);
	await page.keyboard.press('f');
	await page.keyboard.press('v');
	await page.keyboard.press('Enter');
	const bar = page.locator('[data-films]').getByRole('status');
	await expect(bar).toContainText('저장 못 함', WAIT);
	expect(await site.raw('solo')).toBe(before);
	broken = false;
	await page.keyboard.press('ControlOrMeta+s');
	expect((await savedDeck(page, () => site.raw('solo'), before)).segments[0].props.title).toBe('남긴 글');
	// 손을 멈추면 줄이 숨는다
	await page.mouse.move(600, 400);
	await page.mouse.move(700, 450);
	await expect(bar).toContainText('쓰는 중');
	await expect(bar).not.toContainText('저장 못 함');
	await page.keyboard.press('Escape');
	await page.keyboard.press('ControlOrMeta+z');
	await restored(page, site, 'solo');
});

/** 최종본을 화면에서 보관하고, 목록에서 이름을 바꾸고, 지우고 되돌리고, 새 덱으로 만든다. 첫 시험만 실제 허브가 굽고 저장한다. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page, type Request, type Route } from '@playwright/test';
import type { FinalRow } from '../../src/slices/deck-catalog/final.wire.ts';
import { ready } from '../helpers/baked-deck.ts';
import { deckMenu, pressDeckMenu } from '../helpers/deck-menu.ts';
import { axe, hydrated, hydratedNarrow } from '../helpers/hub-screen.ts';
import { drawn } from '../helpers/hub-editing.ts';
import { deck, DECK, ORIGINAL_TITLE, test } from '../helpers/working-copy-e2e.ts';

const WAIT = { timeout: 45_000 };
const NAME = '봄 학회 발표';
const dialog = (page: Page) => page.getByRole('dialog');
const nameField = (page: Page) => dialog(page).getByRole('textbox', { name: '이름', exact: true });
const titleField = (page: Page) => page.getByRole('textbox', { name: '제목', exact: true });
const press = (within: Page | Locator, name: string) => within.getByRole('button', { name, exact: true }).click();
const cards = (page: Page) => page.getByTestId('final-card');
const cardNames = (page: Page) => cards(page).getByRole('heading');

/** 최종본의 메뉴를 열어 하나를 고른다 */
async function pick(page: Page, name: string, item: string) {
	await pressDeckMenu(page, name);
	await page.getByRole('menuitem', { name: item, exact: true }).press('Enter');
}

/** 최종본 목록을 몇 번 읽었는지 센다 */
function listReads(page: Page) {
	const reads: string[] = [];
	page.on('request', (request) => { if (new URL(request.url()).pathname === '/finals.json') reads.push(request.url()); });
	return reads;
}

test('고친 직후에 보관한 최종본이 목록에 서고, 이름을 바꾸고, 지우고 되돌리고, 새 덱이 되고, 원래 덱을 지워도 남는다', async ({ page, site }) => {
	test.setTimeout(240_000);
	await site.start(120_000, { bake: true });
	await page.goto(site.url + '/decks/' + DECK + '/edit');
	await hydrated(page);
	await drawn(page, 'card');

	// 저장을 기다리지 않고 바로 보관해도 방금 고친 글이 담긴다
	await titleField(page).fill('고친 직후의 제목');
	await page.locator('[data-keep-final]').click();
	await expect(dialog(page)).toContainText('최종본으로 보관');
	await expect(nameField(page)).toHaveValue(/^\d+월 \d+일$/);
	await nameField(page).fill(NAME);
	await press(dialog(page), '보관');
	const kept = dialog(page).locator('[data-final-kept]');
	await expect(kept).toBeVisible({ timeout: 120_000 });
	await expect(kept).toContainText(NAME);
	await expect(kept).toContainText('슬라이드 1장 · 장면 1개');
	const id = await kept.getAttribute('data-final-kept');
	const address = site.url + '/finals/' + id;
	const [talk] = await Promise.all([page.waitForEvent('popup'), dialog(page).getByRole('link', { name: NAME + ' 발표 (새 탭)' }).click()]);
	await ready(talk);
	expect(talk.url()).toContain(address);
	await expect(talk.locator('.ph-stage:not([inert])').getByRole('heading')).toHaveText('고친 직후의 제목');
	await talk.close();
	const file = async () => createHash('sha256').update(Buffer.from(await (await fetch(address)).arrayBuffer())).digest('hex');
	const html = await file();
	const [download] = await Promise.all([page.waitForEvent('download'), dialog(page).getByRole('link', { name: '내려받기' }).click()]);
	expect(download.suggestedFilename().normalize('NFC')).toBe(NAME + '.html');
	expect(createHash('sha256').update(await readFile(await download.path())).digest('hex')).toBe(html);

	const reads = listReads(page);
	await dialog(page).getByRole('link', { name: '최종본 목록' }).click();
	await expect(cardNames(page)).toHaveText([NAME], WAIT);
	await expect(page.getByTestId('final-count')).toHaveText('최종본 1개');
	await expect(cards(page).locator('[data-final-picture=drawn] img')).toBeVisible();
	await expect(cards(page).getByRole('link', { name: ORIGINAL_TITLE, exact: true })).toHaveAttribute('href', '/decks/' + DECK + '/edit');
	// 목록이 저 혼자 다시 읽기를 되풀이하지 않는다
	await page.waitForTimeout(1_000);
	expect(reads.length).toBe(1);

	await pick(page, NAME, '이름 바꾸기…');
	await expect(nameField(page)).toHaveValue(NAME);
	await nameField(page).fill('봄 학회 (고친 판)');
	await press(dialog(page), '바꾸기');
	await expect(dialog(page)).toHaveCount(0);
	await expect(cardNames(page)).toHaveText(['봄 학회 (고친 판)']);
	await expect(deckMenu(page, '봄 학회 (고친 판)')).toBeFocused();
	// 이름만 바뀌고 보관한 화면은 그대로다
	expect(await file()).toBe(html);

	await pick(page, '봄 학회 (고친 판)', '삭제');
	await expect(page.getByTestId('final-list-empty')).toBeVisible();
	await expect.poll(async () => (await fetch(address)).status, WAIT).toBe(404);
	await press(page, '되돌리기');
	await expect(cardNames(page)).toHaveText(['봄 학회 (고친 판)'], WAIT);
	expect(await file()).toBe(html);

	// 보관한 뒤에 고친 글은 최종본으로 만든 덱에 들지 않는다
	await pick(page, '봄 학회 (고친 판)', '새 덱으로 만들기…');
	await expect(dialog(page).getByRole('textbox', { name: '제목' })).toHaveValue('봄 학회 (고친 판)');
	await dialog(page).getByRole('button', { name: /^주소 편집/ }).click({ timeout: 10_000 });
	await dialog(page).getByRole('textbox', { name: '덱 id' }).fill('second-talk');
	await press(dialog(page), '만들기');
	await page.waitForURL('**/decks/second-talk/edit', WAIT);
	await drawn(page, 'card');
	await expect(titleField(page)).toHaveValue('고친 직후의 제목');

	// 원래 덱을 다른 곳에서 지우면 열어 둔 목록이 알아서 그렇게 적는다
	await page.goto(site.url + '/decks/finals');
	await expect(cardNames(page)).toHaveText(['봄 학회 (고친 판)'], WAIT);
	const { headers } = await fetch(site.url + '/api/decks/' + DECK, { method: 'HEAD' });
	const removed = await fetch(site.url + '/api/decks/' + DECK, {
		method: 'DELETE', headers: { origin: site.url, 'content-type': 'application/octet-stream', 'if-match': headers.get('etag') ?? '' }
	});
	expect(removed.status).toBe(200);
	await expect(cards(page)).toContainText('(삭제한 덱)', WAIT);
	expect(await file()).toBe(html);
});

// ---------- 정한 답으로 보는 화면 ----------

const row = (id: number, name: string, more: Partial<FinalRow> = {}): FinalRow => ({
	id: '2026-03-0' + id + '-0000000' + id, name, made: '2026-03-0' + id + 'T05:12:00.000Z', deck: { id: 'demo', title: '작은 규칙이 만드는 무늬', exists: true },
	slides: 12, stops: 31, size: 6_214_000, cover: false, etag: '"' + String(id).repeat(64) + '"', ...more
});
const FINALS = [
	row(3, '봄 학회'), row(2, '연구실 발표', { size: 812_000 }), row(1, '처음 발표', { deck: { id: 'gone-deck', title: '없는 덱', exists: false } })
];
const answer = (page: Page, finals: FinalRow[], { writable = true, unreadable = [] as { id: string; message: string }[] } = {}) =>
	page.route('**/finals.json', (route) => route.fulfill({ json: { writable, finals, unreadable } }));

/** 쓰기를 여는 판정만 바꾼다. 덱과 그림은 공유 서버의 것이다 */
const editable = (page: Page, writable: '0' | '1') => page.route('**/api/decks/demo', async (route) => {
	const response = await route.fetch();
	await route.fulfill({ response, headers: { ...response.headers(), 'x-deck-writable': writable } });
});

/** 보관 요청에 차례로 답하고, 받은 본문을 모은다 */
async function keeping(page: Page, answers: ((route: Route) => Promise<void>)[]) {
	const asked: ReturnType<Request['postDataJSON']>[] = [];
	await page.route('**/api/finals', async (route) => {
		asked.push(route.request().postDataJSON());
		const next = answers[asked.length - 1];
		if (!next) throw new Error('기다리지 않은 보관 요청이다');
		await next(route);
	});
	return asked;
}
const say = (status: number, json: object) => (route: Route) => route.fulfill({ status, json });

test('검사가 끝나기를 기다렸다가 보관하고, 다르게 그려진 자리가 있으면 알린 바로 그 파일만 그대로 보관한다', async ({ page }) => {
	await editable(page, '1');
	await answer(page, FINALS);
	const message = '2번째 단계가 발표 화면과 다르게 그려졌습니다.';
	const later = '3번째 단계가 발표 화면과 다르게 그려졌습니다.';
	const [first, second] = ['a'.repeat(64), 'b'.repeat(64)];
	const asked = await keeping(page, [
		say(202, { state: 'checking' }), say(409, { state: 'refused', code: 'differs', message, stops: [2], sha256: first }),
		say(409, { state: 'refused', code: 'differs', message: later, stops: [3], sha256: second }), say(201, { state: 'kept', final: row(4, NAME) })
	]);
	await page.goto('/decks/demo/edit');
	await hydrated(page);
	const open = page.locator('[data-keep-final]');
	await open.click();
	// 이 덱의 최종본만 보인다
	await expect(dialog(page).locator('[data-final-row]')).toHaveCount(2);
	await nameField(page).fill(NAME);
	await nameField(page).press('Enter');
	await expect(dialog(page).getByRole('status')).toHaveText('마지막으로 고친 모습을 검사한 뒤 보관합니다.');
	await expect(dialog(page).getByRole('button', { name: '보관 중' })).toBeDisabled();
	await expect(dialog(page).getByRole('alert')).toHaveText(message);
	await press(dialog(page), '그대로 보관');
	// 그사이 다시 구워졌으면 받아들인 것과 다른 파일이라 새 까닭을 묻는다
	await expect(dialog(page).getByRole('alert')).toHaveText(later);
	await press(dialog(page), '그대로 보관');
	await expect(dialog(page)).toContainText('최종본으로 보관했습니다');
	const { deck, etag, name } = asked[0];
	expect({ deck, name }).toEqual({ deck: 'demo', name: NAME });
	expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
	expect(asked).toEqual([asked[0], asked[0], { ...asked[0], anyway: first }, { ...asked[0], anyway: second }]);
	await press(dialog(page), '닫기');
	await expect(open).toBeFocused();
});

test('보관할 수 없는 까닭은 그대로 보관하게 두지 않고, 창을 닫으면 더 묻지 않는다', async ({ page }) => {
	await editable(page, '1');
	await answer(page, []);
	const message = '첫 단계를 그리지 못해 보관할 수 없습니다.';
	const asked = await keeping(page, [
		say(409, { state: 'refused', code: 'failed', message }), say(503, { message: '저장소를 읽지 못했습니다.' }), say(202, { state: 'checking' })
	]);
	await page.goto('/decks/demo/edit');
	await hydrated(page);
	await page.locator('[data-keep-final]').click();
	await expect(dialog(page).getByRole('region', { name: '이 덱의 최종본' })).toHaveCount(0);
	await press(dialog(page), '보관');
	await expect(dialog(page).getByRole('alert')).toHaveText(message);
	await expect(dialog(page).getByRole('button', { name: '그대로 보관' })).toHaveCount(0);
	// 보관됐을 수도 있는 답은 목록에서 확인하게 한다
	await press(dialog(page), '보관');
	await expect(dialog(page).getByRole('alert')).toHaveText('보관했는지 확인하지 못했습니다. 최종본 목록을 확인해 주세요.');
	await press(dialog(page), '보관');
	await expect(dialog(page).getByRole('status')).toContainText('검사한 뒤 보관합니다');
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);
	await page.waitForTimeout(2_000);
	expect(asked.length).toBe(3);
});

test('이름 바꾸기는 한글을 조합하는 동안의 Enter 로 보내지 않는다', async ({ page }) => {
	await answer(page, FINALS);
	const asked: string[] = [];
	await page.route('**/api/finals/*', (route) => {
		asked.push(route.request().postDataJSON().name);
		return route.fulfill({ json: { final: row(3, '봄 학회 발표') } });
	});
	await page.goto('/decks/finals');
	await hydrated(page);
	await pick(page, '봄 학회', '이름 바꾸기…');
	await nameField(page).fill('봄 학회 발ㅍ');
	await nameField(page).dispatchEvent('compositionstart');
	await nameField(page).press('Enter');
	await page.waitForTimeout(300);
	expect(asked).toEqual([]);
	await expect(nameField(page)).toBeEnabled();
	await nameField(page).fill('봄 학회 발표');
	await nameField(page).dispatchEvent('compositionend');
	await nameField(page).press('Enter');
	await expect(dialog(page)).toHaveCount(0);
	expect(asked).toEqual(['봄 학회 발표']);
	await expect(cardNames(page).first()).toHaveText('봄 학회 발표');
});

test('알림 연결이 끊겼다 다시 붙으면 덱 목록의 최종본 수를 한 번 다시 센다', async ({ page }) => {
	let finals = [row(1, '처음')];
	const reads: number[] = [];
	const revision = () => 'finals-' + finals.length;
	await page.route('**/finals.json', (route) => {
		reads.push(finals.length);
		return route.fulfill({ json: { writable: true, finals, unreadable: [] }, headers: { 'X-Hub-Event-Revision': revision() } });
	});
	let connections = 0;
	const back = Promise.withResolvers<void>();
	await page.route('**/events', async (route) => {
		connections += 1;
		const turn = connections;
		// 첫 연결은 인사만 하고 끊긴다. 둘째는 시험이 풀어 줄 때 붙고, 그 뒤는 붙지 않는다
		if (turn > 2) return;
		if (turn === 2) await back.promise;
		await route.fulfill({
			contentType: 'text/event-stream', headers: { 'cache-control': 'no-store' },
			body: `retry: 300\nid: greeting:${revision()}\nevent: subscribed\ndata: {}\n\n`
		}).catch(() => {});
	});
	await page.goto('/decks');
	const count = page.locator('[data-testid="deck-card"][data-deck-id="demo"]').getByTestId('deck-finals');
	await expect(count).toHaveText('최종본 1개', WAIT);
	await expect.poll(() => connections).toBe(2);
	expect(reads).toEqual([1]);
	finals = [row(3, '셋째'), row(2, '둘째'), row(1, '처음')];
	back.resolve();
	await expect(count).toHaveText('최종본 3개', { timeout: 10_000 });
	await page.waitForTimeout(500);
	expect(reads).toEqual([1, 3]);
});

test('덱 목록에서 연 보관 창은 누를 때마다 목록의 지금 판을 보내고, 덱이 사라졌으면 그렇게 말한다', async ({ page, site }) => {
	test.setTimeout(120_000);
	await site.start(120_000);
	const asked = await keeping(page, [say(412, {}), say(412, {})]);
	await page.goto(site.url + '/decks');
	const card = page.locator('[data-testid="deck-card"][data-deck-id="' + DECK + '"]');
	await pressDeckMenu(card, ORIGINAL_TITLE);
	await page.getByRole('menuitem', { name: /최종본으로 보관/ }).press('Enter');
	await press(dialog(page), '보관');
	await expect(dialog(page).getByRole('alert')).toHaveText('그사이 덱이 바뀌어 보관하지 않았습니다. 다시 보관해 주세요.');

	const address = site.url + '/api/decks/' + DECK;
	const send = async (method: string, type: string, body?: string) => {
		const { headers } = await fetch(address, { method: 'HEAD' });
		return fetch(address, { method, body, headers: { origin: site.url, 'content-type': type, 'if-match': headers.get('etag') ?? '' } });
	};
	const saved = await send('PUT', 'application/json', deck('다른 탭에서 고친 제목'));
	expect(saved.status).toBe(204);
	await expect(card).toContainText('다른 탭에서 고친 제목', WAIT);
	await press(dialog(page), '보관');
	await expect.poll(() => asked.length).toBe(2);
	expect(asked[1].etag).toBe(saved.headers.get('etag'));
	expect(asked[0].etag).not.toBe(asked[1].etag);

	expect((await send('DELETE', 'application/octet-stream')).status).toBe(200);
	await expect(card).toHaveCount(0, WAIT);
	await press(dialog(page), '보관');
	await expect(dialog(page).getByRole('alert')).toHaveText('덱 목록에 이 덱이 없어 보관하지 않았습니다. 다른 곳에서 삭제했는지 확인해 주세요.');
	expect(asked.length).toBe(2);
});

test('보관을 보낸 뒤에 창을 닫으면 보관됐을 수 있다고 알리고, 보내기 전에 닫으면 알리지 않는다', async ({ page }) => {
	await editable(page, '1');
	await answer(page, [1, 2, 3, 4].map((n) => row(n, '발표 ' + n)));
	const asked = await keeping(page, [async () => {}]);
	await page.goto('/decks/demo/edit');
	await hydrated(page);
	await page.locator('[data-keep-final]').click();
	await expect(dialog(page).getByRole('link', { name: '모두 보기' })).toHaveAttribute('href', '/decks/finals?q=%22demo%22');
	await press(dialog(page), '취소');
	await expect(dialog(page)).toHaveCount(0);
	const notice = page.locator('[data-sonner-toast]');
	await page.waitForTimeout(500);
	await expect(notice).toHaveCount(0);

	await page.locator('[data-keep-final]').click();
	await press(dialog(page), '보관');
	await expect.poll(() => asked.length).toBe(1);
	await press(dialog(page), '취소');
	await expect(dialog(page)).toHaveCount(0);
	await expect(notice).toContainText('보관을 멈췄습니다. 그 전에 저장됐으면 최종본 목록에 있습니다.');
	await press(notice, '최종본 목록');
	await expect(page).toHaveURL(/\/decks\/finals$/);
	await expect(cards(page)).toHaveCount(4, WAIT);
	expect(asked.length).toBe(1);
});

for (const [screen, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['휴대폰', { width: 390, height: 844 }]] as const) {
	test(`보관 창의 단추는 파일 크기와 최종본 목록이 늦게 와도 제자리에 있다(${screen})`, async ({ page }) => {
		await page.setViewportSize(viewport);
		await editable(page, '1');
		const size = Promise.withResolvers<void>();
		await page.route('**/decks/demo/offline', async (route) => {
			await size.promise;
			await route.fulfill({ status: 200, headers: { 'content-length': '70000000' } });
		});
		const late = Promise.withResolvers<void>();
		await page.route('**/finals.json', async (route) => {
			await late.promise;
			await route.fulfill({ json: { writable: true, finals: [1, 2, 3, 4].map((n) => row(n, '발표 ' + n)), unreadable: [] } });
		});
		await page.goto('/decks/demo/edit');
		await (viewport.width === 390 ? hydratedNarrow(page) : hydrated(page));
		await page.locator('[data-keep-final]').click();
		const cancel = dialog(page).getByRole('button', { name: '취소', exact: true });
		const keep = dialog(page).getByRole('button', { name: '보관', exact: true });
		await expect(cancel).toBeVisible();
		await dialog(page).evaluate((box) => Promise.all(box.getAnimations().map((motion) => motion.finished)));
		const positions = () => Promise.all([cancel.boundingBox(), keep.boundingBox()]);
		const before = await positions();
		size.resolve();
		await expect(dialog(page)).toContainText('현재 준비된 파일 · 70.0MB · 한도를 초과했습니다.');
		expect(await positions()).toEqual(before);
		late.resolve();
		await expect(dialog(page).locator('[data-final-row]')).toHaveCount(3);
		// 누르는 도중에 단추가 옮겨 가면 뗀 자리가 창의 여백이라 창이 닫히지 않는다
		expect(await positions()).toEqual(before);
		const box = await dialog(page).boundingBox();
		expect((box?.y ?? 0) + (box?.height ?? Infinity)).toBeLessThanOrEqual(viewport.height);
		await cancel.click();
		await expect(dialog(page)).toHaveCount(0);
	});
}

for (const [screen, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['휴대폰', { width: 390, height: 844 }]] as const) {
	test(`보관하는 동안에도, 이유를 읽고 다시 보관할 때도 「취소」는 제자리에 있다(${screen})`, async ({ page }) => {
		await page.setViewportSize(viewport);
		await editable(page, '1');
		await answer(page, FINALS);
		const [first, second, third] = [Promise.withResolvers<void>(), Promise.withResolvers<void>(), Promise.withResolvers<void>()];
		const message = '2번째 단계가 발표 화면과 다르게 그려졌습니다.';
		await keeping(page, [
			async (route) => { await first.promise; await say(202, { state: 'checking' })(route); },
			async (route) => { await second.promise; await say(409, { state: 'refused', code: 'differs', message, stops: [2], sha256: 'a'.repeat(64) })(route); },
			async (route) => { await third.promise; await say(201, { state: 'kept', final: row(4, NAME) })(route); }
		]);
		await page.goto('/decks/demo/edit');
		await (viewport.width === 390 ? hydratedNarrow(page) : hydrated(page));
		await page.locator('[data-keep-final]').click();
		await expect(dialog(page).locator('[data-final-row]')).toHaveCount(2);
		await dialog(page).evaluate((box) => Promise.all(box.getAnimations().map((motion) => motion.finished)));
		const cancel = dialog(page).getByRole('button', { name: '취소', exact: true });
		const before = await cancel.boundingBox();
		await press(dialog(page), '보관');
		const status = dialog(page).getByRole('status');
		await expect(status).toHaveText('보관하는 중입니다.');
		expect(await cancel.boundingBox()).toEqual(before);
		first.resolve();
		await expect(status).toHaveText('마지막으로 고친 모습을 검사한 뒤 보관합니다.');
		expect(await cancel.boundingBox()).toEqual(before);
		second.resolve();
		await expect(dialog(page).getByRole('alert')).toHaveText(message);
		const refused = await cancel.boundingBox();
		await press(dialog(page), '그대로 보관');
		await expect(status).toHaveText('보관하는 중입니다.');
		await expect(dialog(page).getByRole('alert')).toHaveCount(0);
		expect(await cancel.boundingBox()).toEqual(refused);
		third.resolve();
		await expect(dialog(page).locator('[data-final-kept]')).toBeVisible();
	});
}

test('화면이 낮아도 보관을 마친 창의 단추는 모두 보인다', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 500 });
	await editable(page, '1');
	await answer(page, FINALS);
	await keeping(page, [say(201, { state: 'kept', final: row(4, NAME) })]);
	await page.goto('/decks/demo/edit');
	await hydrated(page);
	await page.locator('[data-keep-final]').click();
	await press(dialog(page), '보관');
	await expect(dialog(page).locator('[data-final-kept]')).toBeVisible();
	const buttons = dialog(page).locator('[data-slot="dialog-footer"] [data-slot="button"]');
	await expect(buttons).toHaveText(['최종본 목록', '닫기', '내려받기', '발표']);
	for (const button of await buttons.all()) await expect(button).toBeInViewport({ ratio: 1 });
});

test('쓸 수 없는 허브에서는 보관과 고치기가 잠기고 발표와 내려받기는 된다', async ({ page }) => {
	await editable(page, '0');
	await answer(page, FINALS, { writable: false });
	await page.goto('/decks/demo/edit');
	await hydrated(page);
	await expect(page.locator('[data-inspector]').getByText('읽기 전용', { exact: true })).toBeVisible(WAIT);
	await expect(page.locator('[data-keep-final]')).toBeDisabled();

	await page.goto('/decks/finals');
	await expect(cards(page)).toHaveCount(3, WAIT);
	await pressDeckMenu(page, '봄 학회');
	for (const name of ['새 덱으로 만들기…', '이름 바꾸기…', '삭제']) {
		await expect(page.getByRole('menuitem', { name, exact: true })).toHaveAttribute('aria-disabled', 'true');
	}
	await expect(page.getByRole('menuitem', { name: /^내려받기/ })).toHaveAttribute('href', '/finals/' + FINALS[0]?.id + '?download');
	await expect(page.getByRole('menuitem', { name: '발표자 노트 빼고 내려받기' })).toHaveAttribute('href', '/finals/' + FINALS[0]?.id + '?download&notes=off');
	await page.keyboard.press('Escape');
	await expect(page.getByRole('link', { name: '봄 학회 발표 (새 탭)' })).toHaveAttribute('href', '/finals/' + FINALS[0]?.id);
});

test('덱 목록의 최종본 수를 누르면 그 덱의 것만 걸러 보이고, 지운 덱과 읽지 못한 것도 목록에 남는다', async ({ page }) => {
	// id 가 이 덱의 것으로 시작하거나 이름에 그 글이 든 다른 덱의 최종본은 세지도 보이지도 않는다
	const copied = row(4, 'demo 연습', { deck: { id: 'demo-copy', title: 'demo 사본', exists: false } });
	await answer(page, [copied, ...FINALS], { unreadable: [{ id: '2026-02-01-0000000a', message: '보관한 파일이 기록과 다릅니다.' }] });
	await page.goto('/decks');
	const demo = page.locator('[data-testid="deck-card"][data-deck-id="demo"]');
	await expect(demo.getByTestId('deck-finals')).toHaveText('최종본 2개', WAIT);
	await expect(page.getByTestId('deck-finals')).toHaveCount(1);
	await demo.getByTestId('deck-finals').click();
	await expect(cardNames(page)).toHaveText(['봄 학회', '연구실 발표'], WAIT);
	await expect(page.getByTestId('final-count')).toHaveText('4개 가운데 2개');

	const filter = page.getByRole('searchbox', { name: '최종본 검색' });
	await expect(filter).toHaveValue('"demo"');
	await filter.fill('demo');
	await expect(cards(page)).toHaveCount(3);
	await filter.fill('없는 이름');
	await expect(page.getByTestId('final-list-no-match')).toBeVisible();
	await filter.fill('');
	await expect(cards(page)).toHaveCount(5);
	const gone = cards(page).filter({ hasText: '처음 발표' });
	await expect(gone).toContainText('(삭제한 덱)');
	await expect(gone.getByRole('link', { name: '없는 덱' })).toHaveCount(0);
	const broken = page.locator('[data-final-id][data-unreadable]');
	await expect(broken).toContainText('보관한 파일이 기록과 다릅니다.');
	await expect(broken.getByRole('link')).toHaveCount(0);

	await page.getByRole('navigation', { name: '덱 보기 방식' }).getByRole('link', { name: '덱 보기', exact: true }).click();
	await expect(demo).toBeVisible(WAIT);
});

for (const scheme of ['light', 'dark'] as const) {
	test.describe(scheme === 'light' ? '밝은 화면' : '어두운 화면', () => {
		test.use({ colorScheme: scheme });

		test('최종본 목록과 메뉴, 보관 창과 마친 창에 axe serious·critical 이 없고 390px 폭에서 넘치지 않는다', async ({ page }) => {
			test.setTimeout(120_000);
			await editable(page, '1');
			await answer(page, FINALS, { unreadable: [{ id: '2026-02-01-0000000a', message: '보관한 파일이 기록과 다릅니다.' }] });
			await keeping(page, [say(409, { state: 'refused', code: 'placeholder', message: '자리표시로 남은 매체가 있습니다.', stops: [2], sha256: 'a'.repeat(64) }), say(201, { state: 'kept', final: row(4, NAME) })]);
			const clean = async (name: string) => {
				const serious = (await axe(page)).filter(({ impact }) => impact === 'serious' || impact === 'critical')
					.flatMap(({ id, nodes }) => nodes.map(({ target }) => id + ': ' + target.map(String).join(' ')));
				expect.soft(serious, name).toEqual([]);
				const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
				expect.soft(over, name + '의 가로 넘침').toBeLessThanOrEqual(0);
			};
			for (const width of [1440, 390]) {
				await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
				await page.goto('/decks/finals');
				await (width === 390 ? hydratedNarrow(page) : hydrated(page));
				await expect(cards(page)).toHaveCount(4, WAIT);
				await clean('목록 ' + width);
				await pressDeckMenu(page, '봄 학회');
				await clean('메뉴 ' + width);
				await page.keyboard.press('Escape');
			}
			await page.goto('/decks/demo/edit');
			await hydratedNarrow(page);
			await page.locator('[data-keep-final]').click();
			await expect(dialog(page).locator('[data-final-row]')).toHaveCount(2);
			await clean('보관 창');
			await press(dialog(page), '보관');
			await expect(dialog(page).getByRole('alert')).toBeVisible();
			await clean('까닭을 보인 창');
			await press(dialog(page), '그대로 보관');
			await expect(dialog(page).locator('[data-final-kept]')).toBeVisible();
			await clean('마친 창');
		});
	});
}

/** 발표 화면에서 보던 그림을 가리켜 요청하고, 고친 내용을 보던 자리에서 이어 보기까지를 실제 브라우저와 허브로 본다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { axe } from '../helpers/hub-screen.ts';
import { test } from '../helpers/request-pins.ts';

test.use({ viewport: { width: 1440, height: 900 } });
// 라이브가 바뀔 때마다 허브가 그 판을 빌드한다.
test.describe.configure({ timeout: 180_000 });

/** 라이브 저장이나 빌드가 끝나 화면이 바뀔 때까지 기다리는 시간 */
const SAVED = { timeout: 90_000 };
const field = (page: Page) => page.getByRole('textbox', { name: '요청 내용' });
const status = (page: Page) => page.locator('.ph-request-status');
const title = (page: Page) => page.locator('.ph-stage:not([inert]) h2, .ph-stage:not([inert]) h1').first();

/** 예제 덱의 그 자리를 열고 그림이 설 때까지 기다린다. 자리 2 는 첫 구간의 진행도 0.4 인 멈춤점이다 */
async function open(page: Page, site: string, at: number, deck = 'demo'): Promise<void> {
	await page.goto(`${site}/decks/${deck}/present#s=0123456789abcdef0123456789abcdef&at=${at}`);
	await page.evaluate(() => window.__deck.ready());
}

/** 제목 한가운데의 화면 좌표 */
async function middle(page: Page): Promise<[number, number]> {
	const box = await title(page).boundingBox();
	if (box === null) throw new Error('제목이 없다');
	return [box.x + Math.min(box.width, 200) / 2, box.y + box.height / 2];
}

test('실험의 발표 화면에서 가리켜 남긴 요청을 기다리던 에이전트가 받고, 고치면 보던 자리에서 새 내용을 연다', async ({ page, pins }) => {
	await pins.cli(pins.root, 'try', 'practice');
	const work = pins.root + '.workspaces/practice';
	const waiting = pins.cli(work, 'request', 'wait', '--deck', 'demo', '--take', '--json', '--timeout', '3');
	await open(page, pins.url + '/w/practice', 2);
	const access = page.waitForResponse(pins.url + '/api/w/practice/requests?access=1');
	await page.keyboard.press('r');
	await expect(field(page)).toBeFocused();
	expect(await (await access).json()).toEqual({ writable: false, held: false, canCreate: true });
	await page.mouse.click(...await middle(page));
	await expect(field(page)).toHaveValue('①');
	await page.keyboard.type(' 제목을 줄이고 ');
	const layer = await page.locator('.ph-pointing').boundingBox();
	if (layer === null) throw new Error('고르는 층이 없다');
	const [x, y] = [layer.x + layer.width * 0.5, layer.y + layer.height * 0.5];
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + layer.width * 0.25, y + layer.height * 0.2, { steps: 4 });
	await page.mouse.up();
	await expect(field(page)).toHaveValue('① 제목을 줄이고 ②');
	await expect(page.locator('.ph-mark')).toHaveText(['①', '②']);
	await page.keyboard.type(' 여기는 비워 줘');
	expect(await axe(page, '.ph-request')).toEqual([]);
	await expect(page.getByRole('button', { name: '남기기', exact: true })).toBeEnabled();
	await page.keyboard.press('ControlOrMeta+Enter');
	await expect(field(page)).toHaveValue('');
	await page.keyboard.press('Escape');
	await expect(field(page)).toBeHidden();

	// 에이전트가 받으면 화면에 고치는 중으로 보인다
	const { request, taken } = JSON.parse(await waiting);
	expect(taken).toBe(true);
	await expect(status(page)).toContainText('1번 슬라이드 고치는 중', SAVED);
	expect(await axe(page, '.ph-request-status')).toEqual([]);
	const saved = JSON.parse(await readFile(join(work, request.file), 'utf8'));
	expect(saved).toMatchObject({
		status: 'doing', text: '① 제목을 줄이고 ② 여기는 비워 줘',
		target: {
			segment: 'board-rules', beat: 0.4,
			marks: [{ n: 1, object: { data: { text: '작은 규칙이 무늬가 되기까지' }, from: '/title' } }, { n: 2 }]
		}
	});
	expect(saved.target.marks[1].object).toBeUndefined();
	// 두른 네모는 1280×720 캔버스에서 가로 1/4, 세로 1/5 이다
	expect(saved.target.marks[1].region.w).toBeCloseTo(320, -1);
	expect(saved.target.marks[1].region.h).toBeCloseTo(144, -1);

	// 고친 파일은 답할 때 함께 저장된다. 발표 화면은 저절로 바뀌지 않는다
	const file = join(work, 'decks/demo/deck.json');
	const deck = JSON.parse(await readFile(file, 'utf8'));
	deck.segments[0].props.title = '작은 규칙과 무늬';
	await writeFile(file, JSON.stringify(deck, null, '\t') + '\n');
	await pins.cli(work, 'request', 'reply', 'demo', saved.id, '--revision', request.revision, '--reply', '제목을 줄였습니다.');
	await expect(status(page)).toContainText('1번 슬라이드 수정됨', SAVED);
	await expect(status(page)).toContainText('제목을 줄였습니다.');
	await expect(title(page)).toHaveText('작은 규칙이 무늬가 되기까지');
	await page.keyboard.press('u');
	await expect(title(page)).toHaveText('작은 규칙과 무늬', SAVED);
	await expect(page).toHaveURL(/&at=2$/);
	await expect(status(page)).toBeHidden();
});

test('한글을 조합하는 중에 그림을 눌러도 쓰던 글자가 남고 그 뒤에 번호가 들어간다', async ({ page, pins, browserName }) => {
	test.skip(browserName !== 'chromium', '조합 중인 글자를 넣는 길이 Chromium 에만 있다');
	await open(page, pins.url, 2);
	await page.keyboard.press('r');
	await expect(field(page)).toBeFocused();
	const input = await page.context().newCDPSession(page);
	await input.send('Input.insertText', { text: '이 제' });
	for (const text of ['ㅁ', '모', '목']) await input.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
	await expect(field(page)).toHaveValue('이 제목');
	await page.mouse.click(...await middle(page));
	await expect(field(page)).toHaveValue('이 제목 ①');
	await expect(page.locator('.ph-mark')).toHaveCount(1);
	// 넣은 번호는 되돌리기로 지워지고, 둘레도 함께 사라진다
	await page.keyboard.press('ControlOrMeta+z');
	await expect(field(page)).toHaveValue('이 제목');
	await expect(page.locator('.ph-mark')).toHaveCount(0);
});

test.describe('천천히 넘어가는 덱', () => {
	const slide = (id: string, title: string, more = {}) => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [], ...more });
	test.use({ own: { fill: (root: string) => putDeck(root, 'slow', deckJson({
		id: 'slow', title: '천천히', segments: [slide('first', '앞'), slide('second', '뒤', { enter: { kind: 'fade', dur: 8000 } })]
	})) } });

	test('넘어가는 가운데에 칸을 열면 전환이 끝나기를 기다리지 않고 닿을 화면에 서서 그림을 가리킨다', async ({ page, pins }) => {
		await open(page, pins.url, 0, 'slow');
		// 전환이 도는 동안 눌렀는지, 누른 뒤 얼마 만에 가리킬 수 있는지를 화면 안에서 잰다
		const waited = await page.evaluate(async () => {
			const press = (code: string) => document.body.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true }));
			const frame = () => new Promise(requestAnimationFrame);
			press('ArrowRight');
			for (let i = 0; i < 5; i++) await frame();
			const from = performance.now();
			press('KeyR');
			while (document.querySelector('.ph-pointing')?.checkVisibility() !== true) await frame();
			return performance.now() - from;
		});
		expect(waited).toBeLessThan(6000);
		await expect(page).toHaveURL(/&at=1$/);
		await expect(title(page)).toHaveText('뒤');
		await page.mouse.click(...await middle(page));
		await expect(field(page)).toHaveValue('①');
	});
});

test('적는 칸을 여닫는 동안 그림이 멈추고, 적다가 누른 넘기기 키는 덱을 넘기지 않는다', async ({ page, pins }) => {
	await open(page, pins.url, 2);
	await page.keyboard.press('r');
	await expect(field(page)).toBeFocused();
	await page.keyboard.type('u r f b');
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Space');
	await expect(field(page)).toHaveValue('u r f b ');
	await expect(page).toHaveURL(/&at=2$/);
	// 다른 슬라이드로 넘기면 고르는 층이 걷히고, 그 슬라이드로 돌아갈 수 있다
	await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
	await page.keyboard.press('End');
	await expect(page).toHaveURL(/&at=8$/);
	await page.evaluate(() => window.__deck.ready());
	await expect(page.locator('.ph-pointing')).toBeHidden();
	await page.getByRole('button', { name: '그 슬라이드로' }).click();
	await expect(page).toHaveURL(/&at=2$/);
	await page.evaluate(() => window.__deck.ready());
	await expect(page.locator('.ph-pointing')).toBeVisible();
	await page.locator('.ph-request-tab').getByRole('button', { name: '닫기' }).click();
	await expect(field(page)).toBeHidden();
	await page.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(/&at=3$/);
});

test('요청 탭에서 이 덱의 요청을 모아 보고, 대기 중인 것을 고치고 지웠다 되돌린다. 에이전트가 받으면 새로고침 없이 잠긴다', async ({ page, pins }) => {
	await open(page, pins.url, 2);
	const stage = page.locator('.ph-stage:not([inert])').first();
	const width = async () => Math.round((await stage.boundingBox())?.width ?? 0);
	const leave = (text: string) => page.evaluate(async (body) => {
		const response = await fetch('/api/requests', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
		return (await response.json()).id as string;
	}, JSON.stringify({ deck: 'demo', target: { segment: 'board-rules' }, text }));
	const other = await leave('다른 창에서 남긴 요청');
	expect(await width()).toBe(1440);

	const tab = page.getByRole('complementary', { name: '요청' });
	const line = (text: string) => tab.locator('.ph-request-row').filter({ hasText: text });
	const listing = page.waitForResponse((response) => {
		const url = new URL(response.url());
		return response.request().method() === 'GET' && url.pathname === '/api/requests' && !url.searchParams.has('access');
	});
	await page.keyboard.press('r');
	await expect(field(page)).toBeFocused();
	await expect(line('다른 창에서 남긴 요청')).toBeVisible(SAVED);
	const response = await listing;
	expect(new URL(response.url()).searchParams.has('inbox')).toBe(false);
	const body = await response.json();
	expect(body).not.toHaveProperty('viewer');
	for (const row of body.requests) {
		expect(row).not.toHaveProperty('requester');
		expect(row).not.toHaveProperty('lastEditor');
	}
	await expect(tab).not.toContainText('로컬 작성');
	// 슬라이드는 탭 옆으로 비켜서고 어디도 가려지지 않는다
	const [slide, side] = [await stage.boundingBox(), await tab.boundingBox()];
	expect([Math.round(slide?.width ?? 0), Math.round((slide?.x ?? 0) + (slide?.width ?? 0))]).toEqual([1080, Math.round(side?.x ?? 0)]);
	await page.mouse.click(...await middle(page));
	await expect(field(page)).toHaveValue('①');
	await page.keyboard.type(' 제목을 줄여 주세요');
	const account = (name: string) => ({
		'x-forwarded-for': '100.64.0.7', 'tailscale-user-name': name, 'tailscale-user-login': name + '@example.invalid'
	});
	await page.setExtraHTTPHeaders(account('Writer'));
	await page.keyboard.press('ControlOrMeta+Enter');
	const mine = line('① 제목을 줄여 주세요');
	await expect(mine.getByRole('button', { name: /^수정/ })).toBeVisible(SAVED);
	expect(await axe(page, '.ph-request-tab')).toEqual([]);

	// 남긴 뒤에는 방향키가 덱을 넘기고, 적는 칸이 그 슬라이드를 따라간다
	await page.keyboard.press('End');
	await expect(page).toHaveURL(/&at=8$/);
	await expect(tab.getByText('4번 슬라이드에 요청')).toBeVisible();
	await expect(mine).toHaveCount(0);
	await tab.getByRole('button', { name: /^전체/ }).click();
	await tab.getByRole('button', { name: '1번 슬라이드로 이동' }).click();
	await expect(page).toHaveURL(/&at=0$/);

	const id = await mine.getAttribute('data-request-id');
	const file = join(pins.root, `decks/demo/requests/${id}.json`);
	const before = JSON.parse(await readFile(file, 'utf8'));
	await mine.getByRole('button', { name: /^수정/ }).click();
	const area = tab.getByRole('textbox', { name: '요청 수정' });
	await expect(area).toBeFocused();
	await page.setExtraHTTPHeaders(account('Editor'));
	await area.fill('① 제목을 한 줄로 줄여 주세요');
	await page.keyboard.press('ControlOrMeta+Enter');
	await expect(area).toHaveCount(0, SAVED);
	expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ ...before, text: '① 제목을 한 줄로 줄여 주세요' });

	await expect(tab).not.toContainText(/Writer|Editor/);
	await page.setExtraHTTPHeaders({});
	await line('다른 창에서').getByRole('button', { name: /^삭제/ }).click();
	await expect(line('요청을 삭제했습니다.')).toBeVisible(SAVED);
	await expect(readFile(join(pins.root, `decks/demo/requests/${other}.json`), 'utf8')).rejects.toThrow('ENOENT');
	await tab.getByRole('button', { name: '되돌리기' }).click();
	await expect(line('다른 창에서').getByRole('button', { name: /^삭제/ })).toBeVisible(SAVED);

	await pins.cli(pins.root, 'request', 'reply', 'demo', other, '--status', 'doing');
	await expect(line('다른 창에서')).toContainText('고치는 중', SAVED);
	await expect(line('다른 창에서').getByRole('button')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(tab).toBeHidden();
	expect(await width()).toBe(1440);

	await pins.cli(pins.root, 'request', 'wait', '--deck', 'demo', '--take', '--timeout', '1');
	await page.goto(pins.url + '/requests?deck=demo&request=' + id);
	const detail = page.getByRole('region', { name: '요청 내용' });
	await expect(detail).toContainText('진행 중', SAVED);
	await expect(detail).toContainText('요청자 Writer');
	await expect(detail).toContainText('마지막 수정 Editor');
	await expect(page.locator('[data-request-select]').filter({ hasText: '제목을 한 줄로' })).toContainText('Writer');
});

test.describe('휴대폰의 요청 목록', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

	test('세로와 가로 모두 목록이 무대를 가리지 않고, 고친 글을 저장하고, 남은 무대를 눌러 넘긴다', async ({ page, pins }) => {
		await open(page, pins.url, 2);
		await page.evaluate(async (body) => {
			await fetch('/api/requests', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
		}, JSON.stringify({ deck: 'demo', target: { segment: 'board-rules' }, text: '휴대폰에서 고칠 요청' }));
		const stage = page.locator('.ph-stage:not([inert])').first();
		const tab = page.getByRole('complementary', { name: '요청' });
		const list = async () => {
			await page.keyboard.press('r');
			await page.locator('[data-request-act="list"]').tap();
			await expect(tab.locator('.ph-request-row').first()).toBeVisible(SAVED);
			const [slide, side] = [await stage.boundingBox(), await tab.boundingBox()];
			if (!slide || !side) throw new Error('무대나 목록이 없다');
			return { slide, side };
		};

		const upright = await list();
		expect(upright.slide.y + upright.slide.height).toBeLessThanOrEqual(upright.side.y);
		await tab.getByRole('button', { name: /^수정/ }).tap();
		const area = tab.getByRole('textbox', { name: '요청 수정' });
		await area.fill('휴대폰에서 고친 요청');
		await tab.getByRole('button', { name: '저장' }).tap();
		await expect(area).toHaveCount(0, SAVED);
		await expect(tab).toContainText('휴대폰에서 고친 요청');
		expect(await axe(page, '.ph-request-tab')).toEqual([]);
		await tab.getByRole('button', { name: '닫기' }).tap();
		await expect(tab).toBeHidden();

		await page.setViewportSize({ width: 844, height: 390 });
		const sideways = await list();
		expect(sideways.slide.x + sideways.slide.width).toBeLessThanOrEqual(sideways.side.x);
		const { x, y, width, height } = sideways.slide;
		await page.touchscreen.tap(x + width - 12, y + height / 2);
		await expect(page).toHaveURL(/&at=3$/);
		await page.touchscreen.tap(x + 12, y + height / 2);
		await expect(page).toHaveURL(/&at=2$/);
	});
});

test('발표 준비에서 연 저장본을 갱신하면 이전 발표자 창은 넘기지 못하고 새 창에서 같은 자리로 잇는다', async ({ page, pins }) => {
	await pins.cli(pins.root, 'try', 'practice');
	const work = pins.root + '.workspaces/practice';
	const read = await page.request.get(pins.url + '/api/w/practice/decks/demo');
	expect(read.status()).toBe(200);
	expect(read.headers()['x-deck-owner']).toBe('files');
	expect(read.headers()['x-deck-writable']).toBe('0');
	const tag = read.headers().etag.slice(1, -1);
	const token = '0123456789abcdef0123456789abcdef';
	const hash = '#s=' + token + '&at=2';
	const base = pins.url + '/w/practice/decks/demo';
	const path = base + '/present';
	const original = path + '?saved=' + tag + hash;
	const stage = path + '?source=saved#s=' + token;
	const desk = base + '/presenter?source=saved#presenter&s=' + token;
	await page.goto(original);
	await page.evaluate(() => window.__deck.ready());
	const [notes] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	const presenter = notes.locator('main.ph-presenter');
	await expect(presenter).toHaveAttribute('data-link', 'linked', SAVED);
	await expect(notes).toHaveURL(desk);
	await page.bringToFront();

	await page.keyboard.press('r');
	await expect(field(page)).toBeFocused();
	await field(page).fill('제목을 줄여 주세요');
	const waiting = pins.cli(work, 'request', 'wait', '--deck', 'demo', '--take', '--json', '--timeout', '3');
	await page.keyboard.press('ControlOrMeta+Enter');
	const { request } = JSON.parse(await waiting);
	const saved = JSON.parse(await readFile(join(work, request.file), 'utf8'));
	const file = join(work, 'decks/demo/deck.json');
	const deck = JSON.parse(await readFile(file, 'utf8'));
	deck.segments[0].props.title = '작은 규칙과 무늬';
	await writeFile(file, JSON.stringify(deck, null, '\t') + '\n');
	// 파일을 고치는 중에는 청중과 발표자 어느 쪽에도 커밋 전의 문구를 싣지 않는다.
	expect((await page.request.head(desk)).status()).toBe(409);
	expect((await page.request.get(stage)).status()).toBe(409);
	await pins.cli(work, 'request', 'reply', 'demo', saved.id, '--revision', request.revision, '--reply', '제목을 줄였습니다.');
	await expect(status(page)).toContainText('수정됨', SAVED);
	await expect(title(page)).toHaveText('작은 규칙이 무늬가 되기까지');
	await expect(page).toHaveURL(stage + '&at=2');
	expect((await page.request.get(original)).status()).toBe(409);

	// 답을 닫은 뒤 파일을 한 번 더 고친다. 미저장 상태에서는 보던 발표를 지키고 저장 알림을 계속 들어야 한다.
	await status(page).locator('[data-act="dismiss"]').click();
	await expect(status(page)).toBeHidden();
	const comparison = (code: number) => page.waitForResponse((response) =>
		response.request().resourceType() === 'fetch' && response.url() === path + '?source=saved' && response.status() === code, SAVED);
	const unsaved = comparison(409);
	deck.segments[0].props.title = '작은 규칙의 무늬';
	await writeFile(file, JSON.stringify(deck, null, '\t') + '\n');
	// 409는 상태만 보고 본문은 읽지 않는다.
	await unsaved;
	await page.keyboard.press('u');
	await expect(title(page)).toHaveText('작은 규칙이 무늬가 되기까지');
	await expect(page).toHaveURL(stage + '&at=2');
	await expect(presenter).toHaveAttribute('data-link', 'linked');
	const updated = comparison(200);
	await pins.cli(work, 'save');
	expect(await (await updated).text()).toContain('작은 규칙의 무늬');
	await expect(status(page)).toBeHidden();
	await Promise.all([page.waitForEvent('load', SAVED), page.keyboard.press('u')]);
	await page.evaluate(() => window.__deck.ready());
	await expect(title(page)).toHaveText('작은 규칙의 무늬', SAVED);
	await expect(page).toHaveURL(stage + '&at=2');
	await expect(status(page)).toBeHidden();
	await expect(presenter).toHaveAttribute('data-link', 'stale', SAVED);
	await expect(notes.getByRole('status')).toHaveText('발표 화면과 이 창이 서로 다른 버전입니다. 두 창을 다시 열어 주세요.');
	await expect(notes.getByRole('button', { name: '다음', exact: true })).toBeDisabled();
	await notes.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(stage + '&at=2');

	await notes.close();
	const [again] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await expect(again.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', SAVED);
	await expect(again).toHaveURL(desk);
	await expect(again.locator('.ph-presenter-stop[aria-current]')).toHaveAttribute('data-at', '2');
	await expect(again.getByRole('button', { name: '다음', exact: true })).toBeEnabled();
	await again.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(stage + '&at=3');
	await expect(again.locator('.ph-presenter-stop[aria-current]')).toHaveAttribute('data-at', '3');
});

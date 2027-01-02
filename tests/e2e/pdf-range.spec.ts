import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { copyExampleContent } from '../helpers/build.ts';
import { deckMenuItem } from '../helpers/deck-menu.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { pageText, readPdf } from '../helpers/pdf.ts';

let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;
const segments = ['a', 'b', 'c', 'd', 'e'].map(id => ({
	id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: 'Chapter ' + id.toUpperCase() },
	beats: id === 'c' ? [{ at: 0.5 }, { at: 1 }] : []
}));
const full = deckJson({ id: 'five', title: '다섯 장', segments });
const short = JSON.stringify({
	...JSON.parse(deckJson({ id: 'brief', title: '요약 발표', segments: segments.map(row => row.id === 'b' ? { ...row, skip: true } : row) })),
	firstPage: 11, pageFrame: true, runs: [{ id: 'short', name: '요약', segments: ['d', 'b', 'c'] }]
});

test.beforeAll(async () => {
	content = await copyExampleContent();
	await putDeck(content.root, 'five', full);
	await putDeck(content.root, 'brief', short);
	hub = await startHub({ content: content.root });
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

const dialog = (page: Page) => page.getByRole('dialog', { name: '내보내기' });
const input = (page: Page) => dialog(page).getByRole('textbox', { name: '쪽 번호' });
const get = (page: Page) => dialog(page).getByRole('button', { name: '받기', exact: true });
async function pdf(page: Page) {
	await expect(dialog(page).getByRole('radio', { name: 'HTML' })).toBeChecked();
	await dialog(page).getByRole('radio', { name: 'PDF', exact: true }).check();
}
async function list(page: Page, title: string) {
	await page.goto(hub.url + '/decks');
	await (await deckMenuItem(page, title, '내보내기…')).click();
	await pdf(page);
	await dialog(page).getByLabel('슬라이드 범위 지정').check();
}
async function download(page: Page, number?: string) {
	const [file] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), get(page).click()]);
	const { pages } = await readPdf(new Uint8Array(await readFile(await file.path())));
	if (number) for (const row of pages) expect(pageText(row)).toContain(number);
	return pages.map(row => pageText(row).match(/Chapter\s*([A-E])/)?.[1]);
}

test('다섯 장 중 떨어진 장과 연속 범위를 골라 두 PDF의 쪽과 본문을 확인한다', async ({ page }) => {
	test.setTimeout(150_000);
	for (const stop of [false, true]) {
		await list(page, '다섯 장');
		await input(page).fill('');
		await expect(get(page)).toBeDisabled();
		await input(page).fill('1,6');
		await expect(dialog(page).getByRole('alert')).toContainText('2번째 항목의 6번');
		await expect(get(page)).toBeDisabled();
		await input(page).fill('3-4,1,3');
		await expect(dialog(page).locator('#pdf-list p')).toHaveText(['1Chapter A', '3Chapter C', '4Chapter D']);
		await expect(dialog(page).locator('#pdf-slide-total')).toHaveText('3쪽');
		await expect(dialog(page).locator('#pdf-stop-total')).toHaveText('5쪽');
		if (stop) await dialog(page).getByRole('radio', { name: '멈춤점별 PDF' }).check();
		expect(await download(page)).toEqual(stop ? ['A', 'C', 'C', 'C', 'D'] : ['A', 'C', 'D']);
	}
	expect(await readFile(join(content.root, 'decks/five/deck.json'), 'utf8')).toBe(full);
});

test('편집기에서 고른 장을 넣고 요약의 두 번째 장을 12번으로 찍는다', async ({ page }) => {
	test.setTimeout(120_000);
	await page.goto(hub.url + '/decks/brief/edit');
	const row = page.locator('[data-group="c"]');
	await row.hover({ timeout: 45_000 });
	await row.getByTitle('슬라이드 메뉴').click();
	await page.getByRole('menuitem', { name: '내보내기…' }).click();
	await pdf(page);
	await expect(input(page)).toHaveValue('12');
	await dialog(page).getByRole('combobox', { name: '발표 구성' }).selectOption('short');
	await expect(input(page)).toHaveValue('11-12');
	await input(page).fill('12');
	await expect(dialog(page).locator('#pdf-list p')).toHaveText(['12Chapter C']);
	await expect(dialog(page).locator('summary')).toHaveText('요약 · 슬라이드 1장 · PDF 1쪽 · 노트 없음');
	await expect(dialog(page).locator('#pdf-slide-total')).toHaveText('1쪽');
	await expect(dialog(page).locator('#pdf-stop-total')).toHaveText('3쪽');
	expect(await download(page, '12')).toEqual(['C']);
	await list(page, '요약 발표');
	await dialog(page).getByRole('combobox', { name: '발표 구성' }).selectOption('short');
	await expect(input(page)).toHaveValue('11-12');
	await input(page).fill('12');
	await dialog(page).getByRole('radio', { name: '멈춤점별 PDF' }).check();
	expect(await download(page, '12')).toEqual(['C', 'C', 'C']);
	expect(await readFile(join(content.root, 'decks/brief/deck.json'), 'utf8')).toBe(short);
});

test('선택한 장을 삭제해도 같은 번호의 다음 장이 출력되지 않는다', async ({ page }) => {
	await list(page, '다섯 장');
	await input(page).fill('3');
	await putDeck(content.root, 'five', deckJson({ id: 'five', title: '다섯 장', segments: segments.filter(row => row.id !== 'c') }));
	try {
		const response = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/five/export'));
		await get(page).click();
		expect((await response).status()).toBe(409);
		await expect(dialog(page)).toContainText('삭제되었거나');
		await expect(input(page)).toHaveValue('');
		await expect(get(page)).toBeDisabled();
		await input(page).fill('3');
		await expect(dialog(page).locator('#pdf-list p')).toHaveText(['3Chapter D']);
		await expect(dialog(page).locator('#pdf-stop-total')).toHaveText('1쪽');
	} finally {
		await putDeck(content.root, 'five', full);
	}
});

test('편집기에서 여러 장을 고르면 범위를 채우고 제외한 장은 다시 고르게 한다', async ({ page }) => {
	await page.goto(hub.url + '/decks/brief/edit');
	const show = async (id: string) => {
		const row = page.locator('[data-group="' + id + '"]');
		await row.hover();
		await row.getByTitle('슬라이드 메뉴').click();
		await page.getByRole('menuitem', { name: '내보내기…' }).click();
		await pdf(page);
	};
	await page.locator('[data-segment-id="a"]').click();
	await page.locator('[data-segment-id="d"]').click({ modifiers: ['ControlOrMeta'] });
	await show('d');
	await expect(input(page)).toHaveValue('11,13');
	await expect(dialog(page).locator('#pdf-slide-total')).toHaveText('2쪽');
	await page.keyboard.press('Escape');
	await show('b');
	await expect(dialog(page)).toContainText('발표에서 제외되었습니다');
	await expect(get(page)).toBeDisabled();
});

test('범위 밖에서 첫 장이나 이웃 장의 그림이 깨져도 고른 장만 찍는다', async ({ request }) => {
	test.setTimeout(120_000);
	const lost = {
		id: 'lost', scene: 'full-image', sceneVersion: 3, seed: 1, beats: [],
		props: { image: 'media:' + '0'.repeat(64), caption: '읽을 수 없는 그림', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 }
	};
	const [a, b, , d] = segments;
	for (const first of [true, false]) {
		const id = first ? 'lost-first' : 'lost-neighbor';
		await putDeck(content.root, id, deckJson({ id, title: '그림', segments: first ? [lost, a, b, d] : [a, b, lost, d] }));
		const url = hub.url + '/decks/' + id + '/export';
		const { tag, generation } = await (await request.get(url)).json();
		const make = (ids: string[]) => request.post(url, {
			data: { format: 'pdf', pages: ids.length === 1 ? 'slide' : 'stop', range: { run: '', tag, generation, ids } }
		});
		for (const ids of first ? [['d']] : [['b'], ['d'], ['b', 'd']]) {
			const file = await make(ids);
			expect.soft(file.status(), id + ' ' + ids.join()).toBe(200);
			if (!file.ok()) continue;
			const { pages } = await readPdf(new Uint8Array(await file.body()));
			expect(pages.map(row => pageText(row))).toEqual(ids.map(key => 'Chapter ' + key.toUpperCase()));
		}
		const failed = await make(['lost']);
		expect(failed.status()).toBe(409);
		expect(await failed.text()).toContain((first ? 1 : 3) + '번 슬라이드의 그림');
	}
});

test('편집기 내보내기는 굽기 알림을 따라가며 형식과 범위를 유지하고 닫으면 구독을 거둔다', async ({ page }) => {
	await page.addInitScript(() => {
		window.EventSource = class extends EventSource {
			constructor(url: string | URL, init?: EventSourceInit) {
				super(url, init);
				window.addEventListener('baked', () => this.dispatchEvent(new MessageEvent('decks', {
					data: JSON.stringify({ revision: String(performance.now()) })
				})));
			}
		};
	});
	let state = 'checking';
	let reads = 0;
	await page.route('**/decks.json', async route => {
		const response = await route.fetch();
		const list = await response.json();
		for (const deck of list.decks) deck.bake = { state, input: 'a', different: [] };
		reads++;
		await route.fulfill({ response, json: list });
	});
	await page.goto(hub.url + '/decks/five/edit');
	const row = page.locator('[data-group="a"]');
	await row.hover();
	await row.getByTitle('슬라이드 메뉴').click();
	await page.getByRole('menuitem', { name: '내보내기…' }).click();
	await expect(get(page)).toBeDisabled();
	const notify = () => page.evaluate(() => window.dispatchEvent(new Event('baked')));
	state = 'ready';
	await notify();
	const link = dialog(page).getByRole('link', { name: '받기' });
	await expect(link).toHaveAttribute('download', 'five.html');
	await dialog(page).getByRole('radio', { name: 'ZIP' }).check();
	state = 'checking';
	await notify();
	await expect(get(page)).toBeDisabled();
	state = 'ready';
	await notify();
	await expect(link).toHaveAttribute('download', 'five.zip');
	await dialog(page).getByRole('radio', { name: 'PDF', exact: true }).check();
	await input(page).fill('1,3-4');
	const refreshed = page.waitForResponse('**/decks.json');
	await notify();
	await refreshed;
	await expect(input(page)).toHaveValue('1,3-4');
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);
	const closed = reads;
	await notify();
	await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
	expect(reads).toBe(closed);
});

test('첫 번호와 가능한 범위를 입력칸 밑에 알리고 긴 목록은 장수를 보인다', async ({ page }) => {
	const id = 'many';
	const rows = Array.from({ length: 24 }, (_, index) => ({ ...segments[0], id: 'row-' + index }));
	await putDeck(content.root, id, JSON.stringify({ ...JSON.parse(deckJson({ id, title: '긴 목록', segments: rows })), firstPage: 11 }));
	await list(page, '긴 목록');
	const hint = dialog(page).locator('#pdf-hint');
	await expect(hint).toContainText('11번부터');
	await expect(dialog(page)).toContainText('24장');
	const box = dialog(page).locator('#pdf-list');
	await expect(box).toBeHidden();
	await dialog(page).locator('summary').click();
	expect(await box.evaluate(el => el.clientHeight > 96 && el.clientHeight < el.scrollHeight)).toBe(true);
	expect((await hint.boundingBox())!.y).toBeLessThan((await box.boundingBox())!.y);
	await input(page).fill('1');
	await expect(hint).toContainText('11번부터 34번까지');
	await expect(get(page)).toBeDisabled();
});

test('발표 탭에서 고른 구성을 기억하고 편집기에서 지정한 슬라이드는 전체 순서로 연다', async ({ page }) => {
	await page.goto(hub.url + '/decks');
	const run = dialog(page).getByRole('combobox', { name: '발표 구성' });
	const show = async () => (await deckMenuItem(page, '요약 발표', '내보내기…')).click();
	const present = async (name: string, title: string) => {
		const [stage] = await Promise.all([page.context().waitForEvent('page'),
			page.getByRole('link', { name: '요약 발표 발표 (새 탭)' }).click()]);
		await stage.getByRole('button', { name }).click();
		await expect(stage.locator('.ph-stage:not([inert]) h1')).toHaveText(title);
		await stage.close();
	};
	await present('요약', 'Chapter D');
	await show();
	await expect(run).toHaveValue('short');
	await page.keyboard.press('Escape');
	await page.getByRole('link', { name: '요약 발표 편집', exact: true }).click();
	const row = page.locator('[data-group="a"]');
	await row.hover();
	await row.getByTitle('슬라이드 메뉴').click();
	await page.getByRole('menuitem', { name: '내보내기…' }).click();
	await pdf(page);
	await expect(run).toHaveValue('');
	await expect(input(page)).toHaveValue('11');
	await expect(dialog(page).locator('#pdf-list p')).toHaveText(['11Chapter A']);
	await page.keyboard.press('Escape');
	await page.goBack();
	await present('전체 슬라이드', 'Chapter A');
	await show();
	await expect(run).toHaveValue('');
});

test('오래됐거나 사라진 발표 구성은 전체로 열고 만료한 기록을 지운다', async ({ page }) => {
	await page.goto(hub.url + '/decks');
	const key = 'ph-last-run:' + JSON.stringify([null, 'brief']);
	for (const [run, age] of [['short', 12 * 3600_000], ['gone', 0], ['short', 0]] as const) {
		await page.evaluate(({ key, run, age }) => localStorage.setItem(key, JSON.stringify({ run, at: Date.now() - age })), { key, run, age });
		await (await deckMenuItem(page, '요약 발표', '내보내기…')).click();
		await expect(dialog(page).getByRole('combobox')).toHaveValue(age || run === 'gone' ? '' : 'short');
		await expect(dialog(page).locator('summary')).toBeVisible();
		if (age) expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
		await page.keyboard.press('Escape');
	}
});

test('PDF 범위를 고른 뒤 덱이 바뀌면 HTML과 ZIP의 요약과 파일 주소를 다시 읽는다', async ({ page }) => {
	let current = false;
	const tag = '"' + '1'.repeat(64) + '"';
	await page.addInitScript(() => {
		window.EventSource = class extends EventSource {
			constructor(url: string | URL, init?: EventSourceInit) {
				super(url, init);
				window.addEventListener('updated', () => this.dispatchEvent(new MessageEvent('decks', { data: '{"revision":"updated"}' })));
			}
		};
	});
	await page.route('**/decks.json', async route => {
		const response = await route.fetch();
		const data = await response.json();
		for (const deck of data.decks) {
			deck.bake = { state: 'ready', input: 'a', different: [] };
			if (current && deck.id === 'five') Object.assign(deck, { tag, segmentCount: 2, title: '바뀐 덱' });
		}
		await route.fulfill({ response, json: data });
	});
	await page.route('**/five/export?run=', async route => {
		const response = await route.fetch();
		const data = await response.json();
		if (current) Object.assign(data, { tag, slides: data.slides.slice(0, 2) });
		await route.fulfill({ response, json: data });
	});
	await list(page, '다섯 장');
	await input(page).fill('1,3');
	current = true;
	await page.evaluate(() => window.dispatchEvent(new Event('updated')));
	await expect(dialog(page)).toContainText('바뀐 덱');
	await expect(input(page)).toHaveValue('1,3');
	for (const name of ['HTML', 'ZIP']) {
		await dialog(page).getByRole('radio', { name, exact: true }).check();
		await expect(dialog(page).locator('summary')).toContainText('2장');
		const href = await dialog(page).getByRole('link', { name: '받기' }).getAttribute('href');
		expect(new URL(href!, page.url()).searchParams.get('tag')).toBe(tag);
	}
	await dialog(page).getByRole('radio', { name: 'PDF', exact: true }).check();
	await expect(get(page)).toBeDisabled();
	await expect(dialog(page)).toContainText('삭제되었거나 발표에서 제외');
});

test('전체 파일을 받기 직전에 변경과 연결을 확인하고 중복 클릭과 창 닫기를 처리한다', async ({ page }) => {
	await page.route('**/decks.json', async route => {
		const response = await route.fetch();
		const data = await response.json();
		for (const deck of data.decks) deck.bake = { state: 'ready', input: 'a', different: [] };
		await route.fulfill({ response, json: data });
	});
	const requests: string[] = [];
	const release = Promise.withResolvers<void>();
	await page.route('**/five/offline?*', async route => {
		requests.push(route.request().method());
		if (requests.length === 1) return route.fulfill({ status: 412 });
		if (requests.length === 2) return route.abort();
		if (requests.length === 3) return route.fulfill({ status: 409 });
		if (requests.length === 4) return route.fulfill({ status: 409, contentType: 'text/plain; charset=utf-8', body: '노트를 빼지 못했습니다.' });
		if (requests.length === 5) await release.promise;
		await route.fulfill({ status: 200, body: '' }).catch(() => {});
	});
	await page.goto(hub.url + '/decks');
	await (await deckMenuItem(page, '다섯 장', '내보내기…')).click();
	const link = dialog(page).getByRole('link', { name: '받기' });
	await link.click();
	await expect(dialog(page)).toContainText('덱이나 발표 구성이 바뀌었습니다');
	await link.click();
	await expect(dialog(page)).toContainText('연결');
	await link.click();
	await expect(dialog(page).getByTestId('export-state')).toHaveText('노트를 빼지 못했습니다.');
	await expect(dialog(page)).not.toContainText('발표 구성이 바뀌었습니다');
	await link.evaluate(el => { (el as HTMLElement).click(); (el as HTMLElement).click(); });
	await expect.poll(() => requests.length).toBe(5);
	await dialog(page).getByRole('button', { name: '취소' }).click();
	release.resolve();
	await expect(dialog(page)).toBeHidden();
	await (await deckMenuItem(page, '다섯 장', '내보내기…')).click();
	await expect(link).toBeVisible();
	expect(requests).toEqual(['HEAD', 'HEAD', 'HEAD', 'GET', 'HEAD']);
});

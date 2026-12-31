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

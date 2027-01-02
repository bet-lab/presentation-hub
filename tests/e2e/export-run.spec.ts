import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { unzipSync } from 'fflate';
import { copyExampleContent } from '../helpers/build.ts';
import { deckMenuItem } from '../helpers/deck-menu.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { pageText, readPdf } from '../helpers/pdf.ts';

const image = '9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc';
const segments = ['a', 'b', 'c', 'd'].map(id => ({
	id, scene: 'title', sceneVersion: 1, seed: 1, notes: 'NOTE-' + id, props: { title: 'Chapter ' + id.toUpperCase() },
	beats: id === 'c' ? [{ at: 0.5, notes: 'BEAT-C' }, { at: 1 }] : [], ...(id === 'b' && { skip: true })
}));
const title = '차례 확인';
const deck = {
	...JSON.parse(deckJson({ id: 'order', title, segments })), firstPage: 11, pageFrame: true,
	segments: [{ ...segments[0], scene: 'full-image', sceneVersion: 3,
		props: { image: 'media:' + image, caption: 'PRIVATE-A', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } }, ...segments.slice(1)],
	runs: [{ id: 'short', name: '요약 순서', segments: ['d', 'b', 'c'] }, { id: 'other', name: '다른 순서', segments: ['a'] },
		{ id: 'empty', name: '빠진 순서', segments: ['b'] }]
};

test('미리 구운 덱과 구분해 선택한 발표 순서만 HTML·ZIP·PDF로 받는다', async ({ page }) => {
	test.setTimeout(180_000);
	const content = await copyExampleContent();
	let hub: Hub | undefined;
	try {
		await rename(join(content.root, 'decks'), join(content.root, 'unused'));
		await putDeck(content.root, 'order', JSON.stringify(deck));
		const root = join(content.root, 'decks/order');
		const id = 'edc47f50-3188-4ad8-8020-1268eb153301';
		await mkdir(join(root, 'requests'));
		await writeFile(join(root, 'requests', id + '.json'), JSON.stringify({
			id, at: '2026-12-22T08:00:00Z', target: { segment: 'd' }, text: 'PRIVATE-REQUEST', status: 'open'
		}));
		hub = await startHub({ content: content.root, env: { HUB_TEST_SKIP_BAKE: '' } });
		await page.goto(hub.url + '/decks/order/present?run=short');
		const slide = page.locator('.ph-stage:not([inert]) h1');
		await expect(slide).toHaveText('Chapter D', { timeout: 45_000 });
		await page.keyboard.press('ArrowRight');
		await expect(slide).toHaveText('Chapter C');
		await page.goto(hub.url + '/decks');
		await expect(page.locator('[data-bake="ready"]')).toHaveCount(1, { timeout: 60_000 });
		await page.evaluate(() => {
			const id = '1'.repeat(32);
			localStorage.setItem('ph-presenter:mark:1:[false,null,"order"]:' + id, JSON.stringify({
				id, deck: 'order', workspace: null, baked: false, revision: 'first', run: 'short', createdAt: 1,
				elapsedMs: 1, clockWaiting: false, target: { at: 0, segment: 0, beat: 0, segmentId: 'd', progress: 0 },
				from: null, memo: 'PRIVATE-MEMO'
			}));
		});
		const dialog = page.getByRole('dialog', { name: '내보내기' });
		const run = dialog.getByRole('combobox', { name: '발표 구성' });
		const notes = dialog.getByLabel('발표자 노트 포함');
		const show = async () => (await deckMenuItem(page, title, '내보내기…')).click();
		const receive = async () => {
			const [file] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), dialog.getByText('받기', { exact: true }).click()]);
			return readFile(await file.path());
		};
		await show();
		await expect(notes).not.toBeChecked();
		await expect(run).toHaveValue('short');
		await run.selectOption('');
		const offline: string[] = [];
		page.on('request', request => {
			if (request.method() === 'HEAD' && new URL(request.url()).pathname.endsWith('/offline')) offline.push('HEAD');
		});
		page.on('download', file => {
			if (new URL(file.url()).pathname.endsWith('/offline')) offline.push('download');
		});
		const all = (await receive()).toString();
		expect(offline).toEqual(['HEAD', 'download']);
		expect([all.includes('PRIVATE-A'), all.includes('Chapter B'), all.includes('NOTE-c')]).toEqual([true, false, false]);
		for (const format of ['HTML', 'ZIP', 'PDF']) {
			await show();
			await run.selectOption('short');
			await expect(dialog.locator('summary')).toContainText('요약 순서 · 슬라이드 2장 · 1장 제외 · 노트 없음');
			await expect(dialog.locator('#pdf-list')).toBeHidden();
			await dialog.locator('summary').click();
			await expect(dialog.locator('#pdf-list')).toContainText('제외한 슬라이드 1장은 넣지 않습니다.');
			await expect(dialog.locator('#pdf-list p')).toHaveText(['11Chapter D', '12Chapter C']);
			await dialog.getByRole('radio', { name: format, exact: true }).check();
			await expect(run).toHaveValue('short');
			await expect(dialog.getByRole('link', { name: '받기' })).toHaveCount(0);
			if (format === 'ZIP') {
				await notes.check();
				await expect(dialog.locator('summary')).toContainText('노트 포함');
			}
			if (format === 'PDF') await expect(dialog.locator('summary')).toContainText('PDF 2쪽 · 노트 없음');
			const bytes = await receive();
			if (format === 'PDF') {
				const { pages } = await readPdf(new Uint8Array(bytes));
				expect(pages.map(row => pageText(row).match(/Chapter\s*([A-D])/)?.[1])).toEqual(['D', 'C']);
				for (const value of ['PRIVATE-A', 'NOTE-c', 'BEAT-C', '요약 순서', '다른 순서', 'PRIVATE-MEMO', 'PRIVATE-REQUEST']) {
					expect(bytes.includes(value) || pages.some(row => pageText(row).includes(value)), value).toBe(false);
				}
				continue;
			}
			const files = format === 'ZIP' ? unzipSync(bytes) : { 'index.html': bytes };
			expect(Object.keys(files)).toEqual(['index.html']);
			const html = new TextDecoder().decode(files['index.html']);
			for (const value of ['PRIVATE-A', 'Chapter B', 'NOTE-a', 'NOTE-b', image, '요약 순서', '다른 순서', 'PRIVATE-MEMO', 'PRIVATE-REQUEST']) {
				expect(html.includes(value), value).toBe(false);
			}
			for (const value of ['NOTE-c', 'NOTE-d', 'BEAT-C']) expect(html.includes(value), value).toBe(format === 'ZIP');
			const data = JSON.parse(/<script type="application\/json" id="ph-data">(.*?)<\/script>/s.exec(html)![1]).data;
			expect(data.deck.segments.map((row: { id: string }) => row.id)).toEqual(['d', 'c']);
			expect(data.deck).not.toHaveProperty('runs');
		}
		expect(offline).toEqual(['HEAD', 'download']);
		expect(await readFile(join(root, 'deck.json'), 'utf8')).toBe(JSON.stringify(deck));
		await page.goto(hub.url + '/decks?run=short');
		await show();
		await expect(run).toHaveValue('short');
		await run.selectOption('empty');
		await expect(dialog).toContainText('발표할 슬라이드가 없습니다');
		await expect(dialog.getByRole('button', { name: '받기' })).toBeDisabled();
		await run.selectOption('short');
		await expect(dialog.locator('summary')).toContainText('요약 순서');
		await putDeck(content.root, 'order', JSON.stringify({ ...deck, runs: undefined }));
		await dialog.getByRole('button', { name: '받기' }).click({ timeout: 5000 });
		await expect(dialog).toContainText('발표 구성이 바뀌었습니다', { timeout: 30_000 });
		await expect(dialog.getByRole('button', { name: '받기' })).toBeDisabled();
		await expect(dialog.getByRole('link', { name: '받기' })).toHaveCount(0);
		await expect(run).toHaveCount(0);
		await dialog.getByRole('button', { name: '전체 슬라이드 확인' }).click();
		await expect(dialog.locator('summary')).toContainText('슬라이드 3장 · 1장 제외 · 노트 없음');
	} finally {
		await hub?.close();
		await content.cleanup();
	}
});

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { copyExampleContent } from '../helpers/build.ts';
import { deckMenuItem } from '../helpers/deck-menu.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { pageText, readPdf } from '../helpers/pdf.ts';

test('유인물은 각 장의 마지막 모습과 표시 번호만 용지에 차례로 담는다', async ({ page }) => {
	test.setTimeout(150_000);
	const content = await copyExampleContent();
	let hub: Hub | undefined;
	try {
		const segments = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({
			id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: 'Chapter ' + id.toUpperCase() },
			notes: '발표자만 읽는 긴 한글 노트'.repeat(50), ...(id === 'b' && { skip: true }),
			beats: id === 'c' ? [{ at: 0.5, notes: '멈춤점 노트' }, { at: 1 }] : []
		}));
		for (const h of [720, 800]) {
			const id = 'five-' + h;
			const deck = JSON.parse(deckJson({ id, title: '다섯 장 ' + h, canvas: { w: 1280, h }, segments }));
			await putDeck(content.root, id, JSON.stringify({
				...deck, firstPage: 11, runs: [{ id: 'brief', name: '요약', segments: ['d', 'b', 'a', 'c', 'e'] }]
			}));
		}
		const root = join(content.root, 'decks/five-720/requests');
		const id = 'edc47f50-3188-4ad8-8020-1268eb153301';
		await mkdir(root);
		await writeFile(join(root, id + '.json'), JSON.stringify({
			id, at: '2026-12-22T08:00:00Z', target: { segment: 'd' }, text: 'PRIVATE-REQUEST', status: 'open'
		}));
		hub = await startHub({ content: content.root });
		await page.goto(hub.url + '/decks');
		await page.evaluate(() => {
			const id = '1'.repeat(32);
			localStorage.setItem('ph-presenter:mark:1:[false,null,"five-720"]:' + id, JSON.stringify({
				id, deck: 'five-720', workspace: null, baked: false, revision: 'first', run: 'brief', createdAt: 1,
				elapsedMs: 1, clockWaiting: false, target: { at: 0, segment: 0, beat: 0, segmentId: 'd', progress: 0 },
				from: null, memo: 'PRIVATE-MEMO'
			}));
		});
		const dialog = page.getByRole('dialog', { name: '내보내기' });
		const paper = dialog.getByRole('combobox', { name: '용지' });
		const count = dialog.getByRole('combobox', { name: '한 쪽에' });
		const lines = dialog.getByLabel('필기 여백');
		const open = async (h: number) => {
			await (await deckMenuItem(page, '다섯 장 ' + h, '내보내기…')).click();
			await expect(dialog.getByRole('radio', { name: 'HTML' })).toBeChecked();
			await dialog.getByLabel('발표자 노트 포함').check();
			await dialog.getByRole('radio', { name: 'PDF', exact: true }).check();
			await expect(dialog.getByLabel('슬라이드별 PDF')).toBeChecked();
			await expect(paper).toHaveCount(0);
			await dialog.getByLabel('유인물 PDF').check({ timeout: 5_000 });
			await expect(paper).toHaveValue('A4');
			await expect(count).toHaveValue('3');
			await expect(lines).toBeChecked();
			await expect(dialog.locator('summary')).toContainText('슬라이드 5장 · 1장 제외 · 용지 2쪽');
		};
		const receive = async () => {
			const [file] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), dialog.getByRole('button', { name: '받기' }).click()]);
			const bytes = await readFile(await file.path());
			const { title, pages, metadata } = await readPdf(new Uint8Array(bytes));
			expect(title).toMatch(/^다섯 장 \d+$/);
			for (const value of ['발표자만', '멈춤점', 'PRIVATE-REQUEST', 'PRIVATE-MEMO']) {
				expect(bytes.includes(value) || JSON.stringify(metadata).includes(value) || pages.some(row => pageText(row).includes(value))).toBe(false);
			}
			return pages;
		};
		for (const [h, name, width, height] of [[720, 'A4', 595.28, 841.89], [800, 'Letter', 612, 792]] as const) {
			await open(h);
			await paper.selectOption(name);
			await count.selectOption('6');
			await expect(dialog.locator('#pdf-handout-detail')).toContainText('1열 6행');
			await lines.uncheck();
			await expect(dialog.locator('#pdf-handout-detail')).toContainText('2열 3행');
			await count.selectOption('4');
			await expect(dialog.locator('#pdf-handout-detail')).toContainText('2열 2행');
			await count.selectOption('2');
			if (h === 720) await lines.check();
			await expect(dialog.locator('summary')).toContainText('슬라이드 5장 · 1장 제외 · 용지 3쪽');
			const pages = await receive();
			expect(pages.map(pageText)).toEqual(['Chapter A 11 Chapter C 12', 'Chapter D 13 Chapter E 14', 'Chapter F 15']);
			for (const sheet of pages) {
				expect(sheet.width).toBeCloseTo(width, 1);
				expect(sheet.height).toBeCloseTo(height, 1);
			}
		}
		await open(720);
		await dialog.getByRole('combobox', { name: '발표 구성' }).selectOption('brief');
		await dialog.getByLabel('슬라이드 범위 지정').check();
		const range = dialog.getByRole('textbox', { name: '쪽 번호' });
		await expect(range).toHaveValue('11-14');
		await range.fill('13,11');
		await expect(dialog.locator('summary')).toContainText('슬라이드 2장 · 용지 1쪽');
		expect((await receive()).map(pageText)).toEqual(['Chapter D 11 Chapter C 13']);
		await open(720);
		await dialog.getByLabel('슬라이드별 PDF').check();
		await expect(lines).toHaveCount(0);
		expect((await receive()).map(pageText)).toEqual(['Chapter A', 'Chapter C', 'Chapter D', 'Chapter E', 'Chapter F']);
	} finally {
		await hub?.close();
		await content.cleanup();
	}
});

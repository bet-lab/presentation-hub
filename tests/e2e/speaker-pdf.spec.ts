import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { printScript } from '../../src/slices/capture/script.server.ts';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import { deckMenuItem } from '../helpers/deck-menu.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { pageText, readPdf } from '../helpers/pdf.ts';

test('대본의 장면과 이어지는 쪽을 읽고 이어 받은 청중용 PDF 세 가지에서 노트가 빠졌는지 확인한다', async ({ page }, info) => {
	test.setTimeout(150_000);
	const content = await copyExampleContent();
	let hub: Hub | undefined;
	try {
		const title = '발표 연습';
		const korean = '질문을 한 가지씩 읽고 답변을 기다립니다. 그림의 왼쪽과 오른쪽을 비교해 보세요. '.repeat(100);
		const english = 'Read the first question aloud. Pause and ask the audience what they noticed. '.repeat(90);
		const segments = [
			{ id: 'empty' }, { id: 'skip', skip: true, notes: 'SECRET-SKIP' },
			{ id: 'steps', notes: '요약 한 번', beats: [
				{ at: 0.25, notes: '왼쪽 그림' }, { at: 0.5 }, { at: 0.75, notes: '오른쪽 그림' }, { at: 1, notes: '요약 한 번' }
			] },
			{ id: 'korean', notes: '시작 ± 5%\n\n' + korean + '끝입니다.' },
			{ id: 'english', notes: english + 'Done.' },
			{ id: 'outside', notes: 'SECRET-RANGE' }, { id: 'other', notes: 'SECRET-RUN' }
		].map(row => ({ scene: 'title', sceneVersion: 1, seed: 1, props: { title: row.id }, beats: [], ...row }));
		await putDeck(content.root, 'talk', JSON.stringify({
			...JSON.parse(deckJson({ id: 'talk', title, segments })), firstPage: 11,
			runs: [{ id: 'practice', name: '연습', segments: ['steps', 'skip', 'empty', 'outside', 'korean', 'english'] }]
		}));
		const dir = join(content.root, 'decks/talk/requests');
		const id = 'edc47f50-3188-4ad8-8020-1268eb153301';
		await mkdir(dir);
		await writeFile(join(dir, id + '.json'), JSON.stringify({
			id, at: '2026-12-22T08:00:00Z', target: { segment: 'steps' }, text: 'PRIVATE-REQUEST', status: 'open'
		}));
		hub = await startHub({ content: content.root });
		await page.goto(hub.url + '/decks');
		await page.evaluate(() => {
			const scope = { id: '1'.repeat(32), deck: 'talk', workspace: null, baked: false, revision: 'PRIVATE-PRACTICE' };
			const target = { at: 0, segment: 0, beat: 0, segmentId: 'steps', progress: 0 };
			localStorage.setItem('ph-presenter:mark:1:[false,null,"talk"]:' + scope.id, JSON.stringify({
				...scope, run: 'practice', createdAt: 1, elapsedMs: 1, clockWaiting: false, target, from: null, memo: 'PRIVATE-MEMO'
			}));
			localStorage.setItem('ph-presenter:rehearsal:1:[false,null,"talk"]:' + scope.id, JSON.stringify({
				...scope, startedAt: 1, repeats: [], goals: [], editingMs: 0, pausedMs: 0, disconnectedMs: 0,
				stops: [{ ...target, firstMs: 1, retryMs: 0, repeatMs: 0 }]
			}));
		});
		const dialog = page.getByRole('dialog', { name: '내보내기' });
		const pdf = dialog.getByRole('radio', { name: 'PDF', exact: true });
		const script = dialog.getByLabel('대본 PDF');
		const notes = dialog.getByRole('combobox', { name: '노트 범위' });
		const paper = dialog.getByRole('combobox', { name: '용지' });
		const receive = dialog.getByRole('button', { name: '받기' });
		const open = async () => {
			await (await deckMenuItem(page, title, '내보내기…')).click();
			await expect(dialog.getByLabel('HTML')).toBeChecked();
			await pdf.check();
			await expect(dialog.getByLabel('슬라이드별 PDF')).toBeChecked();
			await expect(notes).toHaveCount(0);
		};
		const download = async (name: string, speaker = false) => {
			const [file] = await Promise.all([page.waitForEvent('download', { timeout: 45_000 }), receive.click()]);
			expect(file.suggestedFilename()).toBe(speaker ? 'talk-script.pdf' : 'talk.pdf');
			await file.saveAs(info.outputPath(name + '.pdf'));
			const data = await readPdf(new Uint8Array(await readFile(await file.path())));
			expect(data.title).toBe(title);
			expect(JSON.stringify(data)).not.toMatch(/PRIVATE-|SECRET-SKIP/);
			return data.pages;
		};
		await open();
		await script.check();
		await expect(notes).toHaveValue('all');
		await expect(paper).toHaveValue('A4');
		await expect(dialog.getByTestId('export-name')).toHaveText('talk-script.pdf');
		await dialog.getByLabel('ZIP').check();
		await pdf.check();
		await expect(dialog.getByLabel('슬라이드별 PDF')).toBeChecked();
		await script.check();
		await dialog.getByLabel('발표 구성').selectOption('practice');
		await dialog.getByLabel('슬라이드 범위 지정').check();
		const range = dialog.getByRole('textbox', { name: '쪽 번호' });
		await expect(range).toHaveValue('11-15');
		await range.fill('14,11-12');
		const estimate = async (slides: number) => {
			const summary = dialog.locator('summary');
			await expect(summary).toContainText('슬라이드 ' + slides + '장 · 용지 약 ');
			await expect(summary).toContainText('노트 포함');
			return Number((await summary.innerText()).match(/약 (\d+)쪽/)?.[1]);
		};
		const expected = await estimate(3);
		const pages = await download('korean', true);
		expect(Math.abs(pages.length - expected)).toBeLessThanOrEqual(2);
		expect(pages.length).toBeGreaterThan(1);
		expect(pages[0].width).toBeCloseTo(595.28, 0);
		expect(pages[0].height).toBeCloseTo(842, 0);
		const all = pages.map(pageText);
		expect(all[0]).toMatch(/슬라이드 11.*요약 한 번.*장면 2.*왼쪽 그림.*장면 4.*오른쪽 그림.*슬라이드 12.*슬라이드 14.*시작 ± 5%/);
		expect(all.join(' ')).not.toMatch(/SECRET-|장면 3|장면 5|Done/);
		expect(all.join(' ').match(/요약 한 번/g)).toHaveLength(1);
		for (const text of all.slice(1)) expect(text).toMatch(/^슬라이드 14 \(계속\)/);
		const compact = (s: string) => s.replace(/\s+/g, '');
		expect(compact(all.join('').replaceAll('슬라이드 14 (계속)', ''))).toContain(compact(korean + '끝입니다.'));
		for (const [at, mode] of ['슬라이드별 PDF', '멈춤점별 PDF', '유인물 PDF'].entries()) {
			await open();
			await dialog.getByLabel(mode).check();
			const clean = await download('audience-' + at);
			expect(clean).toHaveLength([6, 10, 2][at]);
			expect(clean.map(pageText).join(' ')).not.toMatch(/요약|그림|질문|audience|SECRET-|skip/);
		}
		await open();
		await script.check();
		await paper.selectOption('Letter');
		await notes.selectOption('noted');
		await dialog.getByLabel('슬라이드 범위 지정').check();
		await range.fill('11');
		await expect(receive).toBeDisabled();
		await range.fill('11,14');
		await expect(dialog.locator('#pdf-list p')).toHaveText(['14english']);
		const letter = await estimate(1);
		const result = await download('letter', true);
		expect(Math.abs(result.length - letter)).toBeLessThanOrEqual(2);
		expect(result[0]).toMatchObject({ width: 612, height: 792 });
		const text = result.map(pageText).join('');
		expect(text).not.toContain('슬라이드 11');
		expect(compact(text.replaceAll('슬라이드 14 (계속)', ''))).toContain(compact(english + 'Done.'));
	} finally {
		await hub?.close();
		await content.cleanup();
	}
});

test('그림이 많아도 인쇄하고 장면 이름표를 그 노트와 같은 쪽에 둔다', async ({ page }) => {
	const font = await readFile(join(HUB, 'src/themes/default/fonts/Pretendard-Regular.subset.woff2'), 'base64');
	// 압축되지 않는 그림 100장이면 브라우저가 한 번에 받는 100MB를 넘는다.
	const picture = new PNG({ width: 720, height: 405 });
	let seed = 1;
	for (let at = 0; at < picture.data.length; at++) picture.data[at] = at % 4 === 3 ? 255 : (seed = seed * 16807 % 2147483647) % 256;
	const shot = PNG.sync.write(picture);
	expect(shot.length * 100).toBeGreaterThan(80_000_000);
	const lines = Array.from({ length: 40 }, (_, at) => '요약 ' + (at + 1)).join('\n');
	const slides = Array.from({ length: 100 }, (_, at) => ({ number: at + 1, text: at ? '' : lines + '\n\n장면 2\n둘째 장면의 첫 줄' }));
	const made = await printScript(page, '사진', { paper: 'A4', font, slides }, slides.map(() => shot));
	const { pages } = await readPdf(made.pdf);
	expect(pages).toHaveLength(made.pages);
	expect(pageText(pages[0])).toMatch(/요약 40$/);
	expect(pageText(pages[1])).toMatch(/^슬라이드 1 \(계속\) 장면 2 둘째 장면의 첫 줄/);
});

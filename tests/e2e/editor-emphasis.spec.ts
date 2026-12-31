import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { bake, offline } from '../helpers/baked-deck.ts';
import { HUB } from '../helpers/build.ts';
import { run } from '../helpers/hub-commands.ts';
import { drawPdf } from '../helpers/pdf.ts';
import { book, button, first, open, test, type Site } from './editor-list-fixture.ts';

const title = '발표 시간은 15분입니다';
const phrase = '15분 발표 뒤 15분 토론';
const picture = '9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc';
const files = Object.fromEntries(await Promise.all(['media/meta/9a/' + picture + '.json', 'media/objects/9a/' + picture]
	.map(async path => [path, await readFile(HUB + '/examples/content/' + path)])));
const deck: DeckJson = { ...book, id: 'emphasis', segments: [
	{ ...first, props: { title } },
	{ ...first, id: 'pair', scene: 'two-column', props: { title: '<b>시간</b> **안내**', points: [phrase, phrase], image: 'media:' + picture, caption: '그림 설명' } }
] };
test.use({ more: { decks: [deck], files, themes: ['with-font'] }, viewport: { width: 1440, height: 900 }, actionTimeout: 15_000 });
test.setTimeout(180_000);
const stage = (page: Page) => page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert])');
const wait = { timeout: 45_000 };
async function select(field: Locator, word: string) {
	await field.focus();
	await field.evaluate((node: HTMLTextAreaElement, word) => {
		const at = node.value.lastIndexOf(word);
		node.setSelectionRange(at, at + word.length);
	}, word);
}
async function stored(page: Page, site: Site) {
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', wait);
	return JSON.parse(await site.git('show', 'HEAD:decks/emphasis/deck.json')) as DeckJson;
}
async function highlighted(heading: Locator) {
	await expect(heading).toHaveText('오늘 ' + title, wait);
	const span = heading.locator('span');
	await expect(span).toHaveText('15분', wait);
	await expect(span).toHaveCSS('color', 'rgb(0, 114, 178)');
	expect(await span.evaluate((node) => Number(getComputedStyle(node).fontWeight) > Number(getComputedStyle(node.parentElement!).fontWeight))).toBe(true);
}

test('제목의 수만 강조한 뒤 앞에 글을 더하고 저장·발표·HTML·PDF로 확인한다', async ({ page, site, browser }) => {
	await open(page, site, deck);
	const field = page.locator('[data-at="/title"]');
	await select(field, '15분');
	await button(page, '굵게').hover();
	await expect(page.locator('[data-slot="tooltip-content"]')).toContainText(/굵게 .*B/);
	await button(page, '굵게').click();
	await button(page, '강조색').click();
	await field.press('Home');
	await page.keyboard.insertText('오늘 ');
	await field.press('Enter');
	await highlighted(stage(page).locator('h1'));
	expect((await stored(page, site)).segments[0].marks).toEqual([{ at: '/title', text: '15분', bold: true, accent: true }]);
	const search = page.getByRole('searchbox', { name: /슬라이드 검색/ });
	await search.fill('오늘 발표 시간은 15분');
	await expect(page.locator('[data-segment-id="a"]')).toBeVisible();
	await expect(page.locator('[data-segment-id="pair"]')).toHaveCount(0);
	await search.clear();
	await page.locator('[data-inspector]').getByText('덱 설정', { exact: true }).click();
	await page.locator('[data-field="theme"]').click();
	await page.getByRole('option', { name: /with-font/i }).click();
	await expect(stage(page).locator('h1 span')).toHaveCSS('color', 'rgb(42, 59, 76)', wait);
	await page.locator('[data-field="title-font"]').click();
	await page.getByRole('option', { name: 'Pretendard' }).click();
	const modified = await stored(page, site);
	expect(modified.theme).toBe('with-font');
	expect(modified.type?.title?.font).toBe('pretendard');
	expect(modified.segments[0].marks).toEqual([{ at: '/title', text: '15분', bold: true, accent: true }]);
	await page.locator('[data-field="theme"]').click();
	await page.getByRole('option', { name: /기본|default/i }).click();
	await highlighted(stage(page).locator('h1'));
	await stored(page, site);
	await page.reload();
	await highlighted(stage(page).locator('h1'));
	const [tab] = await Promise.all([page.waitForEvent('popup'), button(page, '슬라이드 쇼 · 여기부터 (새 탭)').click()]);
	await highlighted(tab.locator('.ph-stage:not([inert]) h1'));
	await tab.close();

	const outDir = join(site.root, '..', 'export');
	const baked = await bake(outDir, deck.id, 'inline', site.root);
	const file = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	try {
		const check = await offline(file, baked);
		const heading = file.locator('.ph-stage:not([inert]) h1');
		await highlighted(heading);
		const box = await heading.locator('span').boundingBox();
		if (!box) throw new Error('강조한 글의 자리가 없습니다.');
		check();
		const out = join(outDir, 'emphasis.pdf');
		const result = await run(process.execPath, ['build/pdf.js', deck.id, '--content', site.root, '--out', out, '--engine', 'chromium'], HUB);
		expect(result.code, result.output).toBe(0);
		const [png] = await drawPdf(page, new Uint8Array(await readFile(out)), 4 / 3);
		const { data, width } = PNG.sync.read(png);
		const xs = [];
		for (let i = 0; i < data.length; i += 4) if (data[i] < 10 && data[i + 1] === 114 && data[i + 2] === 178) xs.push(i / 4 % width);
		expect(xs.length).toBeGreaterThan(100);
		expect(Math.min(...xs)).toBeGreaterThanOrEqual(box.x - 2);
		expect(Math.max(...xs)).toBeLessThanOrEqual(box.x + box.width + 2);
	} finally {
		await file.context().close();
	}
});

test('두 단의 제목과 같은 요점을 구별하고 경계를 걸친 바꾸기는 결과를 먼저 보인다', async ({ page, site }) => {
	await open(page, site, deck);
	await page.locator('[data-segment-id="pair"]').click();
	const heading = stage(page).locator('h2');
	await expect(heading).toHaveText('<b>시간</b> **안내**', wait);
	await select(page.locator('[data-at="/title"]'), '시간');
	await page.keyboard.press('ControlOrMeta+b');
	await expect(heading.locator('span')).toHaveText('시간', wait);
	const point = page.locator('[data-at="/points/1"]');
	await select(point, '15분');
	await button(page, '강조색').click();
	const points = stage(page).locator('li');
	await expect(points.nth(1).locator('span span')).toHaveText('15분', wait);
	await expect(points.first().locator('span span')).toHaveCount(0);
	await select(page.locator('[data-at="/caption"]'), '그림');
	await expect(button(page, '굵게')).toHaveCount(0);
	await page.getByRole('searchbox', { name: /슬라이드 검색/ }).fill('뒤 15분');
	await button(page, '찾아 바꾸기').click();
	await page.getByRole('textbox', { name: '바꿀 말' }).fill('후 20분');
	await button(page, '다음 일치').click();
	await button(page, '바꾸기').click();
	const preview = page.locator('[data-emphasis-preview]');
	await expect(preview).toContainText('15분 발표 후 20분 토론');
	await expect(preview.locator('[title="강조색"]')).toHaveCount(0);
	await button(page, '1곳 바꾸기').click();
	await expect(points.nth(1)).toHaveText('15분 발표 후 20분 토론', wait);
	expect((await stored(page, site)).segments[1].marks).toEqual([{ at: '/title', text: '시간', bold: true }]);
	await button(page, '되돌리기').click();
	await expect(points.nth(1).locator('span span')).toHaveText('15분', wait);
});

test('한글 조합과 줄바꿈 뒤 같은 글을 붙여넣어도 고른 자리만 강조하고 해제한다', async ({ page, site, context }) => {
	await open(page, site, deck);
	const field = page.locator('[data-at="/title"]');
	const heading = stage(page).locator('h1');
	await expect(heading).toHaveText(title, wait);
	const before = PNG.sync.read(await heading.screenshot());
	await select(field, '15분');
	await field.press('ControlOrMeta+Shift+e');
	const span = heading.locator('span');
	await expect(span).toHaveText('15분', wait);
	const after = PNG.sync.read(await heading.screenshot());
	expect([before.width, before.height]).toEqual([after.width, after.height]);
	const [left, right] = await span.evaluate(node => {
		const { x, width } = node.getBoundingClientRect();
		const from = x - node.parentElement!.getBoundingClientRect().x;
		return [Math.floor(from) - 2, Math.ceil(from + width) + 2];
	});
	let different = 0;
	for (let i = 0; i < before.data.length; i += 4) {
		const x = i / 4 % before.width;
		if ((x < left || x > right) && before.data.readUInt32LE(i) !== after.data.readUInt32LE(i)) different++;
	}
	expect(different).toBe(0);
	await field.press('Home');
	const session = await context.newCDPSession(page);
	await session.send('Input.imeSetComposition', { text: '오', selectionStart: 1, selectionEnd: 1 });
	await expect(field).toHaveValue('오' + title);
	await expect(heading).toHaveText(title);
	await session.send('Input.insertText', { text: '오늘' });
	await field.press('Shift+Enter');
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await page.evaluate(() => navigator.clipboard.writeText('15분 전 '));
	await field.press('ControlOrMeta+v');
	await field.press('Enter');
	await expect(field).toHaveValue('오늘\n15분 전 ' + title);
	expect((await stored(page, site)).segments[0].marks).toEqual([{ at: '/title', text: '15분', nth: 2, accent: true }]);
	await expect(span).toHaveText('15분', wait);
	await select(field, '15분');
	await expect(button(page, '강조색')).toHaveAttribute('aria-pressed', 'true');
	await button(page, '강조색').click();
	await expect(span).toHaveCount(0, wait);
	expect((await stored(page, site)).segments[0]).not.toHaveProperty('marks');
});

test('굵게 단축키로 선택한 글만 바꾸고 메뉴와 무대 폭은 유지한다', async ({ page, site }) => {
	await open(page, site, deck);
	const sidebar = page.locator('[data-slot="sidebar"][data-state]');
	const canvas = page.locator('[data-editor-stage]');
	const field = page.locator('[data-at="/title"]');
	await select(field, '15분');
	const state = await sidebar.getAttribute('data-state');
	const width = await canvas.evaluate(node => node.clientWidth);
	await field.press('ControlOrMeta+b');
	await expect(stage(page).locator('h1 span')).toHaveText('15분', wait);
	await stored(page, site);
	expect(await sidebar.getAttribute('data-state')).toBe(state);
	expect(await canvas.evaluate(node => node.clientWidth)).toBe(width);
	await field.blur();
	await page.keyboard.press('ControlOrMeta+b');
	await expect(sidebar).not.toHaveAttribute('data-state', state!);
});

test('선택한 강조를 연속 입력과 음절별 한글 조합으로 바꾸고 경계에서 새 입력은 끊는다', async ({ page, site, context }) => {
	await open(page, site, deck);
	const field = page.locator('[data-at="/title"]');
	const mark = async () => (await stored(page, site)).segments[0].marks?.[0]?.text;
	await select(field, '15분');
	await button(page, '굵게').click();
	await field.pressSequentially('20분');
	await field.press('ArrowLeft');
	await field.press('ArrowRight');
	await field.press('9');
	await field.press('Enter');
	expect.soft(await mark()).toBe('20분');
	await select(field, '20분');
	await field.press('ArrowRight');
	await field.press('1');
	await field.press('Enter');
	expect.soft(await mark()).toBe('20분');
	await select(field, '20분');
	const session = await context.newCDPSession(page);
	for (const syllable of ['십', '분']) {
		await session.send('Input.imeSetComposition', { text: syllable, selectionStart: 1, selectionEnd: 1 });
		await session.send('Input.insertText', { text: syllable });
	}
	await field.press('Enter');
	expect.soft(await mark()).toBe('십분');
	await field.fill(title);
	await field.press('Enter');
	await select(field, '15');
	await button(page, '강조색').click();
	await field.press('ArrowRight');
	await field.press('Backspace');
	await field.press('6');
	await field.press('Enter');
	expect((await stored(page, site)).segments[0].marks?.find(item => item.accent)?.text).toBe('16');
});

test('요점 중간에 같은 낱말을 여러 줄 붙여도 원래 낱말을 따라 나누고 다시 한 칸으로 모은다', async ({ page, site, context }) => {
	await open(page, site, deck);
	await page.locator('[data-segment-id="pair"]').click();
	const point = page.locator('[data-at="/points/1"]');
	await select(point, '15분');
	await button(page, '굵게').click();
	await point.press('ArrowLeft');
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await page.evaluate(() => navigator.clipboard.writeText('15분 시작\n나 '));
	await point.press('ControlOrMeta+v');
	await expect(page.locator('[data-at="/points/2"]')).toHaveValue('나 15분 토론');
	expect.soft((await stored(page, site)).segments[1].marks).toEqual([{ at: '/points/2', text: '15분', bold: true }]);
	await button(page, '한 칸에 모두 넣기').click();
	await expect(point).toHaveValue('15분 발표 뒤 15분 시작\n나 15분 토론');
	expect((await stored(page, site)).segments[1].marks).toEqual([{ at: '/points/1', text: '15분', nth: 3, bold: true }]);
});

test('제목 앞뒤를 쓰는 사이 다른 창에서 저장한 굵기를 함께 담는다', async ({ page, site, context }) => {
	const other = await context.newPage();
	await open(other, site, deck);
	await open(page, site, deck);
	const field = page.locator('[data-at="/title"]');
	await field.focus();
	await field.press('Home');
	await page.keyboard.insertText('새 ');
	await field.press('End');
	await page.keyboard.insertText('요');
	await select(other.locator('[data-at="/title"]'), '15분');
	await button(other, '굵게').click();
	const marks = [{ at: '/title', text: '15분', bold: true }];
	expect((await stored(other, site)).segments[0].marks).toEqual(marks);
	await field.press('Enter');
	const saved = (await stored(page, site)).segments[0];
	expect(saved.props.title).toBe('새 ' + title + '요');
	expect(saved.marks).toEqual(marks);
	await expect(stage(page).locator('h1 span')).toHaveText('15분', wait);
});

test('확정 전 되돌리기와 다시 하기는 그때의 글과 굵기를 함께 살린다', async ({ page, site }) => {
	await open(page, site, deck);
	const field = page.locator('[data-at="/title"]');
	await select(field, '15분');
	await button(page, '굵게').click();
	await stored(page, site);
	await field.press('End');
	await page.keyboard.insertText('요');
	await select(field, '15분');
	await field.press('Backspace');
	await field.press('ControlOrMeta+z');
	await expect(field).toHaveValue(title + '요');
	await field.press('Enter');
	const marks = [{ at: '/title', text: '15분', bold: true }];
	expect((await stored(page, site)).segments[0].marks).toEqual(marks);

	await field.press('End');
	await field.press('1');
	await select(field, '15분');
	await page.keyboard.insertText('20');
	await field.press('ControlOrMeta+z');
	await expect(field).toHaveValue(title + '요1');
	await field.press('ControlOrMeta+Shift+z');
	await expect(field).toHaveValue(title.replace('15분', '20') + '요1');
	await select(field, '20');
	await expect(button(page, '굵게')).toHaveAttribute('aria-pressed', 'true');
	await field.press('ControlOrMeta+z');
	await field.press('End');
	await field.press('2');
	await field.press('ControlOrMeta+Shift+z');
	await expect(field).toHaveValue(title + '요12');
	await field.press('Enter');
	expect((await stored(page, site)).segments[0].marks).toEqual(marks);
});

const folder = 'themes/paper-register/';
const paperFiles = Object.fromEntries(await Promise.all([
	'theme.css', 'fonts/LICENSE.txt', 'fonts/Pretendard-Medium.subset.woff2', 'fonts/Pretendard-Bold.subset.woff2'
].map(async path => [folder + path, await readFile(HUB + '/examples/content/' + folder + path)])));

test.describe('종이 색인', () => {
	const paper: DeckJson = { ...deck, theme: 'paper-register', segments: [{ ...first, props: { title },
		marks: [{ at: '/title', text: '15분', bold: true }] }] };
	test.use({ more: { decks: [paper], files: paperFiles } });

	test('더 굵은 파일이 없는 제목은 기존 굵게만 풀고 이유를 보인다', async ({ page, site }) => {
		await open(page, site, paper);
		const heading = stage(page).locator('h1');
		await expect(heading.locator('span')).toHaveText('15분', wait);
		const before = await heading.screenshot();
		const field = page.locator('[data-at="/title"]');
		await select(field, '15분');
		const bold = button(page, '굵게');
		await bold.click();
		await expect(heading.locator('span')).toHaveCount(0, wait);
		expect((await heading.screenshot()).equals(before)).toBe(true);
		await expect(bold).toHaveAttribute('aria-disabled', 'true');
		await bold.focus();
		await expect(page.locator('[data-slot="tooltip-content"]')).toContainText('더 굵은 글자');
		await select(field, '15분');
		await field.press('ControlOrMeta+b');
		await button(page, '강조색').click();
		expect((await stored(page, site)).segments[0].marks).toEqual([{ at: '/title', text: '15분', accent: true }]);
	});

	test('600과 bolder가 모두 700 파일을 고르면 굵기를 더하지 않는다', async ({ page, site }) => {
		await open(page, site, paper);
		const heading = stage(page).locator('h1');
		await expect(heading.locator('span')).toHaveText('15분', wait);
		await heading.evaluate(async node => {
			const rules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]);
			const medium = rules.find(rule => rule instanceof CSSFontFaceRule &&
				rule.style.fontWeight === '500' && rule.style.fontFamily.includes('paper-register__body'))!;
			const style = document.createElement('style');
			style.textContent = medium.cssText.replace('paper-register__body', 'paper-register__heading');
			document.head.append(style);
			node.style.fontWeight = '600';
			await document.fonts.load('600 32px paper-register__heading');
		});
		await expect(heading).toHaveCSS('font-weight', '600');
		await select(page.locator('[data-at="/title"]'), '발표');
		await expect(button(page, '굵게')).toHaveAttribute('aria-disabled', 'true');
	});

	test('굵게가 막힌 제목에서 더 넓게 골라도 기존 굵기를 푼다', async ({ page, site }) => {
		await open(page, site, paper);
		await expect(stage(page).locator('h1 span')).toHaveText('15분', wait);
		const field = page.locator('[data-at="/title"]');
		await select(field, title);
		await expect(button(page, '굵게')).toHaveAttribute('aria-pressed', 'true');
		await field.press('ControlOrMeta+b');
		await expect(button(page, '굵게')).toHaveAttribute('aria-disabled', 'true');
		expect((await stored(page, site)).segments[0]).not.toHaveProperty('marks');
	});
});

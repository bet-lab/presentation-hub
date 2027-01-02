import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { bake, offline, ready } from '../helpers/baked-deck.ts';
import { copyExampleContent, tempDir } from '../helpers/build.ts';
import { putDeck } from '../helpers/decks.ts';
import { book, button, first, format, open, test } from './editor-list-fixture.ts';

const show: DeckJson = {
	...book, id: 'show', title: '행사 안내',
	segments: [first, { ...first, id: 'b', skip: true }, { ...first, id: 'c', props: { title: '먼저 보일 장' } }],
	runs: [{ id: 'short', name: '안내', segments: ['c', 'b', 'a'] }, { id: 'none', name: '제외한 장', segments: ['b'] }]
};
const recovery: DeckJson = {
	...book, id: 'recovery',
	segments: [first, { ...first, id: 'b', scene: 'section', props: { index: '2', title: '가운데', subtitle: '안내' } }, { ...first, id: 'c' }]
};
test.use({ more: { decks: [show, recovery] } });
test.describe.configure({ timeout: 120_000 });

async function at(page: Page, index: number) {
	// 다시 연 창의 주소에는 화면이 뜨기 전부터 자리가 적혀 있다.
	await page.waitForFunction(i => '__deck' in window && location.hash.endsWith('&at=' + i), index, { timeout: 10_000 });
	await ready(page);
}

test('준비창에서 고른 구성과 시간으로 두 바퀴 돌고 반복을 끝내면 일반 발표와 연습으로 돌아간다', async ({ page, site }) => {
	await open(page, site, show);
	await button(page, '발표 준비').click();
	const run = page.getByRole('combobox', { name: '발표 구성' });
	await run.selectOption('none');
	const start = button(page, '저장본으로 발표');
	const loop = page.getByRole('checkbox', { name: '자동 반복' });
	await expect(loop).not.toBeChecked();
	await loop.check();
	await expect(start).toBeDisabled();
	await run.selectOption('short');
	const seconds = page.getByRole('spinbutton', { name: '기본 표시 시간(초)' });
	await expect(seconds).toHaveValue('5');
	for (const value of ['', '0', '-1']) {
		await seconds.fill(value);
		await expect(start).toBeDisabled();
	}
	await seconds.fill('1');
	const [stage] = await Promise.all([page.waitForEvent('popup'), start.click()]);
	await at(stage, 2);
	expect(new URL(stage.url()).searchParams.get('loop')).toBe('1');
	await stage.keyboard.press('k');
	const [view] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
	await expect(view.locator('.ph-presenter')).toHaveAttribute('data-link', 'linked', { timeout: 30_000 });
	await expect(view.locator('.ph-presenter-segment')).toHaveCount(2);
	await view.locator('.ph-rehearsal').click();
	await expect(button(view, '연습 시작')).toBeDisabled();
	await view.keyboard.press('Escape');
	await stage.bringToFront();
	await stage.keyboard.press('k');
	for (const index of [0, 2, 0, 2]) {
		await at(stage, index);
		await expect(view.locator('.ph-presenter-place-now')).toHaveText(index === 2 ? '1' : '2');
	}
	await stage.keyboard.press('x');
	expect(new URL(stage.url()).searchParams.has('loop')).toBe(false);
	await view.locator('.ph-rehearsal').click();
	await expect(button(view, '연습 시작')).toBeEnabled();
	await stage.waitForTimeout(1300);
	expect(stage.url()).toMatch(/&at=2$/);
	await button(page, '발표 준비').click();
	await expect(loop).not.toBeChecked();
	await run.selectOption('short');
	const [manual] = await Promise.all([page.waitForEvent('popup'), start.click()]);
	await at(manual, 2);
	await manual.waitForTimeout(1300);
	expect(manual.url()).toMatch(/&at=2$/);
	expect(await readFile(join(site.root, 'decks/show/deck.json'), 'utf8')).toBe(format(show));
});

test('직접 넘기면 새로 세고 확대와 일시정지가 모두 풀리거나 펜을 놓으면 이어 센다. 레이저는 넘김을 막지 않는다', async ({ page, site }) => {
	await page.goto(site.url + '/decks/show/present?run=short&loop=2');
	await at(page, 2);
	await page.waitForTimeout(1200);
	await page.keyboard.press('ArrowRight');
	await at(page, 0);
	await page.waitForTimeout(1200);
	expect(page.url()).toMatch(/&at=0$/);
	await page.keyboard.press('z');
	await page.mouse.click(480, 330);
	await expect(page.locator('html')).toHaveAttribute('data-zoom', 'on');
	await page.keyboard.press('k');
	await page.keyboard.press('z');
	await expect(page.locator('html')).not.toHaveAttribute('data-zoom');
	await page.waitForTimeout(2200);
	expect(page.url()).toMatch(/&at=0$/);
	await page.keyboard.press('k');
	await expect(page).toHaveURL(/&at=2$/, { timeout: 1600 });
	await page.keyboard.press('d');
	await expect(page.locator('.ph-drawing')).toHaveAttribute('data-tool', 'pen');
	await page.mouse.move(400, 300);
	await page.mouse.down();
	await page.mouse.move(520, 380, { steps: 5 });
	await page.waitForTimeout(2200);
	expect(page.url()).toMatch(/&at=2$/);
	await page.mouse.up();
	await page.keyboard.press('l');
	await expect(page.locator('.ph-drawing')).toHaveAttribute('data-tool', 'laser');
	await at(page, 0);
	await expect(page.locator('.ph-drawing svg g')).toHaveCount(0);
	await page.keyboard.press('x');
});

for (const mode of ['inline', 'folder'] as const) {
	test(mode + ' 파일을 오프라인으로 두 바퀴 돌 때 분할한 장의 영상과 단계가 처음부터 다시 흐른다', async ({ page }) => {
		const content = await copyExampleContent();
		const out = await tempDir('ph-loop-');
		try {
			const demo: DeckJson = JSON.parse(await readFile(join(content.root, 'decks/demo/deck.json'), 'utf8'));
			const [front, title, , back] = demo.segments;
			front.beats = [{ at: 0.2, dur: 100 }, { at: 0.6, dur: 120, auto: 500 }];
			back.beats = [{ at: 1, dur: 100, auto: 500 }];
			title.enter = { kind: 'fade', dur: 120 };
			demo.segments = [front, title, back];
			await putDeck(content.root, demo.id, format(demo));
			const baked = await bake(out.dir, demo.id, mode, content.root);
			const check = await offline(page, { ...baked, url: baked.url + '?loop=0.8' });
			const video = page.locator('.ph-stage:not([inert]) video');
			const time = () => video.evaluate((el: HTMLVideoElement) => el.currentTime);
			for (let round = 0; round < 2; round++) {
				await at(page, 0);
				expect(await time()).toBeLessThan(0.6);
				await at(page, 1);
				expect(await time()).toBeGreaterThan(0.6);
				for (const index of [2, 3, 4, 5, 0]) await at(page, index);
			}
			await page.keyboard.press('x');
			expect(new URL(page.url()).searchParams.has('loop')).toBe(false);
			await page.waitForTimeout(1000);
			expect(page.url()).toMatch(/&at=0$/);
			check();
		} finally {
			await out.cleanup();
			await content.cleanup();
		}
	});
}

test('이웃 장의 장면 요청이 끊겼다가 돌아오면 그 장을 다시 보여 주고 계속 돈다', async ({ page, site }) => {
	let failed = 0;
	let restored = false;
	await page.route('**/scenes/section-*.js*', route => {
		if (restored) return route.continue();
		failed++;
		return route.abort();
	});
	await page.goto(site.url + '/decks/recovery/present?loop=1');
	await expect.poll(() => failed).toBeGreaterThan(0);
	await page.waitForTimeout(3000);
	restored = true;
	await at(page, 1);
	await expect(page.locator('.ph-stage:not([inert])')).toContainText('가운데');
	await at(page, 2);
	await at(page, 0);
});

test.describe('손가락으로 자동 반복 조작', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

	test('두 창의 단추를 누르고 닫힌 발표 화면을 같은 시간으로 다시 연다', async ({ page, site }) => {
		await page.goto(site.url + '/decks/show/present?run=short&loop=30');
		await at(page, 2);
		const pause = button(page, '자동 반복 일시정지');
		await expect(pause).toHaveAttribute('data-tip', /K/);
		await expect(pause).not.toHaveAttribute('data-shown');
		await page.touchscreen.tap(195, 420);
		await pause.tap();
		const [view] = await Promise.all([page.waitForEvent('popup'), button(page, '발표자 보기').tap()]);
		await button(view, '자동 반복 이어 하기').tap();
		await expect(pause).toHaveCount(1);
		await button(view, '자동 반복 일시정지').tap();
		await expect(button(page, '자동 반복 이어 하기')).toHaveCount(1);
		for (const win of [page, view]) {
			for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
				await win.setViewportSize(size);
				const tools = win.locator('.ph-loop-toggle, .ph-loop-end');
				await expect(tools).toHaveCount(2);
				const boxes = await tools.evaluateAll(items => items.map(el => el.getBoundingClientRect().toJSON()));
				expect(boxes[0].y).toBe(boxes[1].y);
				for (const box of boxes) {
					expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
					expect(box.x).toBeGreaterThanOrEqual(0);
					expect(box.right).toBeLessThanOrEqual(size.width);
				}
			}
		}
		await page.close();
		const reopen = button(view, '발표 화면 다시 열기');
		const [stage] = await Promise.all([view.waitForEvent('popup'), reopen.tap()]);
		await at(stage, 2);
		expect(new URL(stage.url()).searchParams.get('loop')).toBe('30');
		await button(view, '자동 반복 끝내기').tap();
		await expect(stage).not.toHaveURL(/loop=/);
		for (const win of [stage, view]) await expect(button(win, '자동 반복 끝내기')).toHaveCount(0);
	});
});

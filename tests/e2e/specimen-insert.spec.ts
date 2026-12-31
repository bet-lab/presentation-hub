/** 견본은 템플릿만 고른다. 편집기에서 대상 덱에 그려 보고 한 장을 확정한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { HUB } from '../helpers/build.ts';
import { putDeck } from '../helpers/decks.ts';
import { drawn } from '../helpers/hub-editing.ts';
import { button, experiment, test } from '../helpers/library-e2e.ts';
import { NIGHT, PAPER, readyStage, stop, WAIT } from '../helpers/theme-e2e.ts';

const specimen = '/themes?theme=' + NIGHT + '&view=detail&large=1&lang=ko&height=800&stop=13';
const summary = (page: Page) => page.locator('[data-target-summary="specimen"]');
const dialog = (page: Page) => page.getByRole('dialog', { name: '슬라이드 추가' });
const saved = (page: Page) => expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 90_000 });
const preview = (page: Page) => dialog(page).locator('iframe[data-drawn-segment]');
const writes = (page: Page) => {
	const sent: string[] = [];
	page.on('request', (request) => {
		if (request.method() === 'PUT') sent.push(request.headers()['x-deck-operations']);
	});
	return sent;
};

async function choose(page: Page, id: string) {
	await button(summary(page), '슬라이드 추가').click();
	await dialog(page).getByLabel('대상 덱').selectOption(id);
	await button(dialog(page), '미리보기').click();
	await expect(preview(page)).toBeVisible({ timeout: WAIT });
}

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: WAIT });
test.setTimeout(150_000);

test('라이브 덱의 언어·비율·테마로 보고 중간에 한 장만 넣는다. 다시 열거나 앞뒤로 가도 늘지 않는다', async ({ page, library }) => {
	const { root, git } = library.repo;
	const file = join(root, 'themes', PAPER, 'theme.json');
	await writeFile(file, (await readFile(file, 'utf8')).replace('\t\t"ko",\n\t\t"en"\n', '\t\t"ko"\n'));
	const segments = ['a', 'b'].map((id) => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: [] }));
	await putDeck(root, 'report', JSON.stringify({ v: 1, id: 'report', title: 'Report', theme: PAPER, language: 'en', canvas: { w: 1280, h: 720 }, segments }));
	await git('add', '--all');
	await git('commit', '--quiet', '-m', '영어 덱');
	const hub = await library.start();
	const sent = writes(page);
	const read = async (): Promise<DeckJson> => (await page.request.get(hub.url + '/api/decks/report')).json();
	await page.goto(hub.url + specimen);
	await readyStage(page, NIGHT, 13);
	await choose(page, 'report');
	await expect(dialog(page)).toContainText('종이 색인');
	await expect(dialog(page)).toContainText('영어 글자가 다른 글꼴로 보일 수 있습니다.');
	await expect(preview(page).contentFrame().locator('html')).toHaveAttribute('lang', 'en');
	await expect(preview(page).contentFrame().locator('.ph-stage:not([inert]) .ph-theme')).toHaveAttribute('data-theme', PAPER);
	const box = await preview(page).boundingBox();
	expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(16 / 9, 2);
	await dialog(page).getByLabel('넣을 위치').selectOption('after:a');
	await expect(preview(page)).toBeVisible();
	expect(sent).toEqual([]);
	await button(dialog(page), '슬라이드 추가').dblclick();
	await expect(page).toHaveURL((url) => !url.searchParams.has('template'));
	await saved(page);
	const after = await read();
	expect(after).toMatchObject({ theme: PAPER, language: 'en' });
	expect(after.segments.filter((_, i) => i !== 1)).toEqual(segments);
	const added = after.segments[1];
	expect(added.scene).toBe('timeline');
	expect(added.props).toEqual(JSON.parse(await readFile(join(HUB, 'src/scenes/timeline/preview.json'), 'utf8')));
	expect(added.source).toBeUndefined();
	expect(added.notes).toBeFalsy();
	await drawn(page, added.id);
	await page.reload();
	await drawn(page, added.id);
	await page.goBack();
	await readyStage(page, NIGHT, 13);
	await page.goForward();
	await drawn(page, added.id);
	expect((await read()).segments).toEqual(after.segments);
	expect(sent).toEqual(['insert']);
});

test('비교용 구성과 읽기 전용 공간은 까닭을 적고, 주소로 온 잘못된 템플릿도 넣지 않는다', async ({ page, library }) => {
	const sent = writes(page);
	await page.goto(specimen);
	await readyStage(page, NIGHT, 13);
	await expect(summary(page)).toContainText('읽기 전용');
	await expect(button(summary(page), '슬라이드 추가')).toHaveCount(0);
	await page.goto('/decks/demo/edit?template=timeline');
	await expect(dialog(page)).toContainText('읽기 전용', { timeout: WAIT });
	const hub = await library.start();
	await page.goto(hub.url + specimen);
	await readyStage(page, NIGHT, 13);
	await stop(page).selectOption('6');
	await expect(summary(page)).toContainText('비교용 구성');
	await expect(button(summary(page), '슬라이드 추가')).toHaveCount(0);
	for (const scene of ['unknown', 'free-layout', 'sample-card', 'timeline&scene=cover']) {
		await page.goto(hub.url + '/decks/demo/edit?template=' + scene);
		await expect(dialog(page)).toContainText('추가할 수 없는 템플릿', { timeout: WAIT });
		await expect(button(dialog(page), '슬라이드 추가')).toHaveCount(0);
	}
	expect(sent).toEqual([]);
});

test('미리보기를 새로고침하고 취소해도 원래 견본으로 돌아간다', async ({ page, library }) => {
	const hub = await library.start();
	await page.goto(hub.url + specimen);
	await readyStage(page, NIGHT, 13);
	const from = page.url();
	await choose(page, 'demo');
	await expect(page).toHaveURL((url) => url.searchParams.has('segment'));
	await page.reload();
	await expect(preview(page)).toBeVisible({ timeout: WAIT });
	await button(dialog(page), '취소').click();
	await expect(page).toHaveURL(from);
	await readyStage(page, NIGHT, 13);
	const add = button(summary(page), '슬라이드 추가');
	await expect(add).toBeFocused();
	// 창을 다시 열지 않고 앞뒤로만 오가도 같은 자리로 돌아온다
	await page.goForward();
	await expect(preview(page)).toBeVisible({ timeout: WAIT });
	await button(dialog(page), '취소').click();
	await expect(page).toHaveURL(from);
	await readyStage(page, NIGHT, 13);
	await expect(add).toBeFocused();
});

test('덱 목록이 늦게 오는 동안 다른 곳을 눌렀으면 초점을 옮기지 않는다', async ({ page, library }) => {
	const hub = await library.start();
	await page.goto(hub.url + specimen);
	await readyStage(page, NIGHT, 13);
	await choose(page, 'demo');
	const decks = Promise.withResolvers<void>();
	await page.route('**/decks.json', async (route) => {
		await decks.promise;
		await route.continue();
	});
	await button(dialog(page), '취소').click();
	await readyStage(page, NIGHT, 13);
	await stop(page).press('Shift');
	decks.resolve();
	await expect(button(summary(page), '슬라이드 추가')).toBeVisible();
	await expect(stop(page)).toBeFocused();
});

test('취소 뒤 늦게 나타난 단추에 한 번만 돌아간다. 도형 배치를 지나 표지로 넘겨도 초점과 스크롤을 지킨다', async ({ page, library }) => {
	await page.setViewportSize({ width: 1000, height: 600 });
	const hub = await library.start();
	await page.goto(hub.url + specimen);
	await readyStage(page, NIGHT, 13);
	const add = button(summary(page), '슬라이드 추가');
	await add.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	const y = await page.evaluate(() => scrollY);
	expect(y).toBeGreaterThan(0);
	await choose(page, 'demo');
	const decks = Promise.withResolvers<void>();
	await page.route('**/decks.json', async (route) => {
		await decks.promise;
		await route.continue();
	});
	await button(dialog(page), '취소').click();
	await readyStage(page, NIGHT, 13);
	await expect(add).toHaveCount(0);
	decks.resolve();
	await expect(add).toBeFocused();
	await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0);
	await stop(page).focus();
	await page.evaluate(() => window.scrollTo(0, 0));
	await stop(page).selectOption('6');
	await expect(summary(page)).toContainText('비교용 구성');
	await stop(page).selectOption('0');
	await readyStage(page, NIGHT, 0);
	await expect(add).toBeVisible();
	await expect(stop(page)).toBeFocused();
	expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('주소로 연 미리보기를 Escape로 닫으면 현재 슬라이드로 돌아간다', async ({ page, library }) => {
	const hub = await library.start();
	await page.goto(hub.url + '/decks/demo/edit?template=timeline');
	await expect(preview(page)).toBeVisible({ timeout: WAIT });
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);
	await expect(page.locator('[data-segment-id][aria-pressed="true"]')).toBeFocused();
	await expect(page).toHaveURL((url) => !url.searchParams.has('template'));

	// 같은 주소를 고쳐 쓰는 슬라이드 선택은 남고, 가져오기 창은 다시 열리지 않는다.
	await page.locator('[data-segment-id="local-rule"]').click();
	await drawn(page, 'local-rule');
	await button(page, '슬라이드 추가').click();
	const browser = page.locator('[data-editor-list] [data-scene-browser]');
	await browser.getByRole('radio', { name: /^만든 슬라이드/ }).click();
	await button(browser, '여러 장 고르기').click();
	await expect(page.getByRole('dialog', { name: '다른 덱에서 슬라이드 가져오기' })).toBeVisible();
	await page.reload();
	await drawn(page, 'local-rule');
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

test.describe('휴대폰', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	test('실험에서 취소하면 보던 견본으로 돌아온다. 추가는 한 번에 되돌린다', async ({ page, library }) => {
		const hub = await library.start();
		const lab = await experiment(hub, library.repo, 'lab');
		const read = async (): Promise<DeckJson> => (await page.request.get(hub.url + '/api/w/lab/decks/demo')).json();
		const before = await read();
		const sent = writes(page);
		await page.goto(lab.url + specimen);
		await readyStage(page, NIGHT, 13);
		await button(summary(page), '슬라이드 추가').evaluate((el) => el.scrollIntoView({ block: 'center' }));
		const y = await page.evaluate(() => scrollY);
		expect(y).toBeGreaterThan(0);
		const from = page.url();
		await choose(page, 'demo');
		await expect(dialog(page)).toBeInViewport({ ratio: 1 });
		expect(await dialog(page).locator('button, select').evaluateAll((items) => items.every((el) => el.getBoundingClientRect().height >= 44))).toBe(true);
		await button(dialog(page), '취소').tap();
		await expect(page).toHaveURL(from);
		await readyStage(page, NIGHT, 13);
		await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0);
		expect(sent).toEqual([]);
		await choose(page, 'demo');
		await dialog(page).getByLabel('넣을 위치').selectOption('first');
		await button(dialog(page), '슬라이드 추가').tap();
		await saved(page);
		const after = await read();
		expect(after.segments[0].scene).toBe('timeline');
		await drawn(page, after.segments[0].id);
		await button(page, '되돌리기').tap();
		await saved(page);
		expect(await read()).toEqual(before);
		expect((await (await page.request.get(hub.url + '/api/decks/demo')).json()).segments).toEqual(before.segments);
	});
});

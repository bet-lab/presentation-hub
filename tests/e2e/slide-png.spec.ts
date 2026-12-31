import { glob, readFile, rename, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { withCaptureBrowser } from '../../src/platform/capture-browser.server.ts';
import { unmigratedInPage } from '../../src/slices/capture/stops.server.ts';
import { contentRepo, gitIn, type ContentRepo } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

let content: ContentRepo;
let hub: Hub;
const title = { id: 'title', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '처음' }, beats: [] };
test.describe.configure({ timeout: 150_000 });

test.beforeAll(async () => {
	content = await contentRepo();
	await putDeck(content.root, 'paper', deckJson({ id: 'paper', title: '수정', segments: [
		{ ...title, skip: true, id: 'skip' }, { ...title, notes: '화면에 보이지 않는 글' }
	] }));
	const lost = {
		...title, scene: 'full-image', sceneVersion: 3, props: { image: 'media:' + '0'.repeat(64), caption: '생명 게임', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 }
	};
	const old = { ...title, scene: 'chart', sceneVersion: 99, props: { title: '관측', form: 'bar', categories: ['봄', '여름'], series: [], values: [[13, 24]] } };
	for (const [id, broken] of [['lost', lost], ['old', old]] as const) {
		await putDeck(content.root, id, deckJson({ id, title: '그림', segments: [
			broken, { ...title, id: 'second' }, { ...title, id: 'third' }, { ...title, id: 'fourth' }
		] }));
		await putDeck(content.root, id + '-next', deckJson({ id: id + '-next', title: '그림', segments: [
			{ ...title, id: 'first' }, { ...title, id: 'second' }, broken
		] }));
	}
	await content.git('add', 'decks');
	await content.git('commit', '-qm', '제외한 슬라이드');
	const draft = await content.addWorktree('draft', 'draft');
	await putDeck(draft, 'demo', deckJson({ id: 'demo', title: '실험', canvas: { w: 1280, h: 800 }, segments: [title] }));
	await gitIn(draft)('commit', '-qam', '실험의 화면 비율');
	const home = dirname(content.root);
	hub = await startHub({
		content: content.root, cacheDir: join(home, 'cache'),
		env: { HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', HUB_AUTOSAVE_MS: '120000', pnpm_config_offline: 'true' }
	});
});

test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

const dialog = (page: Page) => page.getByRole('dialog', { name: 'PNG로 저장' });
async function show(page: Page, id: string) {
	const row = page.locator('[data-group="' + id + '"]');
	await row.hover({ timeout: 45_000 });
	await row.getByTitle('슬라이드 메뉴').click();
	await page.getByRole('menuitem', { name: 'PNG로 저장' }).click({ timeout: 5000 });
	await expect(dialog(page)).toBeVisible();
}

async function download(page: Page, name: string, button = '받기') {
	const [file] = await Promise.all([
		page.waitForEvent('download', { timeout: 60_000 }),
		dialog(page).getByRole('button', { name: button }).click()
	]);
	expect(file.suggestedFilename()).toBe(name);
	return PNG.sync.read(await readFile(await file.path()));
}

test('라이브에서 중간과 마지막 장면을 각각 두 배로 찍는다', async ({ page }) => {
	await page.goto(hub.url + '/decks/demo/edit');
	await page.locator('[data-editor-list] [data-stop="1"]').click();
	await show(page, 'board-rules');
	await expect(dialog(page)).toContainText('2560 × 1440');
	await dialog(page).getByLabel(/지금 보는 장면/).check();
	const middle = await download(page, 'demo-1-2.png');
	await show(page, 'board-rules');
	await expect(dialog(page).getByLabel(/마지막 모습/)).toBeChecked();
	const last = await download(page, 'demo-1-4.png');
	for (const png of [middle, last]) expect([png.width, png.height]).toEqual([2560, 1440]);
	expect(last.data.equals(middle.data)).toBe(false);
});

test('실험의 한 장은 고르는 칸 없이 16:10으로 받는다', async ({ page }) => {
	await page.goto(hub.url + '/w/draft/decks/demo/edit');
	await show(page, 'title');
	await expect(dialog(page).getByRole('radio')).toHaveCount(0);
	await expect(dialog(page)).toContainText('2560 × 1600');
	const png = await download(page, 'demo-1-1.png');
	expect([png.width, png.height]).toEqual([2560, 1600]);
});

test('제외한 장은 막고, 저장하지 않은 글을 사본으로 찍는다. 사본을 잃어도 저장본은 주지 않는다', async ({ page }) => {
	const file = join(content.root, 'decks/paper/deck.json');
	const before = await readFile(file, 'utf8');
	await page.goto(hub.url + '/decks/paper/edit');
	await show(page, 'skip');
	await expect(dialog(page)).toContainText('다시 포함');
	await expect(dialog(page).getByRole('button', { name: '받기' })).toHaveCount(0);
	await page.keyboard.press('Escape');
	await show(page, 'title');
	const saved = await download(page, 'paper-2-1.png');
	let writes = 0;
	await page.route('**/api/decks/paper', (route) => {
		if (route.request().method() !== 'PUT') return route.continue();
		writes++;
		return route.fulfill({ status: 503 });
	});
	const field = page.getByRole('textbox', { name: '제목', exact: true });
	await field.fill('새로 쓴 제목', { timeout: 10_000 });
	await field.blur();
	// 편집기의 자동 저장을 먼저 거절한다. 사본 준비와 재시도가 저장을 다시 보내면 안 된다.
	await expect.poll(() => writes, { timeout: 10_000 }).toBe(1);
	await show(page, 'title');
	await expect(dialog(page)).toContainText('저장하지 않은 변경');
	await page.route('**/api/decks/paper/present', (route) => route.fulfill({ status: 201, json: { copy: '0'.repeat(64) } }), { times: 1 });
	await dialog(page).getByRole('button', { name: '받기' }).click();
	await expect(dialog(page).getByRole('alert')).toContainText('편집본을 열 수 없습니다');
	await page.route('**/api/decks/paper/present', (route) => route.fulfill({
		status: 422, json: { message: '그림이나 영상을 읽지 못해 발표를 열지 않았습니다. 파일의 형식을 확인해 주세요.' }
	}), { times: 1 });
	await dialog(page).getByRole('button', { name: '다시 시도' }).click();
	await expect(dialog(page).getByRole('alert')).toHaveText('그림이나 영상을 읽지 못해 PNG를 만들지 못했습니다. 파일의 형식을 확인해 주세요.');
	await page.route('**/api/decks/paper/present', (route) => route.fulfill({
		status: 500, json: { message: '발표할 덱을 준비하지 못했습니다. 다시 시도해 주세요.' }
	}), { times: 1 });
	await dialog(page).getByRole('button', { name: '다시 시도' }).click();
	await expect(dialog(page).getByRole('alert')).toHaveText('편집본을 준비하지 못했습니다. 다시 시도해 주세요.');
	const edited = await download(page, 'paper-2-1.png', '다시 시도');
	expect(edited.data.equals(saved.data)).toBe(false);
	expect(await readFile(file, 'utf8')).toBe(before);
	expect(writes).toBe(1);
});

test('다른 파일을 만들 때 기다리다가 취소하면 다시 청하지 않는다', async ({ page }) => {
	await page.goto(hub.url + '/decks/paper/edit');
	await show(page, 'title');
	await page.clock.install();
	let tries = 0;
	await page.route('**/decks/paper/export', (route) => {
		tries++;
		return route.fulfill({ status: 429 });
	});
	await dialog(page).getByRole('button', { name: '받기' }).click();
	await expect(dialog(page).getByRole('status')).toContainText('다른 파일');
	await page.clock.fastForward(2100);
	await expect.poll(() => tries).toBeGreaterThan(1);
	await dialog(page).getByRole('button', { name: '취소' }).click();
	const left = tries;
	await page.clock.fastForward(2200);
	expect(tries).toBe(left);
});

test('그림을 못 읽으면 그 장을 알리고 파일을 주지 않는다', async ({ page }) => {
	await page.goto(hub.url + '/decks/lost/edit');
	await show(page, 'title');
	const pending = page.waitForResponse('**/decks/lost/export');
	await dialog(page).getByRole('button', { name: '받기' }).click();
	const response = await pending;
	expect(response.status()).toBe(409);
	expect(response.headers()['content-disposition']).toBeUndefined();
	await expect(dialog(page).getByRole('alert')).toContainText('1번 슬라이드에서 그림');
});

test('깨진 글꼴 파일을 대신 그린 화면은 주지 않고 복구한 뒤 다시 찍는다', async ({ page }) => {
	await page.goto(hub.url + '/decks/paper/edit');
	await show(page, 'title');
	const cache = join(dirname(content.root), 'cache');
	const player = await page.locator('[data-editor-stage] iframe').first().getAttribute('src');
	const generation = player?.match(/\/g\/([a-f0-9]{16})\//)?.[1];
	expect(generation).toBeTruthy();
	const files = await Array.fromAsync(glob(`generations/${generation}/themes/default/fonts/*.woff2`, { cwd: cache }));
	expect(files.length).toBeGreaterThan(0);
	const font = join(cache, files[0]);
	await rename(font, font + '.original');
	try {
		await writeFile(font, 'broken');
		await dialog(page).getByRole('button', { name: '받기' }).click();
		await expect(dialog(page).getByRole('alert')).toContainText(/2번 슬라이드.*글꼴/, { timeout: 45_000 });
	} finally {
		await rename(font + '.original', font);
	}
	await download(page, 'paper-2-1.png', '다시 시도');
});

async function exportFrom(page: Page, id: string) {
	const base = hub.url + '/decks/' + id;
	const generation = (await (await page.request.get(base + '/capture')).text()).match(/\/g\/([a-f0-9]{16})\//)?.[1];
	const tag = (await page.request.get(hub.url + '/api/decks/' + id)).headers().etag;
	expect(generation).toBeTruthy();
	return (segment: string, beat = 0) => page.request.post(base + '/export', {
		data: { format: 'png', generation, source: { tag }, segment, beat }
	});
}

for (const [id, reason] of [['lost', '그림이나 영상'], ['old', '버전']] as const) {
	test(`다른 장의 ${reason} 문제는 건너뛰고 그 장을 골랐을 때만 번호와 까닭을 알린다`, async ({ page }) => {
		const first = await exportFrom(page, id);
		expect((await first('fourth')).status()).toBe(200);
		const next = await exportFrom(page, id + '-next');
		expect((await next('second')).status()).toBe(200);
		const failed = await next('title');
		expect(failed.status()).toBe(409);
		expect(failed.headers()['content-disposition']).toBeUndefined();
		expect(await failed.text()).toMatch(new RegExp('3번 슬라이드.*' + reason));
	});
}

test('버전을 옮기지 못한 안내 상자가 보일 때만 해당 슬라이드의 id를 받는다', async ({ page }) => {
	await page.goto(hub.url + '/decks/old-next/capture');
	await page.evaluate(async () => { await window.__deck.ready(); await window.__deck.seek(1); await window.__deck.ready(); });
	// 다음 장을 미리 그려 둔 안내 상자가 이미 문서에 있다
	await expect(page.locator('[data-unmigrated-scene]')).toHaveCount(1);
	expect(await page.evaluate(unmigratedInPage)).toBeNull();
	await page.evaluate(async () => { await window.__deck.seek(2); await window.__deck.ready(); });
	expect(await page.evaluate(unmigratedInPage)).toMatchObject({ segmentId: 'title', text: expect.stringContaining('chart') });
});

test('여러 장면과 이어 가기에서 바로 연 그림은 처음부터 넘긴 그림과 화소가 같다', async ({ page }) => {
	const png = await exportFrom(page, 'demo');
	await withCaptureBrowser('chromium', (withPage) => withPage({ w: 1280, h: 720 }, async (screen) => {
		await screen.goto(hub.url + '/decks/demo/capture');
		await screen.evaluate(() => window.__deck.ready());
		// 첫 장의 중간 장면, 같은 part로 이어 가는 넷째 장의 첫 장면과 중간 장면.
		for (let at = 1; at <= 7; at++) {
			await screen.evaluate(async (index) => { await window.__deck.seek(index); await window.__deck.ready(); }, at);
			if (at !== 1 && at !== 6 && at !== 7) continue;
			const reference = PNG.sync.read(await screen.screenshot());
			const result = at === 1 ? await png('board-rules', 1) : await png('board-life', at - 6);
			expect(result.status()).toBe(200);
			const direct = PNG.sync.read(await result.body());
			expect(direct.data.equals(reference.data), String(at)).toBe(true);
		}
	}), 2);
});

/** 덱의 화면 비율과 구간의 맞춤, 덱 전체 글자를 바꾼 결과를 저장된 파일과 새 창에서 본다. */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { button, select, stage, test } from '../helpers/editor-controls.ts';
import { loaded, tabTo } from '../helpers/library-e2e.ts';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(150_000);

const wait = { timeout: 45_000 };
const wide = { w: 1280, h: 720 };
const radio = (root: Page | Locator, name: string) => root.getByRole('radio', { name, exact: true });
const settings = (page: Page) => radio(page.locator('[data-inspector]'), '덱 설정').click();
const ratio = (page: Page) => page.locator('[data-ratio]');
const fits = (page: Page) => page.locator('[data-ratio-fit]');
const searching = (page: Page) => page.locator('[data-ratio-search]');
const made = (deck: DeckJson) => Object.fromEntries(deck.segments.map(({ id, canvas }) => [id, canvas]));

/** 제목 한 장과 화면을 끝까지 채운 그림 한 장 */
async function edgeDeck(deck: DeckJson) {
	const props = JSON.parse(await readFile(join(HUB, 'src/scenes/full-image/preview.json'), 'utf8'));
	deck.segments = [
		...deck.segments.filter(({ id }) => id === 'local-rule'),
		{ id: 'whole', scene: 'full-image', sceneVersion: 1, seed: 1, props, beats: [] }
	];
}

/** 그림을 붙든다. 목록이 받아 둔 그림은 찾기가 캐시에서 읽을 수 있어, 덱을 열기 전에 걸어 목록의 요청도 함께 붙든다 */
async function hold(page: Page) {
	let release = () => {};
	let count = 0;
	const held = new Promise<void>((done) => { release = done; });
	await page.route('**/decks/demo/thumbnails/*?*', async (route) => {
		count++;
		await held;
		// 취소한 요청은 이어 보낼 수 없다
		await route.continue().catch(() => undefined);
	});
	return { release, count: () => count };
}

test('화면 비율을 바꾸면 끝까지 찬 구간만 다시 그리고, 되돌리기 한 번에 처음 파일이다', async ({ page, controls }) => {
	await controls.open(edgeDeck);
	await settings(page);
	await expect(fits(page)).toHaveCount(0);
	await controls.roundTrip('setCanvas', () => radio(ratio(page), '16:10').click(), async (tab, deck, changed) => {
		expect(deck.canvas).toEqual({ w: 1280, h: changed ? 800 : 720 });
		expect(made(deck)).toEqual(changed ? { 'local-rule': wide, whole: { ...wide, fit: 'redraw' } } : {});
		// 목록의 그림도 덱의 새 비율로 다시 찍는다
		const picture = tab.locator('[data-editor-list] [data-stop="1"] [data-picture] img');
		await loaded(picture);
		expect(await picture.evaluate((image: HTMLImageElement) => Math.round(1280 * image.naturalHeight / image.naturalWidth)))
			.toBe(changed ? 800 : 720);
		await settings(tab);
		await expect(radio(ratio(tab), changed ? '16:10' : '16:9')).toBeChecked();
		await expect(fits(tab)).toHaveCount(changed ? 1 : 0);
		if (!changed) return;
		await expect(fits(tab)).toContainText('16:9로 만든 구간 2개');
		await expect(radio(fits(tab), '구간마다 맞춤')).toBeChecked();
		await expect(fits(tab)).toContainText('1개는 모양 그대로 가운데에 놓고, 그림이 화면 끝에 닿는 1개는 다시 그립니다.');
	});
});

test('찾는 중에 취소하거나 덱을 고치면 비율을 바꾸지 않는다', async ({ page, controls }) => {
	const { release, count } = await hold(page);
	await controls.open(edgeDeck);
	await settings(page);
	const next = radio(ratio(page), '16:10');
	await next.click();
	const stop = button(searching(page), '취소');
	await expect(searching(page)).toContainText(/그림이 화면 끝에 닿는 구간을 찾는 중입니다\.\s*0\/2/);
	// 목록의 그림 둘과 찾기의 그림 둘
	await expect.poll(count, wait).toBe(4);
	await expect(next).toBeDisabled();
	await expect(stop).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(searching(page)).toHaveCount(0);
	await expect(radio(ratio(page), '16:9')).toBeChecked();
	await expect(radio(ratio(page), '16:9')).toBeFocused();
	await controls.unchanged();

	// 이력은 덱 설정의 자리를 쓴다. 찾기를 거두어, 보던 판에 비율을 적지 않는다
	await next.click();
	await expect(searching(page)).toBeVisible();
	await button(page, '이력').click();
	await expect(page.locator('[data-version]').first()).toBeVisible(wait);
	await button(page, '이력 닫기').click();
	await settings(page);
	await expect(searching(page)).toHaveCount(0);
	await expect(radio(ratio(page), '16:9')).toBeChecked();
	await controls.unchanged();

	await next.click();
	await expect(searching(page)).toBeVisible();
	await controls.save('setDeck', async () => {
		await page.getByRole('textbox', { name: '덱 제목' }).fill('찾는 사이에 고친 제목');
		await page.keyboard.press('Enter');
		await expect(page.getByText('찾는 동안 덱이 바뀌었습니다. 다시 누르세요.')).toBeVisible();
	}, (_, deck) => {
		expect(deck.canvas).toEqual(wide);
		expect(deck.title).toBe('찾는 사이에 고친 제목');
		return Promise.resolve();
	});
	await expect(searching(page)).toHaveCount(0);
	release();
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('찾는 동안 다른 손이 덱을 저장하면 비율을 바꾸지 않고 저장도 충돌하지 않는다', async ({ page, controls }) => {
	const { release, count } = await hold(page);
	await controls.open(edgeDeck);
	await settings(page);
	await radio(ratio(page), '16:10').click();
	await expect.poll(count, wait).toBe(4);
	// 이 탭이 새 덱을 받기 전에 그림의 답이 먼저 온다
	let reload = () => {};
	const late = new Promise<void>((done) => { reload = done; });
	await page.route('**/api/decks/demo', async (route) => {
		if (route.request().method() === 'GET') await late;
		await route.fallback();
	});
	const origin = new URL(page.url()).origin;
	const api = origin + '/api/decks/demo';
	const opened = await page.request.get(api);
	const theirs: DeckJson = { ...await opened.json(), title: '다른 손이 저장한 제목' };
	const saved = await page.request.put(api, { headers: { 'if-match': opened.headers().etag, origin }, data: theirs, timeout: 90_000 });
	expect(saved.status(), await saved.text()).toBe(204);
	release();
	await expect(page.getByText('찾는 동안 덱이 바뀌었습니다. 다시 누르세요.')).toBeVisible(wait);
	await expect(searching(page)).toHaveCount(0);
	reload();
	await expect(page.getByRole('textbox', { name: '덱 제목' })).toHaveValue(theirs.title, wait);
	await expect(radio(ratio(page), '16:9')).toBeChecked();
	await expect(page.locator('[data-save-banner]')).toHaveCount(0);
	await controls.unchanged();
	const file: DeckJson = JSON.parse(await readFile(join(controls.repo.root, 'decks/demo/deck.json'), 'utf8'));
	expect(file).toEqual(theirs);
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('찾는 동안 덱이 지워지면 비율을 바꾸지 않는다', async ({ page, controls }) => {
	const { release, count } = await hold(page);
	await controls.open(edgeDeck);
	await settings(page);
	await radio(ratio(page), '16:10').click();
	await expect.poll(count, wait).toBe(4);
	await rm(join(controls.repo.root, 'decks/demo/deck.json'));
	release();
	await expect(page.getByText('찾는 동안 덱이 바뀌었습니다. 다시 누르세요.')).toBeVisible(wait);
	await expect(searching(page)).toHaveCount(0);
	await expect(radio(ratio(page), '16:9')).toBeChecked();
	await controls.unchanged();
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('찾는 동안 연 설정 창과 적던 값은 비율이 바뀐 뒤에도 남고 저장된다', async ({ page, controls }) => {
	const { release, count } = await hold(page);
	await controls.open(edgeDeck);
	await settings(page);
	await radio(ratio(page), '16:10').click();
	await expect.poll(count, wait).toBe(4);
	await button(page, '구간 설정').click();
	const dialog = page.getByRole('dialog', { name: '구간 설정' });
	await dialog.getByLabel('범위 시작').fill('0.1');
	await controls.save('setCanvas', async () => { release(); }, (_, deck) => {
		expect(deck.canvas.h).toBe(800);
		return Promise.resolve();
	});
	await expect(dialog.getByLabel('범위 시작')).toHaveValue('0.1');
	await controls.save('setRange', () => button(dialog, '범위 적용').click(), (_, deck) => {
		expect(deck.segments[0]?.range).toEqual([0.1, 1]);
		return Promise.resolve();
	});
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('찾는 동안 그리던 요청 영역도 어긋날 수 있는 자리로 센다', async ({ page, controls }) => {
	const { release, count } = await hold(page);
	await controls.open(edgeDeck);
	await settings(page);
	await radio(ratio(page), '16:10').click();
	await expect.poll(count, wait).toBe(4);
	await button(page, '영역 선택').click();
	await expect(button(page, '영역 확정')).toBeEnabled();
	await controls.save('setCanvas', async () => {
		release();
		await expect(page.getByText('열린 요청 1건의 자리가 어긋날 수 있습니다.')).toBeVisible(wait);
	}, (_, deck) => {
		expect(deck.canvas.h).toBe(800);
		return Promise.resolve();
	});
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('단추가 꺼지거나 사라지면 초점은 옆이나 고른 단추로 간다', async ({ page, controls }) => {
	const { release, count } = await hold(page);
	await controls.open(async (deck) => {
		await edgeDeck(deck);
		deck.type = { scale: 1.45 };
	});
	await settings(page);
	const [smaller, larger, reset] = ['전체 글자 작게', '전체 글자 크게', '테마 값으로'].map((name) => button(page, name));
	const press = async (target: Locator) => {
		await target.focus();
		await page.keyboard.press('Enter');
	};
	await press(larger);
	await expect(larger).toBeDisabled();
	await expect(smaller).toBeFocused();
	await press(reset);
	await expect(reset).toBeDisabled();
	await expect(larger).toBeFocused();
	await smaller.focus();
	for (let left = 6; left; left--) await page.keyboard.press('Enter');
	await expect(smaller).toBeDisabled();
	await expect(larger).toBeFocused();
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', wait);

	// 다른 탭에 다녀오면 비율 칸이 새로 그려진다
	const away = async () => {
		await radio(page.locator('[data-inspector]'), '노트').click();
		await settings(page);
		await button(searching(page), '취소').focus();
	};
	await press(radio(ratio(page), '16:10'));
	await expect.poll(count).toBeGreaterThanOrEqual(4);
	await away();
	await page.keyboard.press('Enter');
	await expect(radio(ratio(page), '16:9')).toBeFocused();
	await press(radio(ratio(page), '16:10'));
	await away();
	release();
	await expect(radio(ratio(page), '16:10')).toBeChecked(wait);
	await expect(radio(ratio(page), '16:10')).toBeFocused();
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('그림을 다 읽지 못하면 모두 모양 그대로 두고 알린다', async ({ page, controls }) => {
	await page.route('**/decks/demo/thumbnails/1?*', (route) => route.fulfill({ status: 503 }));
	await controls.open(edgeDeck);
	await settings(page);
	await controls.save('setCanvas', async () => {
		await radio(ratio(page), '16:10').click();
		await expect(page.getByText('그림을 다 확인하지 못해 모두 만든 모양 그대로 두었습니다. 아래에서 구간마다 고칠 수 있습니다.')).toBeVisible(wait);
	}, (_, deck) => {
		expect(made(deck)).toEqual({ 'local-rule': wide, whole: wide });
		return Promise.resolve();
	});
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('구간 하나의 화면 맞춤을 바꾸면 이어진 구간이 함께 바뀌고, 덱 설정에서 한 번에 되돌린다', async ({ page, controls }) => {
	await controls.open((deck) => {
		deck.canvas = { w: 1280, h: 800 };
		for (const segment of deck.segments) segment.canvas = { w: 1280, h: 720 };
	});
	const panel = page.locator('[data-segment-fit]');
	await expect(panel).toContainText('16:9로 만든 구간입니다. 이어진 구간이 함께 바뀝니다.');
	await controls.roundTrip('setFit', () => radio(panel, '다시 그리기').click(), async (tab, deck, changed) => {
		const redraw = { ...wide, fit: 'redraw' };
		expect(made(deck)).toEqual({ 'board-rules': changed ? redraw : wide, 'local-rule': wide, 'rule-30': wide, 'board-life': changed ? redraw : wide });
		await expect(radio(tab.locator('[data-segment-fit]'), changed ? '다시 그리기' : '모양 그대로')).toBeChecked();
	});
	await select(page, 'rule-30');
	await expect(panel).toContainText('16:9로 만든 구간입니다.');
	await expect(panel).not.toContainText('이어진 구간이');

	// 단추 묶음은 첫 단추로 들어가 화살표로 옮기고 Enter로 고른다
	await settings(page);
	await tabTo(page, radio(fits(page), '구간마다 맞춤'));
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowRight');
	await expect(radio(fits(page), '다시 그리기')).toBeFocused();
	await controls.save('setFit', () => page.keyboard.press('Enter'), (_, deck) => {
		expect(deck.segments.every(({ canvas }) => canvas?.fit === 'redraw')).toBe(true);
		return Promise.resolve();
	});
	await expect(fits(page)).toContainText('새 비율에 맞춰 다시 배치합니다.');
});

test('덱 전체 글자를 바꾸면 무대의 글자가 따라오고, 테마 값으로 누르면 처음 파일이다', async ({ page, controls }) => {
	await controls.open((deck) => { deck.segments = deck.segments.filter(({ id }) => id === 'rule-30'); });
	const original = await controls.repo.git('show', 'HEAD:decks/demo/deck.json');
	const heading = (tab: Page) => stage(tab).getByRole('heading').first();
	const px = (tab: Page) => heading(tab).evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
	const weight = (tab: Page) => heading(tab).evaluate((node) => getComputedStyle(node).fontWeight);
	const before = await px(page);
	const heavy = await weight(page);
	await settings(page);
	await expect(button(page, '테마 값으로')).toBeDisabled();
	await controls.save('setDeck', () => button(page, '전체 글자 크게').click(), async (tab, deck) => {
		const scale = deck.type?.scale ?? 1;
		expect(scale).toBeGreaterThan(1);
		await expect.poll(() => px(tab)).toBeCloseTo(before * scale, 1);
	});
	await controls.save('setDeck', async () => {
		await page.getByLabel('제목 굵기').click();
		await page.getByRole('option', { name: /400/ }).click();
	}, async (tab, deck) => {
		expect(deck.type?.title).toEqual({ weight: 400 });
		await expect.poll(() => weight(tab)).toBe('400');
	});
	await controls.save('setDeck', () => button(page, '테마 값으로').click(), async (tab, deck) => {
		expect(deck.type).toBeUndefined();
		await expect.poll(() => px(tab)).toBeCloseTo(before, 1);
		expect(await weight(tab)).toBe(heavy);
	});
	expect(await controls.repo.git('show', 'HEAD:decks/demo/deck.json')).toBe(original);
});

test('화면의 자리를 가리키는 열린 요청이 있으면 비율을 바꾼 뒤 알린다', async ({ page, controls }) => {
	const request = (id: string, status: 'open' | 'done') => ({
		id, at: '2026-12-22T01:00:00.000Z', status, target: { segment: 'whole', region: { x: 80, y: 140, w: 600, h: 90 } },
		text: '그림의 왼쪽을 확인해 주세요.', ...(status === 'done' ? { reply: '확인했습니다.' } : {})
	});
	await controls.open(async (deck) => {
		await edgeDeck(deck);
		const dir = join(controls.repo.root, 'decks/demo/requests');
		await mkdir(dir, { recursive: true });
		for (const pin of [request('83581f51-61ad-4ac4-b882-201a8342c816', 'open'), request('83581f51-61ad-4ac4-b882-201a8342c817', 'done')]) {
			await writeFile(join(dir, pin.id + '.json'), JSON.stringify(pin));
		}
	});
	const original = await controls.repo.git('show', 'HEAD:decks/demo/deck.json');
	await settings(page);
	await controls.save('setCanvas', async () => {
		await radio(ratio(page), '16:10').click();
		await expect(page.getByText('열린 요청 1건의 자리가 어긋날 수 있습니다.')).toBeVisible(wait);
	}, (_, deck) => {
		expect(deck.canvas.h).toBe(800);
		return Promise.resolve();
	});
	// 비율 단추에 초점이 있어도 단축키 한 번으로 모두 돌아온다
	await controls.save('undo', () => page.keyboard.press('ControlOrMeta+z'), (_, deck) => {
		expect(deck.canvas).toEqual(wide);
		return Promise.resolve();
	});
	expect(await controls.repo.git('show', 'HEAD:decks/demo/deck.json')).toBe(original);
});

test('읽기 전용에서는 비율과 맞춤, 덱 전체 글자를 바꿀 수 없다', async ({ page, controls }) => {
	await controls.open((deck) => {
		deck.canvas = { w: 1280, h: 800 };
		deck.type = { scale: 1.1 };
		for (const segment of deck.segments) segment.canvas = { w: 1280, h: 720 };
	});
	await page.route('**/api/decks/demo', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, headers: { ...response.headers(), 'x-deck-writable': '0' } });
	});
	await page.reload();
	await expect(page.locator('[data-inspector]').getByText('읽기 전용', { exact: true })).toBeVisible();
	await expect(radio(page.locator('[data-segment-fit]'), '다시 그리기')).toBeDisabled();
	await settings(page);
	await expect(radio(ratio(page), '16:9')).toBeDisabled();
	await expect(radio(fits(page), '모양 그대로')).toBeDisabled();
	for (const name of ['전체 글자 작게', '전체 글자 크게', '테마 값으로']) await expect(button(page, name)).toBeDisabled();
	await expect(page.getByLabel('제목 글꼴')).toBeDisabled();
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test.describe('손가락으로 쓰는 좁은 화면', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('비율과 맞춤, 글자 단추의 높이가 44px 이상이고 화면 밖으로 나가지 않는다', async ({ page, controls }) => {
		await controls.open((deck) => {
			deck.canvas = { w: 1280, h: 800 };
			deck.type = { scale: 1.1 };
			for (const segment of deck.segments) segment.canvas = { w: 1280, h: 720 };
		});
		const targets = async (root: Locator) => {
			const boxes = await root.locator('button').evaluateAll((nodes) => nodes.map((node) => {
				const { left, right, height } = node.getBoundingClientRect();
				return { name: node.getAttribute('aria-label') ?? node.textContent.trim(), left, right, height };
			}));
			expect(boxes.length).toBeGreaterThan(0);
			for (const { name, left, right, height } of boxes) {
				expect(height, name).toBeGreaterThanOrEqual(44);
				expect(left, name).toBeGreaterThanOrEqual(0);
				expect(right, name).toBeLessThanOrEqual(390);
			}
		};
		await targets(page.locator('[data-segment-fit]'));
		await settings(page);
		await targets(page.locator('[data-deck-ratio]'));
		await targets(page.locator('[data-deck-type]'));
	});
});

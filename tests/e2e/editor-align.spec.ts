/** 자유 배치의 상자 여럿을 골라 맞추고 간격을 나누며, 끄는 동안 이웃에 맞는 자리를 안내한다. 놓인 자리는 플레이어가 그린 그림에서 재고, 저장한 뒤 새 탭에서 다시 잰다. */
import { expect, type Page } from '@playwright/test';
import { button, select, stage, test } from '../helpers/editor-controls.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(180_000);

const base = { rotation: 0, group: 0, appear: 0 };
const words = { ...base, kind: 'text', x: 60, y: 40, width: 500, height: 60, text: '규칙', color: '--color-text-primary', font: '--font-sans' };
/** 크기가 저마다 다르다 */
let photos = [[60, 200, 320, 180], [520, 260, 200, 260], [900, 230, 240, 120]].map(([x, y, width, height]) => ({ ...base, kind: 'image', x, y, width, height, src: '', alt: '', fit: 'whole', zoom: 1, centerX: 0.5, centerY: 0.5 }));
const block = (x: number, y: number, width: number, height: number, more: object = {}) =>
	({ ...base, kind: 'shape', x, y, width, height, shape: 'rect', fill: '--color-accent', stroke: '--color-accent', ...more });
const turned = [block(80, 200, 200, 100), block(420, 300, 200, 100, { rotation: 90 }), block(820, 260, 200, 100, { rotation: 30 })];
/** 가운데 상자의 양쪽 간격이 같은 자리는 x 525다. 8px 격자로는 520이나 528이다 */
const apart = [block(60, 200, 320, 180), block(430, 260, 200, 260), block(870, 230, 240, 120)];
const apartTurned = [block(60, 200, 320, 180, { rotation: 30 }), block(430, 260, 200, 260, { rotation: 15 }), block(870, 230, 240, 120, { rotation: 90 })];
const tight = [block(100, 200, 200, 100), block(220, 260, 300, 100), block(420, 320, 200, 100)];

test.beforeEach(async ({ page, controls }) => {
	await controls.open((deck) => {
		const row = deck.segments.find(({ id }) => id === 'rule-30');
		if (!row) throw new Error('그림이 든 슬라이드가 없다');
		photos = photos.map((photo) => ({ ...photo, src: String(row.props.image) }));
		const free = (id: string, boxes: object[]) => ({ id, scene: 'free-layout', sceneVersion: 3, seed: 1, props: { boxes: JSON.parse(JSON.stringify(boxes)) }, beats: [] });
		deck.segments = [free('one', [words, ...photos]), free('turned', turned), free('tight', tight), free('two', []), row, free('apart', apart), free('apart-turned', apartTurned)];
	});
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
});

const tools = (page: Page) => page.locator('[data-slot="free-layout-tools"]');
const cover = (page: Page) => page.getByRole('application', { name: '편집 화면' });
const picked = (page: Page, ...indexes: number[]) => indexes.length ? expect(tools(page)).toHaveAttribute('data-picked', indexes.join(' ')) :
	expect(tools(page)).not.toHaveAttribute('data-picked');
const open = async (page: Page, id: string) => {
	await select(page, id);
	await expect(button(page, '격자 맞춤')).toBeEnabled();
};
/** 무대에서 그 상자의 가운데를 누른다 */
async function press(page: Page, index: number) {
	const box = await stage(page).locator(`[data-box="${index}"]`).boundingBox();
	if (!box) throw new Error('상자가 없다');
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
async function pick(page: Page, ...indexes: number[]) {
	await press(page, indexes[0]);
	await page.keyboard.down('Shift');
	for (const index of indexes.slice(1)) await press(page, index);
	await page.keyboard.up('Shift');
	await picked(page, ...indexes);
}
const align = async (page: Page, name: string, by?: '고른 상자끼리' | '슬라이드 기준') => {
	const trigger = button(page, '정렬');
	await trigger.click();
	if (by) {
		await page.getByRole('menuitemradio', { name: by }).click();
		if (!await page.getByRole('menu').isVisible()) await trigger.click();
	}
	await page.getByRole('menuitem', { name }).click();
};
const outlines = (page: Page) => stage(page).locator('[data-box]').first().evaluate((node) => {
	const root = node.closest<HTMLElement>('.ph-theme');
	if (!root) return null;
	const all = root.getBoundingClientRect(), scale = all.width / root.offsetWidth;
	const round = (value: number) => Math.round(value / scale * 100) / 100;
	return [...root.querySelectorAll('[data-box]')].map((box) => {
		const { left, top, right, bottom } = box.getBoundingClientRect();
		return { left: round(left - all.left), top: round(top - all.top), right: round(right - all.left), bottom: round(bottom - all.top) };
	});
});
/** 플레이어가 그린 상자의 보이는 외곽을 슬라이드의 px로 잰다. 화면 배율이 달라도 같은 수가 나온다. 새 그림으로 갈리는 순간의 옛 상자를 잡았으면 다시 잰다 */
async function seen(page: Page) {
	for (let tries = 0; tries < 20; tries++) {
		const rows = await outlines(page);
		if (rows) return rows;
	}
	throw new Error('무대가 없다');
}
const gaps = (rows: Awaited<ReturnType<typeof seen>>, from: 'left' | 'top', to: 'right' | 'bottom') => {
	const sorted = rows.toSorted((a, b) => a[from] - b[from]);
	return sorted.slice(1).map((row, at) => Math.round((row[from] - sorted[at][to]) * 100) / 100);
};

test('크기가 다른 그림 셋만 골라 위를 맞추고 가로 간격을 같게 하면 저장한 뒤에도 그대로이고, 글 상자는 움직이지 않는다', async ({ page, controls }) => {
	await open(page, 'one');
	await pick(page, 0, 1);
	// 글 상자를 빼고 나머지 그림을 더한다
	await page.keyboard.down('Shift');
	for (const index of [0, 2, 3]) await press(page, index);
	await page.keyboard.up('Shift');
	await picked(page, 1, 2, 3);
	await expect(stage(page).locator('[data-layout-selection]')).toHaveCount(3);
	await expect(stage(page).locator('[data-layout-handle]')).toHaveCount(0);
	await expect(tools(page).getByRole('status')).toHaveText('3개 선택');
	await controls.unchanged();

	await controls.save('setProps', () => align(page, '위쪽 맞춤'), async (tab, deck) => {
		expect(deck.segments[0].props.boxes).toEqual([words, ...photos.map((photo) => ({ ...photo, y: 200 }))]);
		await open(tab, 'one');
		await picked(tab);
	});
	await picked(page, 1, 2, 3);
	await controls.roundTrip('setProps', () => align(page, '가로 간격 같게'), async (tab, deck, changed) => {
		expect(deck.segments[0].props.boxes).toEqual([words, { ...photos[0], y: 200 }, { ...photos[1], x: changed ? 540 : 520, y: 200 }, { ...photos[2], y: 200 }]);
		await open(tab, 'one');
		const [text, ...rows] = await seen(tab);
		expect(text).toEqual({ left: 60, top: 40, right: 560, bottom: 100 });
		expect(new Set(rows.map(({ top }) => top))).toEqual(new Set([200]));
		expect(gaps(rows, 'left', 'right')).toEqual(changed ? [160, 160] : [140, 180]);
	});
	await picked(page, 1, 2, 3);
	// 하나만 골라도 슬라이드에는 맞출 수 있다
	await press(page, 3);
	await picked(page, 3);
	await align(page, '오른쪽 맞춤');
	await expect.poll(async () => (await seen(page))[3].right).toBe(1280);
});

test('회전한 상자는 보이는 외곽으로 맞추고, 화면 배율이 달라도 같은 자리에 놓는다', async ({ page }) => {
	const results: number[][] = [];
	for (const width of [1440, 1100]) {
		await page.setViewportSize({ width, height: 900 });
		await open(page, 'turned');
		await pick(page, 0, 1, 2);
		await align(page, '위쪽 맞춤', '고른 상자끼리');
		await expect.poll(async () => new Set((await seen(page)).map(({ top }) => top)).size).toBe(1);
		await align(page, '가로 간격 같게');
		await expect.poll(async () => {
			const [a, b] = gaps(await seen(page), 'left', 'right');
			return Math.abs(a - b);
		}).toBeLessThan(0.03);
		await align(page, '아래쪽 맞춤', '슬라이드 기준');
		await expect.poll(async () => Math.max(...(await seen(page)).map(({ bottom }) => Math.abs(bottom - 720)))).toBeLessThan(0.03);
		results.push((await seen(page)).flatMap((row) => Object.values(row)));
		for (let times = 0; times < 3; times++) await button(page, '되돌리기').click();
		await expect(button(page, '되돌리기')).toBeDisabled();
	}
	for (const [at, value] of results[0].entries()) expect(Math.abs(results[1][at] - value)).toBeLessThan(0.03);
});

test('자리가 모자라면 까닭을 알리고 상자를 그대로 둔다', async ({ page, controls }) => {
	await open(page, 'tight');
	await pick(page, 0, 1, 2);
	const before = await seen(page);
	await align(page, '가로 간격 같게');
	await expect(page.getByText('상자가 겹치지 않으려면 가로로 180px이 더 필요해 옮기지 않았습니다.')).toBeVisible();
	expect(await seen(page)).toEqual(before);
	await picked(page, 0, 1, 2);
	await controls.unchanged();
});

test('키보드만으로 골라 더하고 빼고, 맞추고, 되돌리고, 선택을 푼다', async ({ page, controls }) => {
	await open(page, 'one');
	await cover(page).focus();
	const before = await seen(page);
	// 위에 그린 것부터 들른다. 셋을 더한 뒤 글 상자까지 더했다가 뺀다
	await page.keyboard.press('Enter');
	for (let times = 0; times < 3; times++) await page.keyboard.press('Shift+Enter');
	await picked(page, 3, 2, 1, 0);
	await page.keyboard.press('Shift+ ');
	await picked(page, 3, 2, 1);
	await expect(cover(page)).toBeFocused();
	for (let tries = 0; tries < 12 && !await button(page, '정렬').evaluate((node) => node === document.activeElement); tries++) await page.keyboard.press('Tab');
	await expect(button(page, '정렬')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('menu')).toBeVisible();
	for (let tries = 0; tries < 12 && !await page.getByRole('menuitem', { name: '위쪽 맞춤' }).evaluate((node) => node === document.activeElement); tries++) await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect.poll(async () => (await seen(page)).slice(1).map(({ top }) => top)).toEqual([200, 200, 200]);
	await expect(button(page, '정렬')).toBeFocused();
	await page.keyboard.press('ControlOrMeta+z');
	await expect.poll(() => seen(page)).toEqual(before);
	await controls.unchanged();
	await picked(page, 3, 2, 1);
	await cover(page).focus();
	await page.keyboard.press('Escape');
	await picked(page);
	await expect(stage(page).locator('[data-layout-selection]')).toHaveCount(0);
	await controls.unchanged();
});

test('고른 여럿을 함께 끌고, 복제하고, 잘라 다른 슬라이드에 붙이고, 지운다', async ({ page, controls }) => {
	await open(page, 'one');
	await pick(page, 3, 1);
	const box = await stage(page).locator('[data-box="1"]').boundingBox();
	const scale = (await stage(page).boundingBox())!.width / 1280;
	const [x, y] = [box!.x + box!.width / 2, box!.y + box!.height / 2];
	const move = async () => {
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x + 40 * scale, y + 60 * scale, { steps: 6 });
	};
	const before = await seen(page);
	await move();
	await expect.poll(async () => (await seen(page))[3].top).not.toBe(before[3].top);
	await page.keyboard.press('Escape');
	await expect.poll(() => seen(page)).toEqual(before);
	await page.mouse.up();
	await controls.unchanged();
	await picked(page, 3, 1);
	await move();
	await page.mouse.up();
	await expect(button(page, '되돌리기')).toBeEnabled();
	const after = await seen(page);
	expect([after[0], after[2]]).toEqual([before[0], before[2]]);
	expect(after[3].left - before[3].left).toBeCloseTo(after[1].left - before[1].left, 1);
	expect(after[3].top - before[3].top).toBeCloseTo(after[1].top - before[1].top, 1);
	expect(after[1].left - before[1].left).toBeGreaterThan(30);
	await button(page, '되돌리기').click();
	await expect.poll(() => seen(page)).toEqual(before);
	await controls.unchanged();

	await controls.roundTrip('setProps', () => page.keyboard.press('ControlOrMeta+d'), async (_, deck, changed) => {
		expect(deck.segments).toHaveLength(7);
		const copies = [photos[0], photos[2]].map((photo) => ({ ...photo, x: photo.x + 24, y: photo.y + 24 }));
		expect(deck.segments[0].props.boxes).toEqual([words, ...photos, ...(changed ? copies : [])]);
		if (changed) await picked(page, 4, 5);
	});
	await cover(page).focus();
	await pick(page, 3, 1);
	await controls.save('setProps', () => page.keyboard.press('ControlOrMeta+x'), async (_, deck) => {
		expect(deck.segments).toHaveLength(7);
		expect(deck.segments[0].props.boxes).toEqual([words, photos[1]]);
	});
	await picked(page);
	await open(page, 'two');
	await cover(page).focus();
	await controls.save('setProps', () => page.keyboard.press('ControlOrMeta+v'), async (_, deck) => {
		expect(deck.segments[3].props.boxes).toEqual([photos[0], photos[2]]);
	});
	await picked(page, 0, 1);
	await controls.roundTrip('setProps', () => page.keyboard.press('Delete'), async (_, deck, changed) => {
		expect(deck.segments).toHaveLength(7);
		expect(deck.segments[3].props.boxes).toEqual(changed ? [] : [photos[0], photos[2]]);
	});
});

test('빈 곳에서 끌면 네모에 든 상자를 고르고, 전체 보기를 연 동안에는 덮인 상자들을 고치지 않는다', async ({ page }) => {
	await open(page, 'one');
	const all = (await stage(page).boundingBox())!;
	const at = (x: number, y: number) => [all.x + x / 1280 * all.width, all.y + y / 1280 * all.width] as const;
	await page.mouse.move(...at(30, 160));
	await page.mouse.down();
	await page.mouse.move(...at(760, 560), { steps: 6 });
	await expect(stage(page).locator('[data-layout-area]')).toBeVisible();
	await picked(page, 1, 2);
	await page.mouse.up();
	await expect(stage(page).locator('[data-layout-area]')).toHaveCount(0);
	await picked(page, 1, 2);
	await button(page, '전체 보기').click();
	const panel = page.locator('[data-slide-grid]');
	await expect(panel.locator('[data-segment-id="one"]')).toBeFocused();
	// 이 단축키는 전체 보기의 슬라이드에 걸린다
	await page.keyboard.press('ControlOrMeta+d');
	await expect(panel.locator('[data-segment-id]')).toHaveCount(8);
	await page.keyboard.press('ControlOrMeta+z');
	await expect(panel.locator('[data-segment-id]')).toHaveCount(7);
	await panel.locator('[data-segment-id="one"]').dblclick();
	await expect(stage(page).locator('[data-box]')).toHaveCount(4);
	await expect(button(page, '되돌리기')).toBeDisabled();
});

/** 상자의 가운데를 잡아 슬라이드의 px만큼 끈다. 아직 놓지 않는다 */
async function hold(page: Page, index: number, dx: number, dy: number) {
	const box = await stage(page).locator(`[data-box="${index}"]`).boundingBox(), all = await stage(page).boundingBox();
	if (!box || !all) throw new Error('상자가 없다');
	const scale = all.width / 1280, x = box.x + box.width / 2, y = box.y + box.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + dx * scale, y + dy * scale, { steps: 8 });
}
const guides = (page: Page) => stage(page).locator('[data-layout-guide]');
const spaces = async (page: Page) => gaps(await seen(page), 'left', 'right');

test('폭이 다른 세 상자의 가운데를 끌면 양쪽 간격이 같은 자리에 놓이고, 놓거나 취소하면 안내선이 사라진다', async ({ page, controls }) => {
	await open(page, 'apart');
	const before = await seen(page);
	for (const grid of [false, true]) {
		if (grid) await button(page, '격자 맞춤').click();
		await hold(page, 1, 92, 0);
		await expect.poll(() => spaces(page)).toEqual([145, 145]);
		await expect(stage(page).locator('[data-layout-guide="gap"][data-axis="x"]')).toHaveCount(2);
		// 맞춤을 잠시 끄면 끈 자리에 그대로 있고, 떼면 다시 맞는다
		await page.keyboard.down('Meta');
		await expect(guides(page)).toHaveCount(0);
		await expect.poll(async () => Math.abs((await seen(page))[1].left - 522)).toBeLessThan(1);
		await page.keyboard.up('Meta');
		await expect.poll(() => spaces(page)).toEqual([145, 145]);
		await page.keyboard.press('Escape');
		await expect(guides(page)).toHaveCount(0);
		await expect.poll(() => seen(page)).toEqual(before);
		await page.mouse.up();
		await controls.unchanged();
		if (!grid) continue;
		// 이웃이 멀면 격자를 따르고 선은 없다
		await hold(page, 1, 52, 0);
		await expect.poll(async () => (await seen(page))[1].left).toBe(480);
		await expect(guides(page)).toHaveCount(0);
		await page.keyboard.press('Escape');
		await page.mouse.up();
	}
	await controls.roundTrip('setProps', async () => {
		await hold(page, 1, 92, 0);
		await expect(guides(page)).toHaveCount(2);
		await page.mouse.up();
		await expect(guides(page)).toHaveCount(0);
	}, async (tab, deck, changed) => {
		expect(deck.segments[5].props.boxes).toEqual([apart[0], { ...apart[1], x: changed ? 525 : 430 }, apart[2]]);
		await open(tab, 'apart');
		expect(await spaces(tab)).toEqual(changed ? [145, 145] : [50, 240]);
		await expect(guides(tab)).toHaveCount(0);
	});
});

test('회전한 상자도 보이는 외곽의 양쪽 간격이 같고, 화면 배율이 달라도 같은 자리다', async ({ page }) => {
	const lefts: number[] = [];
	for (const width of [1440, 1100]) {
		await page.setViewportSize({ width, height: 900 });
		await open(page, 'apart-turned');
		const [a, b, c] = await seen(page);
		await hold(page, 1, (a.right + c.left) / 2 - (b.left + b.right) / 2 + 2, 0);
		await expect(stage(page).locator('[data-layout-guide="gap"]')).toHaveCount(2);
		await page.mouse.up();
		await expect(button(page, '되돌리기')).toBeEnabled();
		const [first, second] = await spaces(page);
		expect(Math.abs(first - second)).toBeLessThan(0.03);
		lefts.push((await seen(page))[1].left);
		await button(page, '되돌리기').click();
		await expect(button(page, '되돌리기')).toBeDisabled();
	}
	expect(Math.abs(lefts[0] - lefts[1])).toBeLessThan(0.03);
});

test('이웃의 끝과 슬라이드의 가운데에 맞은 선을 보이고, 발표와 목록의 그림에는 남기지 않는다', async ({ page, controls }) => {
	await open(page, 'apart');
	// 위 끝을 왼쪽 상자의 위 끝(200)에, 가운데를 슬라이드의 가운데(640)에 맞춘다
	await controls.save('setProps', async () => {
		await hold(page, 1, 112, -58);
		await expect(stage(page).locator('[data-layout-guide="line"][data-axis="x"]')).toHaveCount(1);
		await expect(stage(page).locator('[data-layout-guide="line"][data-axis="y"]')).toHaveCount(1);
		const line = await stage(page).locator('[data-layout-guide="line"][data-axis="x"]').boundingBox(), all = await stage(page).boundingBox();
		if (!line || !all) throw new Error('선이 없다');
		expect(Math.abs((line.x + line.width / 2 - all.x) / all.width * 1280 - 640)).toBeLessThan(1);
		expect(line.height).toBeCloseTo(all.height, 0);
		await page.mouse.up();
	}, async (_, deck) => {
		expect(deck.segments[5].props.boxes).toEqual([apart[0], { ...apart[1], x: 540, y: 200 }, apart[2]]);
	});
	const tab = await controls.present(0);
	await expect(tab.locator('[data-layout-guide], [data-layout-selection], [data-layout-area]')).toHaveCount(0);
	await tab.close();
});

test('무대가 크든 작든 같은 자리로 끌면 같은 곳에 맞는다', async ({ page }) => {
	for (const width of [1920, 1440, 390]) {
		await page.setViewportSize({ width, height: 900 });
		await open(page, 'apart');
		const box = (await stage(page).locator('[data-box="1"]').boundingBox())!, scale = box.width / apart[1].width;
		const x = box.x + box.width / 2, y = box.y + box.height / 2;
		const guides = stage(page).locator('[data-layout-guide]');
		await page.mouse.move(x, y);
		await page.mouse.down();
		// 같은 간격이 되는 자리까지 7px과 20px이 남는다
		await page.mouse.move(x + 88 * scale, y, { steps: 5 });
		await expect(guides).toHaveCount(2);
		expect((await seen(page))[1].left, String(width)).toBeCloseTo(525, 0);
		await page.mouse.move(x + 75 * scale, y, { steps: 3 });
		await expect(guides).toHaveCount(0);
		expect(Math.abs((await seen(page))[1].left - 505), String(width)).toBeLessThan(4);
		await page.keyboard.press('Escape');
		await page.mouse.up();
	}
});

test('다른 곳에서 상자의 차례를 바꾸면 고른 것을 풀어, 이어 누른 Delete가 다른 상자를 지우지 않는다', async ({ page }) => {
	const origin = new URL(page.url()).origin, api = origin + '/api/decks/demo';
	const boxes = async () => (await (await page.request.get(api)).json()).segments[1].props.boxes;
	/** 첫 상자와 셋째 상자를 맞바꾸고 가운데 상자를 옮긴다 */
	const swap = async () => {
		const before = await page.request.get(api), deck = await before.json();
		const [a, b, c] = deck.segments[1].props.boxes;
		deck.segments[1].props.boxes = [c, { ...b, y: b.y + 25 }, a];
		const put = await page.request.put(api, { headers: { 'content-type': 'application/json', origin, 'if-match': before.headers().etag }, data: JSON.stringify(deck, null, '\t') + '\n' });
		expect(put.status(), await put.text()).toBe(204);
		return deck.segments[1].props.boxes;
	};
	await open(page, 'turned');
	await pick(page, 0, 1);
	const after = await swap();
	await expect(stage(page).locator('[data-box="0"]')).toHaveCSS('left', after[0].x + 'px', { timeout: 30_000 });
	await expect(button(page, '격자 맞춤')).toBeEnabled();
	await picked(page);
	await cover(page).focus();
	await page.keyboard.press('Delete');
	// 저장이 충돌해 다시 읽을 때도 같다
	await pick(page, 0, 1);
	const gate = Promise.withResolvers<void>(), sent = Promise.withResolvers<void>();
	await page.route(api, async (route) => {
		if (route.request().method() === 'PUT') {
			sent.resolve();
			await gate.promise;
		}
		await route.continue();
	});
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ControlOrMeta+s');
	await sent.promise;
	const last = await swap();
	gate.resolve();
	const banner = page.locator('[data-save-banner]');
	await expect(banner).toContainText('다른 곳에서 바뀜', { timeout: 30_000 });
	await button(banner, '다시 읽기').click();
	await button(page.locator('[data-conflict-confirm-dialog]'), '그 덱 열기').click();
	await expect(stage(page).locator('[data-box="0"]')).toHaveCSS('left', last[0].x + 'px', { timeout: 30_000 });
	await expect(button(page, '격자 맞춤')).toBeEnabled();
	await picked(page);
	expect(await boxes()).toEqual(last);
});

test('한글을 조합하던 칸에서 Shift로 상자를 빼고 새 그림이 오기 전에 잘라도 뺀 상자는 남는다', async ({ page }) => {
	await open(page, 'one');
	await pick(page, 1, 0);
	const text = page.locator('[data-field-group="list"] textarea');
	await expect(text).toHaveValue('규칙');
	await text.click();
	// 조합하는 동안에는 미리보기를 보내지 않아, 무대를 누르는 순간에 글이 확정된다
	await (await page.context().newCDPSession(page)).send('Input.imeSetComposition', { text: '글', selectionStart: 1, selectionEnd: 1 });
	// 플레이어가 그렸다는 답을 막아 새 그림을 기다리는 상태를 붙든다
	await page.evaluate(() => {
		const send = window.postMessage.bind(window);
		window.postMessage = (data: { type?: string }, to?: unknown) => { if (data.type !== 'preview-drawn') send(data, String(to)); };
	});
	await page.keyboard.down('Shift');
	await press(page, 1);
	await page.keyboard.up('Shift');
	await expect(button(page, '격자 맞춤')).toBeDisabled();
	await page.keyboard.press('ControlOrMeta+x');
	await page.keyboard.press('ControlOrMeta+s');
	const api = new URL(page.url()).origin + '/api/decks/demo';
	await expect.poll(async () => (await (await page.request.get(api)).json()).segments[0].props.boxes, { timeout: 30_000 }).toEqual(photos);
});

test.describe('손가락으로 쓰는 화면', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
	test('여러 개 고르기를 켜고 눌러 더하고 빼며, 단추와 메뉴는 44px 이상이고 화면을 넘지 않는다', async ({ page }) => {
		await page.locator('[data-segment-id="one"]').tap();
		await expect(button(page, '격자 맞춤')).toBeEnabled();
		await button(page, '여러 개 고르기').tap();
		await expect(button(page, '여러 개 고르기')).toHaveAttribute('aria-pressed', 'true');
		const tap = async (index: number) => {
			const box = (await stage(page).locator(`[data-box="${index}"]`).boundingBox())!;
			await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
		};
		for (const index of [0, 1, 2, 3, 0]) await tap(index);
		await picked(page, 1, 2, 3);
		for (const width of [390, 320]) {
			await page.setViewportSize({ width, height: 844 });
			await expect(button(page, '정렬')).toBeEnabled();
			const rows = await tools(page).getByRole('button').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
			expect(new Set(rows.map(row => row.top)).size).toBe(1);
			const status = tools(page).getByRole('status');
			await expect(status).toHaveText('3개 선택');
			expect(await status.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
			await button(page, '정렬').tap();
			const menu = page.getByRole('menu');
			await expect(menu).toBeVisible();
			// 펼치는 동안에는 줄여서 그린다
			await menu.evaluate((node) => Promise.all(node.getAnimations().map(({ finished }) => finished)));
			rows.push(...await menu.locator('[role^="menuitem"]').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON())));
			for (const { left, right, height, width: wide } of rows) {
				expect(Math.min(wide, height)).toBeGreaterThanOrEqual(44);
				expect(left).toBeGreaterThanOrEqual(0);
				expect(right).toBeLessThanOrEqual(width);
			}
			await page.keyboard.press('Escape');
			await expect(menu).toHaveCount(0);
		}
		await button(page, '정렬').tap();
		await page.getByRole('menuitem', { name: '위쪽 맞춤' }).tap();
		await expect.poll(async () => (await seen(page)).slice(1).map(({ top }) => top)).toEqual([200, 200, 200]);
	});
});

test('무대와 자유 배치 도구는 이름표가 있는 아이콘이며 무대에서 슬라이드 주소를 복사한다', async ({ page }) => {
	const head = page.locator('[data-editor-stage] .stage-title');
	for (const [row, names] of [
		[page.locator('[data-editor-bar]'), ['이력', '최종본', '내보내기', '넓게 보기']],
		[head, ['가리켜 적기', '영역 선택', '요청 남기기', '직접 조작', '에이전트용 주소 복사']],
		[tools(page), ['격자 맞춤', '뒤로 보내기', '앞으로 가져오기', '여러 개 고르기', '정렬', '묶기']]
	] as const) {
		for (const name of names) {
			const tool = button(row, name);
			await expect(tool.locator('svg').first()).toBeVisible();
			await expect(tool).toHaveText('');
			await expect(tool).toHaveAttribute('title', /.+/);
		}
	}
	await expect(button(head, '가리켜 적기')).toHaveAttribute('title', '가리켜 적기 (R)');
	await button(head, '에이전트용 주소 복사').click();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('/decks/demo/edit?segment=one&beat=0');
});

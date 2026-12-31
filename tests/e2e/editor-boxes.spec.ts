/** 자유 배치의 글, 그림, 도형 상자를 복제하고 다른 구간과 다른 탭에 붙인 뒤, 저장하고 다시 열어 본다. */
import { expect, type Page } from '@playwright/test';
import { button, select, stage, test } from '../helpers/editor-controls.ts';
import { loaded } from '../helpers/library-e2e.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(180_000);

const base = { width: 320, height: 160, rotation: 0, group: 0, appear: 0 };
const words = { ...base, kind: 'text', x: 60, y: 60, text: '규칙', color: '--color-text-primary', font: '--font-sans' };
/** 오른쪽 아래 모서리에 붙어 돌아가 있다 */
const shape = { ...base, kind: 'shape', x: 1040, y: 480, rotation: 90, shape: 'rect', fill: '--color-accent', stroke: '--color-accent' };
let photo = { ...base, kind: 'image', x: 500, y: 300, src: '', alt: '', fit: 'whole', zoom: 1, centerX: 0.5, centerY: 0.5 };

test.beforeEach(async ({ page, controls }) => {
	await controls.open((deck) => {
		const row = deck.segments.find(({ id }) => id === 'rule-30');
		if (!row) throw new Error('그림이 든 슬라이드가 없다');
		photo = { ...photo, src: String(row.props.image) };
		deck.segments = [
			{ id: 'one', scene: 'free-layout', sceneVersion: 3, seed: 1, props: { boxes: [words, photo, shape] }, beats: [], adjust: [{ at: '/boxes/0/text', size: 60 }] },
			{ id: 'two', scene: 'free-layout', sceneVersion: 3, seed: 2, props: { boxes: [] }, beats: [] }, row,
			{ id: 'late', scene: 'free-layout', sceneVersion: 3, seed: 3, props: { boxes: [words, { ...words, x: 700, text: '나중', appear: 1 }] }, beats: [{ at: 1 }], takes: [
				{ id: 'late', name: '버전 1', use: true },
				{ id: 'late-b', name: '버전 2', scene: 'free-layout', sceneVersion: 3, seed: 3, props: { boxes: [words, { ...words, x: 700, text: '바로' }] }, beats: [{ at: 1 }] }
			] }
		];
	});
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
});

const tools = (page: Page) => page.locator('[data-slot="free-layout-tools"]');
const picked = (page: Page, index: number) => expect(tools(page)).toHaveAttribute('data-picked', String(index));
/** 무대에서 그 상자의 가운데를 눌러 고른다 */
async function pick(page: Page, index: number) {
	await expect(button(page, '격자 맞춤')).toBeEnabled();
	const box = await stage(page).locator(`[data-box="${index}"]`).boundingBox();
	if (!box) throw new Error('상자가 없다');
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await picked(page, index);
}

/** 무대가 다 그렸다고 알리는 말을 붙들어, 새 그림을 기다리는 동안을 늘린다. 돌려준 함수가 온 차례대로 다시 전한다 */
async function holdDrawings(page: Page) {
	const gate = await page.evaluateHandle(() => {
		const kept: MessageEvent[] = [];
		const keep = (event: MessageEvent) => { event.stopImmediatePropagation(); kept.push(event); };
		window.addEventListener('message', keep, true);
		return () => {
			window.removeEventListener('message', keep, true);
			for (const { data, origin, source } of kept) window.dispatchEvent(new MessageEvent('message', { data, origin, source }));
		};
	});
	return () => gate.evaluate((open) => open());
}

test('글, 그림, 회전해 모서리에 붙은 도형을 ⌘D와 목록의 단추로 복제하면 바로 위에 비켜 놓고 새 상자를 고른다', async ({ page, controls }) => {
	for (const [index, box, x, y] of [[0, words, 84, 84], [1, photo, 524, 324], [2, shape, 1016, 456]] as const) {
		await select(page, 'one');
		await controls.roundTrip('setProps', async () => {
			await pick(page, index);
			if (index) await page.keyboard.press('ControlOrMeta+d');
			else await button(page, '복제').click();
			await picked(page, index + 1);
		}, async (tab, deck, changed) => {
			expect(deck.segments).toHaveLength(4);
			const [row] = deck.segments;
			expect(row.props.boxes).toEqual([words, photo, shape].toSpliced(index + 1, 0, ...(changed ? [{ ...box, x, y }] : [])));
			expect(row.adjust).toHaveLength(changed && !index ? 2 : 1);
			await select(tab, 'one');
			await loaded(stage(tab).locator('img'), changed && index === 1 ? 2 : 1);
			if (changed && !index) {
				const sizes = await stage(tab).locator('[data-kind="text"]').evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node.querySelector('[data-object-from]') ?? node).fontSize));
				expect(sizes).toHaveLength(2);
				expect(sizes[0]).toBe(sizes[1]);
			}
		});
	}
});

test('담은 상자를 다른 자유 배치 구간과 다른 탭에 붙이고, 잘라내면 원래 구간에서 사라진다', async ({ page, controls }) => {
	await select(page, 'one');
	await pick(page, 1);
	await page.keyboard.press('ControlOrMeta+c');
	await expect(page.getByText('상자를 복사했습니다.')).toBeVisible();
	await select(page, 'two');
	await page.getByRole('application', { name: '편집 화면' }).focus();
	await controls.roundTrip('setProps', async () => {
		await page.keyboard.press('ControlOrMeta+v');
		await picked(page, 0);
	}, async (tab, deck, changed) => {
		expect(deck.segments[1].props.boxes).toEqual(changed ? [photo] : []);
		await select(tab, 'two');
		await loaded(stage(tab).locator('img'), changed ? 1 : 0);
	});
	await select(page, 'one');
	await controls.save('setProps', async () => {
		await pick(page, 0);
		await page.keyboard.press('ControlOrMeta+x');
		await expect(tools(page)).not.toHaveAttribute('data-picked');
	}, async (tab, deck) => {
		expect(deck.segments).toHaveLength(4);
		expect(deck.segments[0].props.boxes).toEqual([photo, shape]);
		// 새 탭에서 붙이고 되돌려, 이 시험의 저장 수를 그대로 둔다.
		await tab.bringToFront();
		await select(tab, 'two');
		await tab.getByRole('application', { name: '편집 화면' }).focus();
		await tab.keyboard.press('ControlOrMeta+v');
		await picked(tab, 0);
		await expect(stage(tab).locator('[data-kind="text"]')).toHaveText('규칙');
		await button(tab, '되돌리기').click();
		await expect(stage(tab).locator('[data-box]')).toHaveCount(0);
		await select(tab, 'rule-30');
		await tab.keyboard.press('ControlOrMeta+v');
		await expect(tab.getByRole('status').filter({ hasText: '상자는 자유 배치 슬라이드에만' })).toBeVisible();
	});
});

test('상자를 고르지 않았으면 ⌘C와 ⌘V는 지금처럼 슬라이드를 옮긴다', async ({ page, controls }) => {
	await select(page, 'one');
	await controls.save('duplicate', async () => {
		await page.keyboard.press('ControlOrMeta+c');
		await page.keyboard.press('ControlOrMeta+v');
	}, async (_, deck) => {
		expect(deck.segments).toHaveLength(5);
		expect(deck.segments[1].props).toEqual(deck.segments[0].props);
	});
});

test('나타나기 전의 상자를 목록에서 골라 복제하면 나타나는 멈춤점으로 가고, 이어서 누른 키는 상자의 것이다', async ({ page, controls }) => {
	await select(page, 'late');
	await expect(page.locator('[data-scrub]')).toHaveAttribute('data-value', '0');
	await page.locator('[data-field-group="list"]').getByLabel('상자 순서').click();
	await page.getByRole('listbox').getByRole('option', { name: /^2\./ }).click();
	await page.getByRole('application', { name: '편집 화면' }).focus();
	await page.keyboard.press('ControlOrMeta+c');
	await expect(page.getByText('상자를 복사했습니다.')).toBeVisible();
	await controls.save('setProps', async () => {
		await button(page, '복제').click();
		await picked(page, 2);
		await expect(page.locator('[data-scrub]')).toHaveAttribute('data-value', '1');
	}, async (_, deck) => { expect(deck.segments[3].props.boxes).toHaveLength(3); });
	await controls.save('setProps', async () => {
		await page.getByRole('application', { name: '편집 화면' }).focus();
		await page.keyboard.press('ControlOrMeta+x');
	}, async (_, deck) => {
		expect(deck.segments).toHaveLength(4);
		expect(deck.segments[3].props.boxes).toHaveLength(2);
	});
});

test('복제하고 곧바로 되돌린 뒤 누른 ⌘X는 같은 번호에 온 숨은 상자를 자르지 않는다', async ({ page, controls }) => {
	await select(page, 'late');
	await pick(page, 0);
	// 새 그림을 기다리지 않고 잇따라 누른다
	for (const key of ['d', 'z', 'x']) await page.keyboard.press('ControlOrMeta+' + key);
	await expect(button(page, '다시 실행')).toBeEnabled();
	await expect(stage(page).locator('[data-box]')).toHaveCount(2);
	await controls.unchanged();
	await expect(page.locator('[data-segment-id]')).toHaveCount(4);
});

test('목록의 단추로 복제하고 되돌린 뒤에는 목록이 원래 상자로 돌아가고, 그 단추에서 누른 ⌘C, ⌘X, ⌘D는 슬라이드를 건드리지 않는다', async ({ page, controls }) => {
	const list = page.locator('[data-field-group="list"]');
	await select(page, 'late');
	await pick(page, 0);
	await page.evaluate(() => navigator.clipboard.writeText('그대로'));
	await button(page, '복제').click();
	await picked(page, 1);
	await expect(stage(page).locator('[data-kind="text"]').filter({ hasText: '규칙' })).toHaveCount(2);
	await expect(button(page, '복제')).toBeFocused();
	await page.keyboard.press('ControlOrMeta+z');
	await expect(tools(page)).not.toHaveAttribute('data-picked');
	await expect(stage(page).locator('[data-box]')).toHaveCount(2);
	await expect(list.getByLabel('상자 순서')).toContainText('1. ');
	for (const key of ['c', 'x', 'd']) await page.keyboard.press('ControlOrMeta+' + key);
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('그대로');
	await expect(page.locator('[data-segment-id]')).toHaveCount(4);
	await controls.unchanged();
});

test('목록에서 복제하고 다른 장면의 슬라이드로 간 뒤에 되돌려도, 돌아왔을 때 그 번호의 숨은 상자를 고르지 않는다', async ({ page, controls }) => {
	await select(page, 'late');
	await pick(page, 0);
	await button(page, '복제').click();
	await picked(page, 1);
	await select(page, 'rule-30');
	await expect(tools(page)).toHaveCount(0);
	await button(page, '되돌리기').click();
	await select(page, 'late');
	await expect(button(page, '격자 맞춤')).toBeEnabled();
	await expect(page.locator('[data-field-group="list"]').getByLabel('상자 순서')).toContainText('1. ');
	await page.getByRole('application', { name: '편집 화면' }).focus();
	await page.keyboard.press('ControlOrMeta+x');
	await expect(stage(page).locator('[data-box]')).toHaveCount(2);
	await controls.unchanged();
});

test('버전 적용을 되돌리거나 다시 실행하면 앞에서 고른 번호를 잊어, ⌘X가 다른 버전의 상자를 자르지 않는다', async ({ page }) => {
	await select(page, 'late');
	await expect(button(page, '격자 맞춤')).toBeEnabled();
	await page.locator('[data-take="late-b"]').click();
	await button(page, '이걸로 쓰기').click();
	await expect(stage(page).locator('[data-box="1"]')).toHaveText('바로');
	await pick(page, 1);
	for (const [key, text] of [['z', '나중'], ['Shift+z', '바로']]) {
		await page.keyboard.press('ControlOrMeta+' + key);
		await expect(stage(page).locator('[data-box="1"]')).toHaveText(text);
		await expect(button(page, '격자 맞춤')).toBeEnabled();
		await expect(tools(page)).not.toHaveAttribute('data-picked');
		await page.keyboard.press('ControlOrMeta+x');
		await expect(stage(page).locator('[data-box]')).toHaveCount(2);
		await expect(page.locator('[data-segment-id]')).toHaveCount(4);
		await expect(button(page, '되돌리기')).toBeEnabled({ enabled: key !== 'z' });
	}
});

test('새 그림을 기다리지 않고 잇따라 누른 ⌘D와 ⌘X도 방금 복제한 상자의 것이다', async ({ page }) => {
	await select(page, 'one');
	await pick(page, 0);
	const release = await holdDrawings(page);
	for (const key of ['d', 'd', 'd', 'x']) await page.keyboard.press('ControlOrMeta+' + key);
	await release();
	await expect(stage(page).locator('[data-box]')).toHaveCount(5);
	await expect(stage(page).locator('[data-kind="text"]')).toHaveText(['규칙', '규칙', '규칙']);
	await expect(page.locator('[data-segment-id]')).toHaveCount(4);
	// 네 번 누른 것이 되돌리기 네 칸이다
	for (const count of [6, 5, 4, 3]) {
		await button(page, '되돌리기').click();
		await expect(stage(page).locator('[data-box]')).toHaveCount(count);
	}
	await expect(button(page, '되돌리기')).toBeDisabled();
});

test('전체 보기를 열면 덮인 무대에서 고른 상자를 고치지 않는다', async ({ page }) => {
	await select(page, 'one');
	await pick(page, 1);
	await page.keyboard.press('ControlOrMeta+c');
	await expect(page.getByText('상자를 복사했습니다.')).toBeVisible();
	await button(page, '전체 보기').click();
	const panel = page.locator('[data-slide-grid]');
	await expect(panel.locator('[data-segment-id="one"]')).toBeFocused();
	await page.keyboard.press('ControlOrMeta+v');
	await expect(panel.getByRole('status').filter({ hasText: '전체 보기를 닫은 뒤 상자를 붙여넣으세요.' })).toBeVisible();
	await panel.locator('[data-segment-id="two"]').click();
	await panel.locator('[data-segment-id="one"]').click();
	await page.keyboard.press('ControlOrMeta+d');
	await expect(panel.locator('[data-segment-id]')).toHaveCount(5);
	await page.keyboard.press('ControlOrMeta+z');
	await expect(panel.locator('[data-segment-id]')).toHaveCount(4);
	await panel.locator('[data-segment-id="one"]').dblclick();
	await expect(stage(page).locator('[data-box]')).toHaveCount(3);
	await expect(button(page, '되돌리기')).toBeDisabled();
});

test.describe('손가락으로 쓰는 화면', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
	test('상자 목록의 단추는 44px 이상이고 누를 자리가 겹치지 않으며, 390px에서는 한 줄, 320px에서는 순서와 상자 두 줄로 선다', async ({ page }, info) => {
		await page.locator('[data-segment-id="one"]').tap();
		const row = button(page, '위로').locator('../..');
		for (const width of [390, 320]) {
			await page.setViewportSize({ width, height: 844 });
			await row.scrollIntoViewIfNeeded();
			const boxes = await row.getByRole('button').evaluateAll((nodes) => nodes.map((node) => {
				const { x, y, width, height } = node.getBoundingClientRect();
				return { name: node.textContent?.trim(), x, y, width, height };
			}));
			await info.attach(`단추-${width}.json`, { body: JSON.stringify(boxes), contentType: 'application/json' });
			expect(boxes).toHaveLength(6);
			expect(boxes.map(({ name }) => name)).toEqual(['위로', '아래로', '순서 이동', '추가', '복제', '삭제']);
			const lines = [...new Set(boxes.map(({ y }) => y))].map((y) => boxes.filter((box) => box.y === y).length);
			expect(lines).toEqual(width === 390 ? [6] : [3, 3]);
			const list = await page.locator('[data-list-name="boxes"]').boundingBox();
			expect(Math.max(...boxes.map(({ x, width }) => x + width))).toBeLessThanOrEqual((list?.x ?? 0) + (list?.width ?? 0));
			for (const [i, box] of boxes.entries()) {
				expect(Math.min(box.width, box.height), box.name).toBeGreaterThanOrEqual(44);
				for (const other of boxes.slice(i + 1)) {
					const gap = Math.max(other.x - box.x - box.width, other.y - box.y - box.height);
					expect(gap, `${box.name}과 ${other.name}`).toBeGreaterThanOrEqual(3);
				}
			}
		}
	});
});

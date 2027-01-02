/** 저장한 원문과 새 탭의 두 장면에서 묶음의 위치와 등장을 대조한다. */
import { dirname, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { bake, ready } from '../helpers/baked-deck.ts';
import { button, select, stage, test } from '../helpers/editor-controls.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(180_000);

const base = { rotation: 0, appear: 0, group: 0 };
const text = { ...base, kind: 'text', x: 100, y: 80, width: 600, height: 80, text: '규칙 30', font: '--font-heading', color: '--color-text-primary' };
const picture = { ...base, kind: 'image', x: 100, y: 220, width: 600, height: 300, fit: 'fill', zoom: 2, centerX: 0.7, centerY: 0.6, alt: '규칙 30의 무늬' };
const mark = { ...base, kind: 'shape', x: 800, y: 300, width: 90, height: 100, rotation: 20, shape: 'rect', fill: '--color-accent', stroke: '--color-accent', appear: 1 };
const slide = (src: string, group = 0) => ({
	id: 'one', scene: 'free-layout', sceneVersion: 3, seed: 1, beats: [{ at: 1 }],
	props: { boxes: [text, { ...picture, src }, mark].map((box) => ({ ...box, group })) }
});
const tools = (page: Page) => page.locator('[data-slot="free-layout-tools"]');
const box = (page: Page, index: number) => stage(page).locator(`[data-box="${index}"]`);
async function press(page: Page, index: number) {
	await expect(button(page, '격자 맞춤')).toBeEnabled();
	const area = await box(page, index).boundingBox();
	if (!area) throw new Error('상자가 없다');
	await page.mouse.click(area.x + area.width / 2, area.y + area.height / 2);
}
async function checkStops(page: Page, by: number) {
	await expect(box(page, 2)).toBeHidden();
	await expect(box(page, 0)).toHaveCSS('left', 100 + by + 'px');
	await expect(box(page, 1)).toHaveCSS('left', 100 + by + 'px');
	await page.locator('[data-beat="1"]').click();
	await expect(box(page, 2)).toBeVisible();
	await expect(box(page, 2)).toHaveCSS('left', 800 + by + 'px');
}

test('글·그림·다음 장면의 표시를 묶어 다시 열고 옮긴다. 이동과 풀기는 각각 한 번에 되돌린다', async ({ page, controls }) => {
	const original = await controls.open((deck) => {
		deck.segments = [slide(String(deck.segments.find(({ id }) => id === 'rule-30')?.props.image))];
	});
	await checkStops(page, 0);
	await press(page, 0);
	await page.keyboard.down('Shift');
	await press(page, 1);
	await press(page, 2);
	await page.keyboard.up('Shift');
	await expect(button(page, '묶기')).toBeEnabled();
	await controls.save('setProps', async () => {
		await page.keyboard.press('ControlOrMeta+g');
		await expect(button(page, '풀기')).toBeEnabled();
	}, async (tab, deck) => {
		const boxes = deck.segments[0].props.boxes as Boxes;
		const group = boxes[0].group;
		expect(group).toBeGreaterThan(0);
		expect(boxes).toEqual((original.segments[0].props.boxes as Boxes).map((row) => ({ ...row, group })));
		await press(tab, 1);
		await expect(button(tab, '풀기')).toBeEnabled();
		await expect(stage(tab).locator('[data-layout-selection]')).toHaveCount(2);
		await checkStops(tab, 0);
	});
	await page.reload();
	await expect(box(page, 1)).toBeVisible();
	await page.locator('[data-stop="0"]').click();
	await expect(box(page, 2)).toBeHidden();
	await press(page, 1);
	await expect(page.getByText('나중에 나타나는 상자 1개도 함께 움직입니다.')).toBeVisible();
	await controls.roundTrip('setProps', () => page.keyboard.press('Shift+ArrowRight'), (tab, _, changed) => checkStops(tab, changed ? 10 : 0));
	await controls.roundTrip('setProps', async () => {
		await page.getByRole('application', { name: '편집 화면' }).focus();
		await page.keyboard.press('ControlOrMeta+Shift+g');
		await expect(button(page, '묶기')).toBeVisible();
	}, async (tab, deck, changed) => {
		if (changed) expect(deck.segments[0].props).toEqual(original.segments[0].props);
		await press(tab, 0);
		await expect(stage(tab).locator('[data-layout-selection]')).toHaveCount(changed ? 1 : 2);
		await checkStops(tab, 0);
	});
});

type Boxes = ReturnType<typeof slide>['props']['boxes'];

test('상자를 옮기고 새 그림이 오기 전에 이어 눌러도 묶는다', async ({ page, controls }) => {
	await controls.open((deck) => {
		deck.segments = [slide(String(deck.segments.find(({ id }) => id === 'rule-30')?.props.image))];
	});
	await press(page, 0);
	await page.keyboard.down('Shift');
	await press(page, 1);
	await page.keyboard.up('Shift');
	await expect(tools(page)).toHaveAttribute('data-picked', '0 1');
	await controls.save('setProps,setProps', async () => {
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('ControlOrMeta+g');
		await expect(button(page, '풀기')).toBeEnabled();
	}, async (_, deck) => {
		const boxes = deck.segments[0].props.boxes as Boxes;
		expect(boxes[0].group).toBeGreaterThan(0);
		expect(boxes.map(({ x, group }) => [x, group])).toEqual([[101, boxes[0].group], [101, boxes[0].group], [800, 0]]);
	});
});

test('복제한 슬라이드에서만 묶음을 옮기고 풀어 글만 옮긴다', async ({ page, controls }) => {
	await controls.open((deck) => {
		deck.segments = [slide(String(deck.segments.find(({ id }) => id === 'rule-30')?.props.image), 7)];
	});
	await select(page, 'one');
	await controls.save('duplicate', () => page.keyboard.press('ControlOrMeta+d'), async (_, deck) => {
		expect(deck.segments).toHaveLength(2);
		const ids = (deck.segments[1].props.boxes as Boxes).map(({ group }) => group);
		expect(ids).toEqual([7, 7, 7]);
	});
	await press(page, 1);
	await controls.save('setProps', () => page.keyboard.press('ArrowRight'), async (_, deck) => {
		expect((deck.segments[0].props.boxes as Boxes).map(({ x }) => x)).toEqual([100, 100, 800]);
		expect((deck.segments[1].props.boxes as Boxes).map(({ x }) => x)).toEqual([101, 101, 801]);
	});
	await controls.save('setProps', () => button(page, '풀기').click(), async (_, deck) => {
		expect((deck.segments[1].props.boxes as Boxes).map(({ group }) => group)).toEqual([0, 0, 0]);
	});
	await press(page, 0);
	await controls.save('setProps', () => page.keyboard.press('ArrowDown'), async (_, deck) => {
		expect((deck.segments[0].props.boxes as Boxes).map(({ group }) => group)).toEqual([7, 7, 7]);
		expect((deck.segments[1].props.boxes as Boxes).map(({ y, group }) => [y, group])).toEqual([[81, 0], [220, 0], [300, 0]]);
	});
});

test('판 1·2를 열고 옮겨 HTML과 ZIP으로 굽는다. 판 2의 자르기를 보존한다', async ({ page, controls }) => {
	await controls.open((deck) => {
		const src = String(deck.segments.find(({ id }) => id === 'rule-30')?.props.image);
		const current = slide(src);
		deck.segments = [1, 2].map((sceneVersion) => ({
			...current, id: 'past-' + sceneVersion, sceneVersion,
			props: { boxes: current.props.boxes.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) =>
				key !== 'group' && (sceneVersion === 2 || !['fit', 'zoom', 'centerX', 'centerY'].includes(key))))) }
		}));
	});
	await expect(box(page, 1)).toBeVisible();
	await select(page, 'past-2');
	await expect(box(page, 1)).toBeVisible();
	await controls.save('migrateScenes', async () => {
		await button(page, '이전 판 2장 모두 옮기기').click();
		await button(page, '2장 옮기기').click();
	}, async (tab, deck) => {
		expect(deck.segments.map(({ sceneVersion }) => sceneVersion)).toEqual([3, 3]);
		expect((deck.segments[0].props.boxes as Boxes)[1]).toMatchObject({ group: 0, fit: 'whole', zoom: 1, centerX: 0.5, centerY: 0.5 });
		expect((deck.segments[1].props.boxes as Boxes)[1]).toMatchObject(picture);
		for (const mode of ['inline', 'folder'] as const) {
			const file = await bake(join(dirname(controls.repo.root), mode), 'demo', mode, controls.repo.root);
			await tab.goto(file.url);
			await ready(tab);
			for (const at of [0, 1, 2, 3]) {
				await tab.evaluate((to) => window.__deck.seek(to), at);
				await ready(tab);
				const shown = tab.locator('.ph-stage:not([inert]) [data-box]:visible');
				await expect(shown).toHaveCount(at % 2 ? 3 : 2);
			}
		}
	});
});

test('한 상자를 복제하고 다른 하나를 지운 뒤 순서를 바꿔도 처음 묶은 두 상자만 함께 움직인다', async ({ page, controls }) => {
	await controls.open((deck) => {
		deck.segments = [slide(String(deck.segments.find(({ id }) => id === 'rule-30')?.props.image), 7)];
	});
	await press(page, 1);
	await press(page, 1);
	await expect(tools(page)).toHaveAttribute('data-picked', '1');
	await controls.save('setProps', () => page.keyboard.press('ControlOrMeta+d'), async (_, deck) => {
		expect((deck.segments[0].props.boxes as Boxes).map(({ group }) => group)).toEqual([7, 7, 0, 7]);
	});
	// 24px 비킨 복사본을 원래 그림 아래로 보낸다.
	await controls.save('setProps', () => button(page, '뒤로 보내기').click(), async (_, deck) => {
		expect((deck.segments[0].props.boxes as Boxes).map(({ group }) => group)).toEqual([7, 0, 7, 7]);
	});
	await page.locator('[data-beat="1"]').click();
	await expect(box(page, 3)).toBeVisible();
	await press(page, 3);
	await press(page, 3);
	await expect(tools(page)).toHaveAttribute('data-picked', '3');
	await controls.roundTrip('setProps', () => page.keyboard.press('Delete'), async (tab, deck, changed) => {
		expect((deck.segments[0].props.boxes as Boxes).map(({ group }) => group)).toEqual(changed ? [7, 0, 7] : [7, 0, 7, 7]);
		await press(tab, 0);
		await expect(tools(tab)).toHaveAttribute('data-picked', changed ? '2 0' : '2 3 0');
	});
	await page.locator('[data-stop="0"]').click();
	await expect(box(page, 3)).toBeHidden();
	await expect(button(page, '격자 맞춤')).toBeEnabled();
	await controls.roundTrip('setProps', async () => {
		const area = await box(page, 0).boundingBox();
		if (!area) throw new Error('글 상자가 없다');
		const x = area.x + area.width / 2, y = area.y + area.height / 2;
		await page.mouse.move(x, y);
		await page.mouse.down();
		await expect(page.getByText('나중에 나타나는 상자 1개도 함께 움직입니다.')).toBeVisible();
		await page.mouse.move(x + 42, y, { steps: 4 });
		await page.mouse.up();
	}, async (tab, deck, changed) => {
		const boxes = deck.segments[0].props.boxes as Boxes;
		const moved = boxes[0].x;
		if (changed) expect(moved).toBeGreaterThan(100);
		else expect(moved).toBe(100);
		expect(boxes.map(({ x }) => x)).toEqual([moved, 124, moved, moved + 700]);
		await expect(box(tab, 0)).toHaveCSS('left', moved + 'px');
		await expect(box(tab, 2)).toHaveCSS('left', moved + 'px');
		await expect(box(tab, 1)).toHaveCSS('left', '124px');
	});
});

test.describe('손가락으로 묶기', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	test('묶기·풀기는 44px 이상이고, 묶음이 섞이면 정렬하기 전에 풀도록 안내한다', async ({ page, controls }) => {
		await controls.open((deck) => {
			const row = slide(String(deck.segments.find(({ id }) => id === 'rule-30')?.props.image));
			row.props.boxes[2].appear = 0;
			deck.segments = [row];
		});
		const tap = async (index: number) => {
			await expect(button(page, '격자 맞춤')).toBeEnabled();
			const area = await box(page, index).boundingBox();
			if (!area) throw new Error('상자가 없다');
			await page.touchscreen.tap(area.x + area.width / 2, area.y + area.height / 2);
		};
		const act = async (name: string) => {
			const target = button(page, name);
			await expect(target).toBeInViewport({ ratio: 1 });
			const size = await target.boundingBox();
			expect(Math.min(size?.width ?? 0, size?.height ?? 0)).toBeGreaterThanOrEqual(44);
			await target.tap();
		};
		await act('여러 개 고르기');
		await tap(0);
		await tap(1);
		await act('묶기');
		const align = button(page, '정렬');
		await expect(button(page, '풀기')).toBeEnabled();
		await expect(align).toBeDisabled();
		await expect(align).toHaveAttribute('title', '묶음을 풀면 정렬할 수 있습니다');
		await act('여러 개 고르기');
		await tap(2);
		await expect(tools(page).getByRole('status')).toHaveText('3개 선택');
		await expect(align).toBeDisabled();
		await expect(align).toHaveAttribute('title', '묶음을 풀면 정렬할 수 있습니다');
		await expect(button(page, '묶기')).toBeDisabled();
		await tap(2);
		await act('풀기');
		await expect(align).toBeEnabled();
	});
});

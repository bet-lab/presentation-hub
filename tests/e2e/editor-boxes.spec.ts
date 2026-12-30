/** 자유 배치의 글, 그림, 도형 상자를 복제하고 다른 구간과 다른 탭에 붙인 뒤, 저장하고 다시 열어 본다. */
import { expect, type Page } from '@playwright/test';
import { button, select, stage, test } from '../helpers/editor-controls.ts';
import { loaded } from '../helpers/library-e2e.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(180_000);

const base = { width: 320, height: 160, rotation: 0, appear: 0 };
const words = { ...base, kind: 'text', x: 60, y: 60, text: '규칙', color: '--color-text-primary', font: '--font-sans' };
/** 오른쪽 아래 모서리에 붙어 돌아가 있다 */
const shape = { ...base, kind: 'shape', x: 1040, y: 480, rotation: 90, shape: 'rect', fill: '--color-accent', stroke: '--color-accent' };
let photo = { ...base, kind: 'image', x: 500, y: 300, src: '', alt: '' };

test.beforeEach(async ({ page, controls }) => {
	await controls.open((deck) => {
		const row = deck.segments.find(({ id }) => id === 'rule-30');
		if (!row) throw new Error('그림이 든 슬라이드가 없다');
		photo = { ...photo, src: String(row.props.image) };
		deck.segments = [
			{ id: 'one', scene: 'free-layout', sceneVersion: 1, seed: 1, props: { boxes: [words, photo, shape] }, beats: [], adjust: [{ at: '/boxes/0/text', size: 60 }] },
			{ id: 'two', scene: 'free-layout', sceneVersion: 1, seed: 2, props: { boxes: [] }, beats: [] }, row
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

test('글, 그림, 회전해 모서리에 붙은 도형을 ⌘D와 목록의 단추로 복제하면 바로 위에 비켜 놓고 새 상자를 고른다', async ({ page, controls }) => {
	for (const [index, box, x, y] of [[0, words, 84, 84], [1, photo, 524, 324], [2, shape, 1016, 456]] as const) {
		await select(page, 'one');
		await controls.roundTrip('setProps', async () => {
			await pick(page, index);
			if (index) await page.keyboard.press('ControlOrMeta+d');
			else await button(page, '복제').click();
			await picked(page, index + 1);
		}, async (tab, deck, changed) => {
			expect(deck.segments).toHaveLength(3);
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
		expect(deck.segments).toHaveLength(3);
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
		expect(deck.segments).toHaveLength(4);
		expect(deck.segments[1].props).toEqual(deck.segments[0].props);
	});
});

/** 무대에서 글과 그림을 골라 글꼴, 크기, 자리, 폭과 단 비율을 바꾼 결과를 저장된 파일과 새 창에서 본다. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { button, select, stage, test, type Controls } from '../helpers/editor-controls.ts';
import { clipboard } from '../helpers/library-e2e.ts';
import { putOverlayDecks, STEPS } from '../helpers/overlay-deck.ts';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(150_000);

const TITLE = '한 줄짜리 규칙, 끝없는 변화';
const POINT = '왼쪽에는 줄무늬가 생기고 오른쪽에는 무질서가 남는다';
const said = (page: Page, text: string) => stage(page).getByText(text, { exact: true });
const cover = (page: Page) => page.locator('[data-editor-stage] [data-slot="covered-frame-cover"]');
const panel = (page: Page) => page.locator('[data-element-panel]');
const field = (page: Page, name: string) => page.locator(`[data-field="element-${name}"]`);
const outline = (page: Page) => page.locator('[data-element-box]');
const radio = (root: Locator, name: string) => root.getByRole('radio', { name, exact: true });

/** 편집기가 새 그림으로 갈아 끼우는 순간에는 요소가 없다. 다시 보일 때까지 기다려 잰다 */
async function box(target: Locator) {
	let found = await target.boundingBox();
	await expect.poll(async () => { found ??= await target.boundingBox(); return !!found; }, { message: '요소가 보이지 않는다' }).toBe(true);
	if (!found) throw new Error('요소가 보이지 않는다');
	return found;
}
/** 기다리며 재는 상자. 화면을 다시 그리는 사이에는 요소가 없으므로 던지지 않고 다시 재게 한다 */
const boxNow = async (target: Locator) => (await target.boundingBox()) ?? { x: Number.NaN, width: Number.NaN };
/** 글이 실제로 그려진 자리. 상자가 글보다 넓어도 글 위를 누른다 */
async function middle(target: Locator) {
	const { x, y, width, height } = await box(target);
	return { x: x + Math.min(width / 2, 40), y: y + height / 2 };
}
/**
 * 오른쪽으로 두 번, 아래로 크게 한 번. 잇달아 누른 것만 한 번에 저장되는데 바쁜 기기에서는 키 하나를 보내는 데 1초가 넘기도 해 함께 보낸다.
 * Shift를 누르는 것은 모으던 이동을 끝내지 않으므로 그 키도 보낸다.
 */
async function nudge(page: Page) {
	await cover(page).evaluate((node: HTMLElement) => {
		node.focus();
		for (const [key, shiftKey] of [['ArrowRight', false], ['ArrowRight', false], ['Shift', true], ['ArrowDown', true]] as const) {
			node.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
		}
	});
}
async function pick(page: Page, text: string) {
	const at = await middle(said(page, text));
	await page.mouse.click(at.x, at.y);
	await expect(panel(page)).toContainText(text);
	await expect(outline(page)).toBeVisible();
	return at;
}
async function choose(page: Page, name: string, option: string | RegExp) {
	await panel(page).getByRole('combobox', { name, exact: true }).click();
	await page.getByRole('option', { name: option, ...(typeof option === 'string' && { exact: true }) }).click();
}
const segments = (page: Page) => page.locator('[data-segment-id]');
const adjust = (deck: DeckJson, id = 'rule-30') => deck.segments.find((segment) => segment.id === id)?.adjust;
const preview = async (scene: string) => JSON.parse(await readFile(join(HUB, 'src/scenes', scene, 'preview.json'), 'utf8'));
/** 두 단 구간 하나를 열어 고른다. more는 그 뒤에 더 둘 두 단 구간의 수다 */
async function columns(page: Page, controls: Controls, more = 0) {
	await controls.open((deck) => {
		const own = deck.segments.find(({ id }) => id === 'rule-30');
		if (!own) throw new Error('두 단 구간이 없다');
		deck.segments = [own, ...Array.from({ length: more }, (_, n) => ({ ...own, id: 'more-' + n }))];
	});
	await select(page, 'rule-30');
	await expect(page.locator('[data-element-hint]')).toBeVisible();
}

const COVER = '작은 규칙이 만드는 무늬';
const CAPTION = '규칙 30을 한 칸에서 시작해 아래로 펼친 모습';
const fixed = { font: 'mono', weight: 700, size: 31, align: 'center' } as const;
const captionPosition = { at: '/caption', move: [5, 8] as [number, number], width: 480 };
const copyButton = (page: Page) => button(panel(page), '서식 복사');
const copying = (page: Page) => page.locator('[data-copy-format]');

async function formatDeck(controls: Controls) {
	return controls.open(async (deck) => {
		const two = deck.segments.find(({ id }) => id === 'rule-30');
		if (!two) throw new Error('두 단 구간이 없다');
		const first = { id: 'cover', scene: 'cover', sceneVersion: 1, seed: 1, props: await preview('cover'), beats: [] };
		two.adjust = [captionPosition];
		two.marks = [{ at: '/caption', text: '규칙', bold: true }];
		deck.segments = [
			{ ...first, adjust: [{ at: '/title', ...fixed, move: [0, -15], width: 720 }] }, two,
			{ ...first, id: 'plain' }, { ...two, id: 'second', adjust: [{ ...captionPosition, size: 35 }] }
		];
	});
}

test('서식 복사로 표지에서 다른 슬라이드 한 칸에만 적용하고 발표한 뒤 한 번에 되돌린다', async ({ page, controls }) => {
	const initial = await formatDeck(controls);
	await pick(page, COVER);
	await copyButton(page).click();
	await expect(copying(page)).toBeVisible();
	await select(page, 'rule-30');
	await page.keyboard.press('Escape');
	await expect(copying(page)).toBeHidden();
	await pick(page, CAPTION);
	await controls.unchanged();
	const beside = await box(said(page, POINT));
	await select(page, 'cover');
	await pick(page, COVER);
	await copyButton(page).click();
	await select(page, 'rule-30');
	await controls.save('setAdjust', async () => {
		await pick(page, CAPTION);
		await expect(copying(page)).toBeHidden();
	}, async (_, deck) => {
		const expected = structuredClone(initial);
		expected.segments[1].adjust = [{ ...captionPosition, ...fixed }];
		expect(deck).toEqual(expected);
		const talk = await controls.present(1);
		try {
			const text = talk.locator('.ph-stage:not([inert])').getByText(CAPTION, { exact: true });
			await expect(text).toHaveCSS('font-size', '31px');
			await expect(text).toHaveCSS('font-weight', '700');
			await expect(text).toHaveCSS('font-family', /monospace/);
			await expect(text).toHaveCSS('text-align', 'center');
			await expect(text).toHaveCSS('width', '480px');
		} finally { await talk.close(); }
	});
	expect(await box(said(page, POINT))).toEqual(beside);
	await controls.save('undo', () => button(page, '되돌리기').click(), async (_, deck) => {
		expect(deck).toEqual(initial);
		await expect(said(page, CAPTION)).toHaveCSS('font-size', '20px');
	});
});

test('서식 복사에서 키보드로 글을 고르고 테마를 바꾼 뒤 직접 지정한 서식만 복원한다', async ({ page, controls }) => {
	const initial = await formatDeck(controls);
	await cover(page).press('Enter');
	await expect(panel(page)).toContainText(COVER);
	await copyButton(page).press('Enter');
	await expect(cover(page)).toBeFocused();
	await cover(page).press('PageDown');
	await expect(said(page, CAPTION)).toBeVisible();
	for (const text of [TITLE, ...initial.segments[1].props.points as string[], CAPTION]) {
		await cover(page).press('Enter');
		await expect(panel(page)).toContainText(text);
	}
	await controls.save('setAdjust', () => cover(page).press('Space'), async (_, deck) => {
		expect(adjust(deck)).toEqual([{ ...captionPosition, ...fixed }]);
		await expect(copying(page)).toBeHidden();
	});
	await select(page, 'plain');
	await pick(page, COVER);
	await copyButton(page).click();
	await select(page, 'second');
	await controls.save('setAdjust', async () => { await pick(page, CAPTION); }, async (_, deck) => {
		expect(adjust(deck, 'second')).toEqual([captionPosition]);
		await expect(said(page, CAPTION)).toHaveCSS('font-size', '20px');
	});
	await page.locator('[data-inspector]').getByText('덱 설정', { exact: true }).click();
	await controls.save('setDeck', async () => {
		await page.locator('[data-field="theme"]').click();
		await page.getByRole('option', { name: '밤의 시야 · 후보' }).click();
	}, async () => {
		await expect(said(page, CAPTION)).toHaveCSS('font-size', '22px');
		await select(page, 'rule-30');
		await expect(said(page, CAPTION)).toHaveCSS('font-size', '31px');
	});
	await page.locator('[data-inspector]').getByText('내용', { exact: true }).first().click();
	await pick(page, CAPTION);
	await controls.save('setAdjust', () => button(panel(page), '테마 기본값으로 복원').click(), async (_, deck) => {
		expect(deck.segments[1]).toEqual(initial.segments[1]);
		await expect(said(page, CAPTION)).toHaveCSS('font-size', '22px');
	});
});

test('서식 복사는 테마의 제목 글꼴과 상위 요소가 정한 크기를 옮긴다', async ({ page, controls }) => {
	await controls.open(async (deck) => {
		deck.theme = 'night-field';
		const cover = { id: 'cover', scene: 'cover', sceneVersion: 1, seed: 1, props: await preview('cover'), beats: [] };
		deck.segments = [cover, ...deck.segments.filter(({ id }) => id === 'rule-30')];
	});
	await pick(page, COVER);
	await copyButton(page).click();
	await select(page, 'rule-30');
	await controls.save('setAdjust', async () => {
		await pick(page, CAPTION);
		await expect(said(page, CAPTION)).toHaveCSS('font-family', /night-field__heading/);
	}, async (tab, deck) => {
		expect(adjust(deck)).toEqual([{ at: '/caption', font: 'heading' }]);
		await select(tab, 'rule-30');
		await expect(said(tab, CAPTION)).toHaveCSS('font-size', '22px');
	});
	await button(panel(page), '상위 요소').click();
	await expect(outline(page)).toBeVisible();
	await controls.save('setAdjust', async () => {
		await field(page, 'size').fill('44');
		await field(page, 'size').press('Enter');
	}, async () => {
		await expect(said(page, CAPTION)).toHaveCSS('font-size', '44px');
	});
	await pick(page, CAPTION);
	await copyButton(page).click();
	await select(page, 'cover');
	await controls.save('setAdjust', async () => { await pick(page, COVER); }, async (tab, deck) => {
		expect(adjust(deck, 'cover')).toEqual([{ at: '/title', size: 44 }]);
		await expect(said(tab, COVER)).toHaveCSS('font-size', '44px');
	});
});

test('제목의 크기와 굵기를 바꾸면 적는 동안에는 무대에만 보이고, 확정한 값은 다시 열어도 같다', async ({ page, controls }) => {
	await columns(page, controls);
	const title = said(page, TITLE);
	const [first, before] = await title.evaluate((node) => [getComputedStyle(node).fontSize, getComputedStyle(node).fontWeight]);
	await pick(page, TITLE);
	const size = field(page, 'size');
	await expect(size).toHaveValue(String(parseFloat(first ?? '')));
	await size.fill('72');
	await expect(title).toHaveCSS('font-size', '72px');
	await controls.unchanged();
	await size.press('Escape');
	await expect(title).toHaveCSS('font-size', first ?? '');
	await controls.unchanged();
	await controls.save('setAdjust', async () => {
		await size.fill('72');
		await size.press('Enter');
	}, async (tab, deck) => {
		expect(adjust(deck)).toEqual([{ at: '/title', size: 72 }]);
		await expect(said(tab, TITLE)).toHaveCSS('font-size', '72px');
	});
	await expect(size).toHaveValue('72');
	const weight = before === '400' ? '700' : '400';
	await controls.save('setAdjust', () => choose(page, '굵기', new RegExp('^' + weight)), async (tab, deck) => {
		expect(adjust(deck)).toEqual([{ at: '/title', size: 72, weight: Number(weight) }]);
		await expect(said(tab, TITLE)).toHaveCSS('font-weight', weight);
	});
	await controls.save('setAdjust', () => button(panel(page), '원래대로').click(), async (tab, deck) => {
		expect(adjust(deck)).toBeUndefined();
		await expect(said(tab, TITLE)).toHaveCSS('font-size', first ?? '');
	});
});

test('끄는 동안에는 저장하지 않고, 놓을 때 한 번 저장한 자리를 ⌘Z 한 번에 되돌린다', async ({ page, controls }) => {
	await columns(page, controls);
	const title = said(page, TITLE);
	const at = await pick(page, TITLE);
	const from = await box(title);
	const drag = async (x: number, y: number) => {
		await page.mouse.move(at.x, at.y);
		await page.mouse.down();
		await page.mouse.move(at.x + x / 2, at.y + y / 2, { steps: 4 });
		await page.mouse.move(at.x + x, at.y + y, { steps: 4 });
		await expect.poll(async () => (await boxNow(title)).x - from.x).toBeGreaterThan(x - 8);
	};
	await drag(90, 24);
	await controls.unchanged();
	await page.keyboard.press('Escape');
	await page.mouse.up();
	await expect.poll(async () => Math.abs((await boxNow(title)).x - from.x)).toBeLessThan(1);
	await controls.unchanged();
	// 두 번 누르기로 치지 않게 앞의 누르기와 띄운다
	await page.waitForTimeout(600);
	await controls.save('setAdjust', async () => {
		await drag(90, 24);
		await page.mouse.up();
	}, async (tab, deck) => {
		const [item, ...rest] = adjust(deck) ?? [];
		expect(rest).toEqual([]);
		expect(item).toEqual({ at: '/title', move: [expect.any(Number), expect.any(Number)] });
		expect(item?.move?.[0]).toBeGreaterThan(100);
		const moved = await box(said(tab, TITLE));
		const here = await box(title);
		expect(Math.abs(moved.x - here.x)).toBeLessThan(1.5);
		expect(Math.abs(moved.y - here.y)).toBeLessThan(1.5);
	});
	await expect(panel(page)).toContainText(TITLE);
	await controls.save('undo', () => page.keyboard.press('ControlOrMeta+z'), (_, deck) => {
		expect(adjust(deck)).toBeUndefined();
		return Promise.resolve();
	});
	await expect.poll(async () => Math.abs((await boxNow(title)).x - from.x)).toBeLessThan(1);
	await expect(panel(page)).toContainText(TITLE);

	await controls.save('setAdjust', () => nudge(page), (_, deck) => {
		expect(adjust(deck)).toEqual([{ at: '/title', move: [2, 10] }]);
		return Promise.resolve();
	});
	const grip = await box(page.locator('[data-element-grip]'));
	const wide = (await box(title)).width;
	await controls.save('setAdjust', async () => {
		await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
		await page.mouse.down();
		await page.mouse.move(grip.x - 60, grip.y + grip.height / 2, { steps: 5 });
		await expect.poll(async () => (await boxNow(title)).width).toBeLessThan(wide - 40);
		await page.mouse.up();
	}, (_, deck) => {
		expect(adjust(deck)).toEqual([{ at: '/title', move: [2, 10], width: expect.any(Number) }]);
		return Promise.resolve();
	});
});

test('멈춤점마다 바뀌는 제목은 이 칸의 글 모두로 시작하고, 키운 크기가 다음 멈춤점에서도 같다', async ({ page, controls }) => {
	await controls.open(async (deck) => {
		await putOverlayDecks(controls.repo.root);
		deck.segments = [{
			id: 'steps', scene: 'title-steps', sceneVersion: 1, seed: 1, props: { titles: STEPS }, beats: [{ at: 0.5, dur: 200 }, { at: 1, dur: 200 }]
		}];
	});
	const [one = '', two = '', three = ''] = STEPS;
	await pick(page, one);
	const targets = panel(page).getByRole('group', { name: '바꿀 글' });
	await expect(radio(targets, '이 칸의 글 모두')).toBeChecked();
	await controls.save('setAdjust', async () => {
		await field(page, 'size').fill('60');
		await field(page, 'size').press('Enter');
	}, async (tab, deck) => {
		expect(adjust(deck, 'steps')).toEqual([{ at: '/titles', size: 60 }]);
		await expect(said(tab, one)).toHaveCSS('font-size', '60px');
	});
	// 고른 채 멈춤점을 옮기면 그 자리에 선 글을 이어서 고른다
	await page.locator('[data-stop="1"]').click();
	await expect(said(page, two)).toHaveCSS('font-size', '60px');
	await expect(panel(page)).toContainText(two);
	await expect(field(page, 'size')).toHaveValue('60');
	await radio(targets, '이 글만').click();
	await controls.save('setAdjust', async () => {
		await field(page, 'size').fill('44');
		await field(page, 'size').press('Enter');
	}, async (_, deck) => {
		expect(adjust(deck, 'steps')).toEqual([{ at: '/titles', size: 60 }, { at: '/titles/1', text: two, size: 44 }]);
		return Promise.resolve();
	});
	await expect(said(page, two)).toHaveCSS('font-size', '44px');
	await page.locator('[data-stop="2"]').click();
	await expect(said(page, three)).toHaveCSS('font-size', '60px');
	const list = page.locator('[data-adjust-list]');
	await list.locator('summary').click();
	await expect(list).toContainText('고친 요소 2개');
	await expect(list.getByRole('listitem').filter({ hasText: two })).toContainText('이 장면에 없음');
	await controls.save('setAdjust', () => button(list, two + ' 되돌리기').click(), (_, deck) => {
		expect(adjust(deck, 'steps')).toEqual([{ at: '/titles', size: 60 }]);
		return Promise.resolve();
	});
});

test('두 단의 비율을 단추와 경계로 바꾸고 좌우를 바꾼다', async ({ page, controls }) => {
	await columns(page, controls);
	const controlsBox = page.locator('[data-column-controls]');
	const picture = stage(page).locator('figure, img').first();
	const wide = (await box(picture)).width;
	await expect(radio(controlsBox, '1:1')).toBeChecked();
	await controls.save('setAdjust', () => radio(controlsBox, '1:2').click(), (_, deck) => {
		expect(adjust(deck)).toEqual([{ at: expect.any(String), tag: 'div', of: expect.any(Number), cols: [1, 2] }]);
		return Promise.resolve();
	});
	await expect.poll(async () => (await boxNow(picture)).width / wide).toBeGreaterThan(1.25);
	const words = said(page, POINT);
	expect((await box(words)).x).toBeLessThan((await box(picture)).x);
	await controls.save('setAdjust', () => controlsBox.getByRole('button').last().click(), async (_, deck) => {
		expect(adjust(deck)?.[0]).toMatchObject({ cols: [2, 1], swap: true });
		return Promise.resolve();
	});
	await expect.poll(async () => (await boxNow(words)).x > (await boxNow(picture)).x).toBe(true);
	expect((await box(picture)).width / wide).toBeGreaterThan(1.25);

	// 경계 가까이에 가면 손잡이가 보이고, 끌어 놓으면 한 번 저장한다
	const { x, width, y, height } = await box(picture);
	const split = page.locator('[data-column-split]');
	await page.mouse.move(x + width + 4, y + height / 2);
	await expect(split).toBeVisible();
	const handle = await box(split);
	await controls.save('setAdjust', async () => {
		await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
		await page.mouse.down();
		await page.mouse.move(handle.x - 60, handle.y + handle.height / 2, { steps: 6 });
		await expect.poll(async () => (await boxNow(picture)).width).toBeLessThan(width - 30);
		await page.mouse.up();
	}, (_, deck) => {
		const [left = 0, right = 1] = adjust(deck)?.[0]?.cols ?? [];
		expect(left / right).toBeLessThan(1.8);
		expect(left / right).toBeGreaterThan(1);
		return Promise.resolve();
	});
});

test('고른 요소의 값을 같은 장면의 다른 구간에 적용하고, 알림의 되돌리기로 한 번에 걷는다', async ({ page, controls }) => {
	await columns(page, controls, 2);
	const copied = await clipboard(page);
	await page.reload();
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 45_000 });
	await select(page, 'rule-30');
	await pick(page, POINT);
	const item = { at: '/points/1', text: POINT, size: 34 };
	await controls.save('setAdjust', async () => {
		await field(page, 'size').fill('34');
		await field(page, 'size').press('Enter');
	}, (_, deck) => {
		expect(deck.segments.map((segment) => segment.adjust)).toEqual([[item], undefined, undefined]);
		return Promise.resolve();
	});
	await controls.save('spreadAdjust', () => button(panel(page), '모양이 같은 슬라이드 2장에도 적용').click(), (_, deck) => {
		expect(deck.segments.map((segment) => segment.adjust)).toEqual([[item], [item], [item]]);
		return Promise.resolve();
	});
	const toast = page.getByText('모양이 같은 다른 슬라이드 2장에 이 요소의 값을 적용했습니다.', { exact: true });
	await expect(toast).toBeVisible();
	await controls.save('undo', () => page.locator('[data-sonner-toast]').filter({ has: toast }).getByRole('button', { name: '되돌리기' }).click(), (_, deck) => {
		expect(deck.segments.map((segment) => segment.adjust)).toEqual([[item], undefined, undefined]);
		return Promise.resolve();
	});
	await button(panel(page), '에이전트용 주소 복사').click();
	await expect.poll(() => copied.length).toBe(1);
	expect(copied[0]).toContain('/points/1');
	expect(copied[0]).toContain(POINT);
	// 내용 칸에서 그 글을 고쳐도 고른 채로 남는다
	const words = page.locator('[data-at="/points/1"]');
	await controls.save('setProps', async () => {
		await words.fill('고친 글');
		await expect(said(page, '고친 글')).toBeVisible();
		await words.press('Enter');
	}, (_, deck) => {
		expect(adjust(deck)).toEqual([{ ...item, text: '고친 글' }]);
		return Promise.resolve();
	});
	await expect(panel(page)).toContainText('고친 글');
	await expect(field(page, 'size')).toHaveValue('34');
});

// 무대를 누르면 초점이 덮개에 온다. 요소를 고른 채 누른 지우기 키가 구간에 닿으면 구간이 통째로 사라진다.
test('요소를 고른 채 누른 지우기, 잘라내기, 복제는 구간에 닿지 않고, 고르지 않았거나 목록의 줄에서는 구간의 일이다', async ({ page, controls }) => {
	await columns(page, controls, 5);
	const keys = ['Backspace', 'Delete', 'ControlOrMeta+x', 'ControlOrMeta+d'];
	await pick(page, TITLE);
	await expect(cover(page)).toBeFocused();
	for (const key of keys) await page.keyboard.press(key);
	await expect(segments(page)).toHaveCount(6);
	await expect(page.getByText('슬라이드에 든 글과 그림은 여기서 삭제할 수 없습니다. 내용 칸에서 삭제하세요.', { exact: true })).toBeVisible();
	// 멈춤점을 옮기던 화살표도 고른 동안에는 요소의 것이다
	await expect(page.locator('[data-segment-id="rule-30"]')).toHaveAttribute('aria-current', 'true');
	await panel(page).getByRole('combobox', { name: '글꼴', exact: true }).focus();
	// 시험용 WebKit은 단추에서 누른 ⌫로 앞 화면에 돌아간다. 편집기의 일이 아니라서 뺀다
	for (const key of keys.slice(1)) await page.keyboard.press(key);
	await expect(segments(page)).toHaveCount(6);
	await field(page, 'size').focus();
	await page.keyboard.press('ControlOrMeta+d');
	await expect(segments(page)).toHaveCount(6);
	await field(page, 'size').press('Escape');
	await controls.unchanged();

	// 목록의 줄에 초점이 있으면 요소를 고른 채라도 구간의 일이다. 글을 고치러 가는 두 번 누르기가 되지 않게 앞의 누르기와 띄운다
	await page.waitForTimeout(600);
	await pick(page, TITLE);
	await page.locator('[data-segment-id="rule-30"]').focus();
	await page.keyboard.press('ControlOrMeta+d');
	await expect(segments(page)).toHaveCount(7);
	await page.keyboard.press('Backspace');
	await expect(segments(page)).toHaveCount(6);

	// 고른 것을 놓으면 무대의 키는 지금까지와 같다
	await select(page, 'more-2');
	// 두 번 누르기로 치지 않게 앞의 누르기와 띄운다
	await page.waitForTimeout(600);
	await pick(page, TITLE);
	await page.keyboard.press('Escape');
	await expect(panel(page)).toHaveCount(0);
	await expect(cover(page)).toBeFocused();
	await page.keyboard.press('ControlOrMeta+d');
	await expect(segments(page)).toHaveCount(7);
	await cover(page).focus();
	await page.keyboard.press('Backspace');
	await expect(segments(page)).toHaveCount(6);
});

test('글 폭만큼만 놓인 핵심 질문의 머리글도 정렬을 누른 쪽으로 간다', async ({ page, controls }) => {
	const props = await preview('key-question');
	await controls.open((deck) => {
		deck.segments = [{ id: 'question', scene: 'key-question', sceneVersion: 1, seed: 1, props, beats: [] }];
	});
	const label = said(page, props.label);
	const start = await box(label);
	await pick(page, props.label);
	const align = panel(page).getByRole('group', { name: '정렬' });
	const now = await align.getByRole('radio', { checked: true }).getAttribute('aria-label');
	const [name, value] = now === '오른쪽 맞춤' ? ['왼쪽 맞춤', 'left'] : ['오른쪽 맞춤', 'right'];
	await controls.save('setAdjust', () => radio(align, name).click(), async (tab, deck) => {
		expect(adjust(deck, 'question')).toEqual([{ at: '/label', align: value }]);
		const moved = await box(said(tab, props.label));
		expect(Math.abs(moved.x - start.x)).toBeGreaterThan(40);
		expect(Math.abs(moved.width - start.width)).toBeLessThan(1);
	});
	await expect.poll(async () => Math.abs((await boxNow(label)).x - start.x)).toBeGreaterThan(40);
});

test('자유 배치에서는 상자 도구로 고른 글 상자의 글꼴과 정렬을 바꾸고, 자리는 상자 도구가 맡는다', async ({ page, controls }) => {
	const props = await preview('free-layout');
	const boxes = props.boxes.map((one: object) => ({ ...one, appear: 0 }));
	await controls.open((deck) => {
		deck.theme = 'night-field';
		deck.segments = [{ id: 'boxes', scene: 'free-layout', sceneVersion: 3, seed: 1, props: { boxes }, beats: [] }];
	});
	const at = await middle(said(page, TITLE));
	await page.mouse.click(at.x, at.y);
	await expect(panel(page)).toContainText(TITLE);
	await expect(outline(page)).toHaveCount(0);
	await expect(button(panel(page), '상위 요소')).toHaveCount(0);
	for (const name of ['x', 'y', 'width']) await expect(field(page, name)).toHaveCount(0);
	const align = panel(page).getByRole('group', { name: '정렬' });
	await controls.save('setAdjust', () => radio(align, '가운데 맞춤').click(), async (tab, deck) => {
		expect(adjust(deck, 'boxes')).toEqual([{ at: '/boxes/0', text: TITLE, align: 'center' }]);
		await expect(said(tab, TITLE)).toHaveCSS('text-align', 'center');
	});
	await expect(panel(page)).toContainText(TITLE);
	await controls.save('setAdjust', async () => {
		await field(page, 'size').fill('48');
		await field(page, 'size').press('Enter');
	}, async (tab, deck) => {
		expect(adjust(deck, 'boxes')).toEqual([{ at: '/boxes/0', text: TITLE, size: 48, align: 'center' }]);
		await expect(said(tab, TITLE)).toHaveCSS('font-size', '48px');
	});
	const family = await said(page, TITLE).evaluate((node) => getComputedStyle(node).fontFamily);
	await controls.save('setAdjust', () => choose(page, '글꼴', '본문 글꼴'), async (tab, deck) => {
		expect(adjust(deck, 'boxes')).toEqual([expect.objectContaining({ at: '/boxes/0', size: 48, font: expect.any(String) })]);
		await expect(said(tab, TITLE)).not.toHaveCSS('font-family', family);
	});
	const link = page.locator('[data-element-link]');
	async function webLink(at: string, url: string) {
		await link.getByRole('combobox', { name: '링크', exact: true }).selectOption('web');
		await link.getByRole('textbox', { name: '웹 주소' }).fill(url);
		await controls.save('setLinks', () => button(link, '적용').click(), async (_, deck) => {
			expect(deck.segments[0].links?.at(-1)).toMatchObject({ at, to: { url } });
		});
	}
	await webLink('/boxes/0', 'https://example.org/text');
	// 두 번 누르면 그 상자의 글 칸으로 간다
	const again = await middle(said(page, TITLE));
	await page.mouse.dblclick(again.x, again.y);
	const words = page.locator('[data-at="/boxes/0/text"]');
	await expect(words).toBeFocused();
	expect(await words.evaluate((node) => node instanceof HTMLTextAreaElement && node.selectionEnd - node.selectionStart)).toBe(TITLE.length);
	// 그림 상자를 고르면 글의 칸이 남지 않는다
	const order = page.getByRole('combobox', { name: '상자 순서' });
	await expect(order).toHaveText(/^1\./);
	await order.click();
	await page.getByRole('option', { name: /^4\./ }).click();
	await expect(panel(page)).toHaveCount(0);
	await webLink('/boxes/3', 'https://example.org/');
	// 다른 상자의 글을 쓰던 중에 두 번 눌러도 쓰던 글을 저장하고 누른 상자의 글로 간다
	await order.click();
	await page.getByRole('option', { name: /^1\./ }).click();
	const other = boxes.findIndex((one: { kind: string }, index: number) => index > 0 && one.kind === 'text');
	const there = await middle(said(page, boxes[other].text));
	await controls.save('setProps', async () => {
		await words.fill('고친 글');
		// 쓰는 글을 무대가 다 그린 뒤에 누른다
		await expect(said(page, '고친 글')).toBeVisible();
		await expect(page.locator('iframe[data-drawn-segment="boxes"]')).toHaveCount(1);
		await page.mouse.dblclick(there.x, there.y, { delay: 40 });
	}, (_, deck) => {
		expect(JSON.stringify(deck.segments[0].props.boxes)).toContain('고친 글');
		return Promise.resolve();
	});
	await expect(page.locator(`[data-at="/boxes/${other}/text"]`)).toBeFocused();
});

test('자유 배치에서 상자의 글을 쓰다가 무대에서 다른 상자를 누르면 쓰던 글을 저장하고 누른 상자를 연다', async ({ page, controls }) => {
	const props = await preview('free-layout');
	const boxes = props.boxes.map((one: object) => ({ ...one, appear: 0 }));
	const other = boxes.findIndex((one: { kind: string }, index: number) => index > 0 && one.kind === 'text');
	await controls.open((deck) => {
		deck.segments = [{ id: 'boxes', scene: 'free-layout', sceneVersion: 3, seed: 1, props: { boxes }, beats: [] }];
	});
	const words = page.getByRole('textbox', { name: '글', exact: true });
	/** 쓰는 글을 무대가 다 그릴 때까지 기다린다 */
	const write = async (text: string) => {
		await words.fill(text);
		await expect(said(page, text)).toBeVisible();
		await expect(page.locator('iframe[data-drawn-segment="boxes"]')).toHaveCount(1);
	};
	const at = await middle(said(page, TITLE));
	await page.mouse.click(at.x, at.y);
	await expect(words).toHaveValue(TITLE);
	const there = await middle(said(page, boxes[other].text));
	const saved = boxes.with(0, { ...boxes[0], text: '고친 글' });
	await controls.save('setProps', async () => {
		await write('고친 글');
		await page.mouse.click(there.x, there.y, { delay: 40 });
	}, (_, deck) => {
		expect(deck.segments[0].props.boxes).toEqual(saved);
		return Promise.resolve();
	});
	const tools = page.locator('[data-slot="free-layout-tools"]');
	await expect(words).toHaveValue(boxes[other].text);
	await expect(tools).toHaveAttribute('data-picked', String(other));

	// 한글을 조합하던 중이면 초점을 잃는 그 자리에서 조합이 끝난다
	const first = await middle(said(page, '고친 글'));
	await controls.save('setProps', async () => {
		await write('둘째');
		await words.evaluate((node: HTMLTextAreaElement) => {
			node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
			node.addEventListener('blur', () => node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })), { capture: true, once: true });
		});
		await words.fill('둘째 글');
		await page.mouse.click(first.x, first.y, { delay: 40 });
	}, (_, deck) => {
		saved[other] = { ...saved[other], text: '둘째 글' };
		expect(deck.segments[0].props.boxes).toEqual(saved);
		return Promise.resolve();
	});
	await expect(words).toHaveValue('고친 글');
	await expect(tools).toHaveAttribute('data-picked', '0');

	// 속성 칸의 수는 초점을 잃는 그 자리에서 저장된다
	const second = await middle(said(page, '둘째 글'));
	await controls.save('setProps', async () => {
		await page.locator('[data-field-group="list"]').getByLabel('가로 위치').fill('90');
		// 쓰는 수를 무대가 다 그린 뒤에 누른다
		await expect(page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert]) [data-box="0"]')).toHaveCSS('left', '90px');
		await expect(page.locator('iframe[data-drawn-segment="boxes"]')).toHaveCount(1);
		await page.mouse.click(second.x, second.y, { delay: 40 });
	}, (_, deck) => {
		saved[0] = { ...saved[0], x: 90 };
		expect(deck.segments[0].props.boxes).toEqual(saved);
		return Promise.resolve();
	});
	await expect(tools).toHaveAttribute('data-picked', String(other));
	await expect(page.getByText('칸이 사라져 쓰던 글을 저장하지 못했습니다.')).toHaveCount(0);
});

test('무대에서 글을 고르면 속성의 목록도 그 글이 든 항목을 연다. 쓰던 글은 쓰던 항목에 저장하고, 목록에서 고른 항목은 남는다', async ({ page, controls }) => {
	const props = await preview('timeline');
	await controls.open((deck) => {
		deck.segments = [{ id: 'line', scene: 'timeline', sceneVersion: 1, seed: 1, props, beats: [{ at: 1 }] }];
	});
	const list = page.locator('[data-field-group="list"]');
	const order = list.getByRole('combobox', { name: '항목 순서' });
	const name = list.getByRole('textbox', { name: '이름', exact: true });
	const names = (deck: DeckJson) => {
		const { items } = deck.segments[0].props;
		return Array.isArray(items) ? items.map((item) => Object(item).name) : items;
	};
	await expect(order).toHaveText(/^1\./);
	await name.fill('생명 게임 칼럼');
	await controls.save('setProps', async () => { await pick(page, '규칙 110'); }, (_, deck) => {
		expect(names(deck)).toEqual(['생명 게임 칼럼', '규칙 번호', '규칙 110', '전부 그려 보기', '상태 늘리기']);
		return Promise.resolve();
	});
	await expect(order).toHaveText(/^3\./);
	await expect(name).toHaveValue('규칙 110');

	// 고치고 무대를 다시 그려도 무대에서 고른 글은 그대로이므로 목록에서 고른 항목이 남는다.
	await order.click();
	await page.getByRole('option', { name: /^2\./ }).click();
	await controls.save('setProps', async () => {
		await name.fill('규칙의 번호');
		await name.press('Enter');
	}, (_, deck) => {
		expect(names(deck)).toEqual(['생명 게임 칼럼', '규칙의 번호', '규칙 110', '전부 그려 보기', '상태 늘리기']);
		return Promise.resolve();
	});
	await expect(panel(page)).toContainText('규칙 110');
	await expect(outline(page)).toBeVisible();
	await expect(order).toHaveText(/^2\./);

	await pick(page, '전부 그려 보기');
	await expect(order).toHaveText(/^4\./);
	await pick(page, props.title);
	await expect(order).toHaveText(/^4\./);
});

test('목록에서 고른 항목을 옮기거나 지워 무대에서 고른 글의 번호가 밀려도 목록은 그 항목에 머문다. 무대의 항목은 되돌리거나 옮겨 보는 동안에도 놓치지 않는다', async ({ page, controls }) => {
	const props = await preview('timeline');
	await controls.open((deck) => {
		deck.segments = [{ id: 'line', scene: 'timeline', sceneVersion: 1, seed: 1, props, beats: [{ at: 1 }] }];
	});
	const list = page.locator('[data-field-group="list"]');
	const order = list.getByRole('combobox', { name: '항목 순서' });
	/** 무대가 다시 그려 고른 글을 새 자리에서 찾을 때까지 기다린다 */
	const follows = (text: string) => expect.poll(async () => Math.abs((await boxNow(said(page, text))).x - (await boxNow(outline(page))).x)).toBeLessThan(20);
	async function moves(act: () => Promise<void>, text: string) {
		const from = (await box(outline(page))).x;
		await act();
		await expect.poll(async () => Math.abs((await boxNow(outline(page))).x - from), { message: '고른 글이 옮겨지지 않았다' }).toBeGreaterThan(20);
		await follows(text);
	}
	const press = (name: string, text: string) => moves(() => button(list, name).click(), text);
	const item = async (option: RegExp) => {
		await order.click();
		await page.getByRole('option', { name: option }).click();
	};

	// 목록은 항목을 번호와 때로 적는다. 다섯째(「다음 달」)를 두 번 올리면 무대에서 고른 셋째가 넷째로 밀린다
	await pick(page, '규칙 110');
	await expect(order).toHaveText(/^3\./);
	await item(/^5\./);
	await button(list, '위로').click();
	await expect(order).toHaveText('4. 다음 달');
	await press('위로', '규칙 110');
	await expect(order).toHaveText('3. 다음 달');

	// 첫째를 지우면 무대에서 고른 다섯째가 넷째로 당겨진다
	await pick(page, '전부 그려 보기');
	await expect(order).toHaveText(/^5\./);
	await item(/^1\./);
	await press('삭제', '전부 그려 보기');
	await expect(order).toHaveText('1. 1983');
	await expect(list.getByRole('textbox', { name: '이름', exact: true })).toHaveValue('규칙 번호');

	// 무대에서 다시 고르면 그 항목을 열고, 그 항목을 옮긴 뒤에는 되돌려도 함께 간다
	await pick(page, '규칙 110');
	await expect(order).toHaveText('3. 2004');
	await press('위로', '규칙 110');
	await expect(order).toHaveText('2. 2004');
	await button(page, '되돌리기').click();
	await expect(order).toHaveText('3. 2004');
	await follows('규칙 110');

	// 방향키로 옮겨 보는 동안 무대는 옮긴 차례를 그리지만, 목록의 차례는 놓을 때 바뀐다
	const carry = async (key: string) => {
		await moves(() => page.keyboard.press(key), '규칙 110');
		await expect(order).toHaveText('3. 2004');
	};
	await button(list, '순서 이동').press('Space');
	await carry('ArrowUp');
	await page.keyboard.press('Escape');
	await expect(order).toHaveText('3. 2004');
	await button(list, '순서 이동').press('Space');
	for (const key of ['ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowUp']) await carry(key);
	await page.keyboard.press('Space');
	await expect(order).toHaveText('1. 2004');
	await expect(list.getByRole('textbox', { name: '이름', exact: true })).toHaveValue('규칙 110');
	await follows('규칙 110');
});

test('읽기 전용에서는 요소를 고르고 참조를 복사할 수 있지만 바꾸거나 끌 수 없다', async ({ page, controls }) => {
	await columns(page, controls, 1);
	await page.route('**/api/decks/demo', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, headers: { ...response.headers(), 'x-deck-writable': '0' } });
	});
	await page.reload();
	await expect(page.locator('[data-inspector]').getByText('읽기 전용', { exact: true })).toBeVisible();
	await select(page, 'rule-30');
	await expect(page.locator('[data-column-controls]')).toBeVisible();
	await expect(page.locator('[data-element-hint]')).toHaveCount(0);
	const at = await pick(page, TITLE);
	for (const name of ['글꼴', '굵기']) await expect(panel(page).getByRole('combobox', { name, exact: true })).toBeDisabled();
	for (const name of ['size', 'x', 'y', 'width']) await expect(field(page, name)).toHaveAttribute('readonly', '');
	for (const name of ['원래대로', '모양이 같은 슬라이드 1장에도 적용']) await expect(button(panel(page), name)).toBeDisabled();
	await expect(radio(page.locator('[data-column-controls]'), '1:2')).toBeDisabled();
	await expect(button(panel(page), '에이전트용 주소 복사')).toBeEnabled();
	await expect(page.locator('[data-element-grip], [data-column-split]')).toHaveCount(0);
	const from = await box(said(page, TITLE));
	await page.waitForTimeout(600);
	await page.mouse.move(at.x, at.y);
	await page.mouse.down();
	await page.mouse.move(at.x + 80, at.y + 30, { steps: 5 });
	await page.mouse.up();
	await cover(page).press('ArrowRight');
	expect(await box(said(page, TITLE))).toEqual(from);
	await expect(button(page, '되돌리기')).toBeDisabled();
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('멈춤점마다 서는 제목을 옮긴 뒤 같은 장면에 적용하면 칸의 값과 옮긴 자리가 함께 가고, 받는 구간의 크기는 남는다', async ({ page, controls }) => {
	const [one = ''] = STEPS;
	await controls.open(async (deck) => {
		await putOverlayDecks(controls.repo.root);
		const steps = (id: string) => ({ id, scene: 'title-steps', sceneVersion: 1, seed: 1, props: { titles: STEPS }, beats: [{ at: 1, dur: 200 }] });
		deck.segments = [steps('steps'), { ...steps('twin'), adjust: [{ at: '/titles', size: 64 }] }];
	});
	await pick(page, one);
	await expect(radio(panel(page).getByRole('group', { name: '바꿀 글' }), '이 칸의 글 모두')).toBeChecked();
	const moved = { at: '/titles/0', text: one, move: [2, 10] };
	await controls.save('setAdjust', () => nudge(page), (_, deck) => {
		expect(adjust(deck, 'steps')).toEqual([moved]);
		return Promise.resolve();
	});
	const spread = button(panel(page), '모양이 같은 슬라이드 1장에도 적용');
	await controls.save('spreadAdjust', () => spread.click(), (_, deck) => {
		expect(adjust(deck, 'twin')).toEqual([{ at: '/titles', size: 64 }, moved]);
		return Promise.resolve();
	});
	const toast = page.getByText('모양이 같은 다른 슬라이드 1장에 이 요소의 값을 적용했습니다.', { exact: true });
	await expect(toast).toBeVisible();
	await controls.save('undo', () => page.locator('[data-sonner-toast]').filter({ has: toast }).getByRole('button', { name: '되돌리기' }).click(), (_, deck) => {
		expect(adjust(deck, 'twin')).toEqual([{ at: '/titles', size: 64 }]);
		return Promise.resolve();
	});
	await controls.save('setAdjust', async () => {
		await field(page, 'size').fill('60');
		await field(page, 'size').press('Enter');
	}, (_, deck) => {
		expect(adjust(deck, 'steps')).toEqual([moved, { at: '/titles', size: 60 }]);
		return Promise.resolve();
	});
	await controls.save('spreadAdjust', () => spread.click(), (_, deck) => {
		expect(adjust(deck, 'twin')).toEqual([{ at: '/titles', size: 60 }, moved]);
		return Promise.resolve();
	});
});

test('끄는 중에 ⌘Z를 누르면 그 끌기는 끝난 것이라, 더 움직이고 놓아도 저장하지 않는다', async ({ page, controls }) => {
	await columns(page, controls);
	const title = said(page, TITLE);
	const at = await pick(page, TITLE);
	const from = await box(title);
	await controls.save('setAdjust', () => cover(page).press('Shift+ArrowDown'), (_, deck) => {
		expect(adjust(deck)).toEqual([{ at: '/title', move: [0, 10] }]);
		return Promise.resolve();
	});
	await controls.save('undo', async () => {
		await page.mouse.move(at.x, at.y);
		await page.mouse.down();
		await page.mouse.move(at.x + 60, at.y + 20, { steps: 5 });
		await expect.poll(async () => (await boxNow(title)).x - from.x).toBeGreaterThan(50);
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(async () => Math.abs((await boxNow(title)).x - from.x)).toBeLessThan(1);
		// 새 그림에서 요소를 다시 잰 뒤에도 잡지 않는다
		await expect(field(page, 'y')).toHaveValue('0');
		await page.waitForTimeout(500);
		for (const x of [62, 70, 80]) await page.mouse.move(at.x + x, at.y + 20);
		await page.waitForTimeout(300);
		expect(Math.abs((await box(title)).x - from.x)).toBeLessThan(1);
		await page.mouse.up();
	}, (_, deck) => {
		expect(adjust(deck)).toBeUndefined();
		return Promise.resolve();
	});
	await expect(button(page, '다시 실행')).toBeEnabled();
	await expect(panel(page)).toContainText(TITLE);
});

test('화면을 다시 그리는 동안 누른 자리도 새 그림에서 고른다', async ({ page, controls }) => {
	await columns(page, controls);
	const next = await middle(said(page, POINT));
	const at = await pick(page, TITLE);
	// 화살표로 옮긴 값은 다음 누르기가 저장하므로, 누른 때에는 늘 다시 그리는 중이다
	await cover(page).press('ArrowRight');
	await page.mouse.click(next.x, next.y);
	await expect(panel(page)).toContainText(POINT);
	await page.waitForTimeout(600);

	// 새 그림의 답을 붙들어, 크기를 바꾼 직후를 만든다
	await page.evaluate(() => {
		const held: MessageEvent<unknown>[] = [];
		const hold = (event: MessageEvent<unknown>) => {
			if (!event.isTrusted || !event.data || typeof event.data !== 'object' || !('type' in event.data) || event.data.type !== 'preview-drawn') return;
			event.stopImmediatePropagation();
			held.push(event);
		};
		window.addEventListener('message', hold, { capture: true });
		window.addEventListener('let-go', () => {
			window.removeEventListener('message', hold, { capture: true });
			for (const { data, origin, source } of held) window.dispatchEvent(new MessageEvent('message', { data, origin, source }));
		}, { once: true });
	});
	await field(page, 'size').fill('30');
	await field(page, 'size').press('Enter');
	await page.mouse.click(at.x, at.y);
	await page.evaluate(() => window.dispatchEvent(new Event('let-go')));
	await expect(panel(page)).toContainText(TITLE);
	await expect(outline(page)).toBeVisible();
});

test('전환을 보는 동안 무대를 눌러도 요소를 고르지 않고, 멈춤점에서 고른 요소는 돌아오면 그대로다', async ({ page, controls }) => {
	await columns(page, controls, 1);
	await select(page, 'more-0');
	const title = await middle(said(page, TITLE));
	const picked = page.locator('[data-element-layer][data-picked]');
	const show = async (name: '전환' | '첫 장면') => {
		// 전환으로 가는 단추에는 지금 종류가 적힌다
		const to = name === '전환' ? page.getByRole('button', { name: /^전환: / }) : button(page, name);
		await to.click();
		if (name === '전환') await expect(to).toHaveAttribute('aria-pressed', 'true');
		else await expect(to).toHaveCount(0);
		await expect(page.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-segment', 'more-0');
	};
	await show('전환');
	await page.mouse.click(title.x, title.y);
	await expect(cover(page)).toBeFocused();
	await expect(picked).toHaveCount(0);
	await show('첫 장면');
	await page.waitForTimeout(500);
	await expect(panel(page)).toHaveCount(0);

	await pick(page, TITLE);
	await show('전환');
	await expect(panel(page)).toContainText(TITLE);
	await expect(page.locator('[data-element-box], [data-element-grip], [data-column-split]')).toHaveCount(0);
	await page.mouse.click(title.x, title.y);
	for (const key of ['Backspace', 'ControlOrMeta+x', 'ControlOrMeta+d']) await page.keyboard.press(key);
	await expect(segments(page)).toHaveCount(2);
	await controls.save('setAdjust', async () => {
		await field(page, 'size').fill('50');
		await field(page, 'size').press('Enter');
	}, (_, deck) => {
		expect(adjust(deck, 'more-0')).toEqual([{ at: '/title', size: 50 }]);
		return Promise.resolve();
	});
	// 이 도구가 고친 것이 아니면 요소를 다시 찾아야 하는데, 전환을 보는 동안에는 찾을 수 없다
	const size = field(page, 'size');
	await expect(size).not.toHaveAttribute('readonly');
	const words = page.locator('[data-inspector]').getByRole('textbox', { name: '제목', exact: true });
	await controls.save('setProps', async () => {
		await words.fill('새 제목');
		await words.press('Enter');
	}, () => Promise.resolve());
	const reason = panel(page).getByText('멈춘 장면으로 돌아오면 고칠 수 있습니다.', { exact: true });
	await expect(reason).toBeVisible();
	await expect(size).toHaveAttribute('readonly', '');
	for (const control of [radio(page.locator('[data-column-controls]'), '1:1'), button(panel(page), '원래대로'), button(panel(page), '모양이 같은 슬라이드 1장에도 적용')]) {
		await expect(control).toBeDisabled();
	}
	await show('첫 장면');
	await expect(reason).toHaveCount(0);
	await expect(outline(page)).toBeVisible();
	await expect(size).not.toHaveAttribute('readonly');
	await expect(size).toHaveValue('50');

	// 고른 것이 없으면 전환을 보며 무대를 누른 뒤에도 구간의 단축키가 듣는다
	await cover(page).press('Escape');
	await show('전환');
	await page.mouse.click(title.x, title.y);
	await page.keyboard.press('ControlOrMeta+d');
	await expect(segments(page)).toHaveCount(3);
});

test('아주 빠르게 두 번 눌러도 누른 글에 머물고, 곧바로 다른 자리를 누르면 그 자리의 글을 고른다', async ({ page, controls }) => {
	await columns(page, controls);
	const title = await middle(said(page, TITLE));
	const point = await middle(said(page, POINT));
	const name = panel(page).locator('p').first();
	await page.mouse.dblclick(title.x, title.y);
	await expect(name).toHaveText('제목 · ' + TITLE);
	await page.waitForTimeout(600);
	await page.mouse.click(point.x, point.y);
	await page.mouse.click(title.x, title.y);
	await page.mouse.click(title.x + 30, title.y);
	await expect(name).toHaveText('제목 · ' + TITLE);
	// 시간을 두고 다시 누르면 위 묶음으로 올라간다
	await page.waitForTimeout(600);
	await page.mouse.click(title.x + 30, title.y);
	await expect(name).toContainText('그룹 · ');
});

test('글을 두 번 누르거나 「글 고치기」를 누르면 어느 탭에 있었든 그 글의 칸에 모두 골라진 채 초점이 간다', async ({ page, controls }) => {
	const props = await preview('timeline');
	await controls.open((deck) => {
		deck.segments = [{ id: 'line', scene: 'timeline', sceneVersion: 1, seed: 1, props, beats: [] }];
	});
	const name = page.locator('[data-inspector]').getByRole('textbox', { name: '이름', exact: true });
	const chosen = () => name.evaluate((node) => node instanceof HTMLTextAreaElement && node === document.activeElement
		? node.value.slice(node.selectionStart ?? 0, node.selectionEnd ?? 0) : '');
	const twice = async (text: string) => {
		const at = await middle(said(page, text));
		await page.mouse.dblclick(at.x, at.y);
	};
	await twice('규칙 110');
	await expect.poll(chosen).toBe('규칙 110');
	// 다른 탭, 접은 속성, 이력에서도 간다. 화면은 밀리지 않는다
	for (const leave of ['노트', '덱 설정']) {
		await page.getByRole('radio', { name: leave, exact: true }).click();
		await twice('규칙 110');
		await expect.poll(chosen).toBe('규칙 110');
	}
	await page.getByRole('button', { name: '내용 접기' }).click();
	await expect(page.getByRole('button', { name: '내용 펼치기' })).toBeVisible();
	await twice('규칙 110');
	await expect.poll(chosen).toBe('규칙 110');
	await page.locator('[data-history-open]').click();
	await expect(name).toHaveCount(0);
	await twice('규칙 110');
	await expect.poll(chosen).toBe('규칙 110');
	expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(0);
	await controls.unchanged();

	await controls.save('setProps', async () => {
		await page.keyboard.type('규칙 110의 증명');
		await page.keyboard.press('Enter');
	}, async (tab) => { await expect(said(tab, '규칙 110의 증명')).toBeVisible(); });

	// 한 번 누르면 초점은 무대에 남고, 키보드로는 단추로 간다. 목록에서 다른 항목을 열어 두었어도 그 글의 항목으로 돌아온다
	await pick(page, '규칙 110의 증명');
	await expect(cover(page)).toBeFocused();
	await page.getByRole('combobox', { name: '항목 순서' }).click();
	await page.getByRole('option', { name: /^1\./ }).click();
	await button(panel(page), '글 고치기').press('Enter');
	await expect.poll(chosen).toBe('규칙 110의 증명');
});

test('장면이 목록의 글을 두 곳에 그려도 두 번 누른 글의 항목을 열고 그 칸으로 간다', async ({ page, controls }) => {
	const folder = join(controls.repo.root, 'scenes/twice');
	const items = ['하나', '둘째 것', '셋째 것'];
	await controls.open(async (deck) => {
		await mkdir(folder, { recursive: true });
		await writeFile(join(folder, 'scene.ts'), `import { defineScene, list, text } from '@presentation-hub/scene-kit';
export default defineScene({ id: 'twice', version: 1, name: '차례와 본문', kind: 'slide', props: { items: list(text({ label: '이름' })) } });
`);
		await writeFile(join(folder, 'Scene.svelte'), `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	let { props }: SceneInput = $props();
	const items = $derived(Array.isArray(props.items) ? props.items.map(String) : []);
</script>
<nav>{#each items as one (one)}<span>{one}</span>{/each}</nav>
<main>{#each items as one (one)}<p>{one}</p>{/each}</main>
<style>nav { display: flex; gap: 40px; font-size: 24px; padding: 40px; } main { padding: 40px; } p { font-size: 56px; margin: 0 0 30px; }</style>
`);
		await writeFile(join(folder, 'preview.json'), JSON.stringify({ items }));
		deck.segments = [{ id: 'twice', scene: 'twice', sceneVersion: 1, seed: 1, props: { items }, beats: [] }];
	});
	const body = (text: string) => stage(page).locator('p').filter({ hasText: text });
	const chosen = (at: number, text: string) => expect.poll(() => page.evaluate(() => {
		const node = document.activeElement;
		return node instanceof HTMLTextAreaElement ? [node.dataset.at, node.value.slice(node.selectionStart ?? 0, node.selectionEnd ?? 0)] : null;
	})).toEqual(['/items/' + at, text]);
	for (const [at, text] of [...items.entries()].reverse()) {
		await page.getByRole('radio', { name: '노트', exact: true }).click();
		const { x, y } = await middle(body(text));
		await page.mouse.dblclick(x, y);
		await chosen(at, text);
	}
	// 「글 고치기」는 접힌 목록도 펼쳐서 찾아간다
	await page.locator('[data-list-name="items"]').getByRole('button', { name: /이름 3개/ }).click();
	await button(panel(page), '글 고치기').press('Enter');
	await chosen(0, '하나');
	await controls.unchanged();
});

test('폭 손잡이와 단 경계에서 위아래 화살표는 값도 멈춤점도 바꾸지 않는다', async ({ page, controls }) => {
	await controls.open((deck) => {
		const own = deck.segments.find(({ id }) => id === 'rule-30');
		if (!own) throw new Error('두 단 구간이 없다');
		deck.segments = [{ ...own, adjust: [{ at: '1/2', tag: 'div', of: 1, cols: [2, 1] }] }];
	});
	await select(page, 'rule-30');
	await pick(page, POINT);
	const stop = await page.locator('[data-editor-stage] iframe').getAttribute('data-drawn-stop');
	for (const handle of ['[data-column-split]', '[data-element-grip]']) {
		for (const key of ['ArrowUp', 'ArrowDown', 'Shift+ArrowUp']) await page.locator(handle).press(key);
		await page.waitForTimeout(700);
		await controls.unchanged();
		await expect(page.locator(handle)).toBeFocused();
	}
	await expect(page.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-stop', stop ?? '');
	await controls.save('setAdjust', () => page.locator('[data-column-split]').press('ArrowLeft'), (_, deck) => {
		expect(adjust(deck)?.[0]?.cols).toEqual([65.7, 34.3]);
		return Promise.resolve();
	});
});

test.describe('손가락으로 쓰는 좁은 화면', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('서식 복사로 자유 배치의 글 상자에만 붙이고, 정렬을 받지 못하는 글은 알린다', async ({ page, controls }) => {
		const boxes = (await preview('free-layout')).boxes.slice(0, 2);
		await controls.open(async (deck) => {
			deck.segments = [
				{ id: 'cover', scene: 'cover', sceneVersion: 1, seed: 1, props: await preview('cover'), beats: [], adjust: [{ at: '/title', ...fixed }] },
				{ id: 'boxes', scene: 'free-layout', sceneVersion: 3, seed: 2, props: { boxes }, beats: [] },
				{ id: 'number', scene: 'big-number', sceneVersion: 1, seed: 3, props: await preview('big-number'), beats: [] }
			];
		});
		async function tap(text: string) {
			await page.locator('[data-canvas-wrap]').evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
			const at = await middle(said(page, text));
			await page.touchscreen.tap(at.x, at.y);
			await expect(panel(page)).toContainText(text);
		}
		async function start() {
			await tap(COVER);
			await copyButton(page).tap();
			await expect(copying(page)).toBeVisible();
		}
		await start();
		await select(page, 'boxes');
		await controls.save('setAdjust', () => tap(TITLE), async (_, deck) => {
			expect(deck.segments[1].props.boxes).toEqual(boxes);
			expect(adjust(deck, 'boxes')).toEqual([{ at: '/boxes/0', text: TITLE, ...fixed }]);
			await expect(copying(page)).toBeHidden();
		});
		await select(page, 'cover');
		await start();
		await select(page, 'number');
		await controls.save('setAdjust', () => tap('가지'), async (_, deck) => {
			expect(adjust(deck, 'number')).toEqual([{ at: '/unit', font: fixed.font, weight: fixed.weight, size: fixed.size }]);
			await expect(page.getByRole('status').filter({ hasText: '정렬은 적용할 수 없어 제외했습니다.' })).toBeVisible();
		});
	});

	test('톡 눌러 고르고 바꾼 값을 저장한다. 누르는 자리는 44px 이상이고 화면 밖으로 나가지 않는다', async ({ page, controls }) => {
		await columns(page, controls, 1);
		await page.locator('[data-canvas-wrap]').evaluate((node) => { node.scrollIntoView({ block: 'center' }); });
		const at = await middle(said(page, POINT));
		await page.touchscreen.tap(at.x, at.y);
		await expect(panel(page)).toContainText(POINT);
		const targets = await page.locator('[data-element-panel] button, [data-column-controls] button').evaluateAll((nodes) => nodes.map((node) => {
			const { left, right, height } = node.getBoundingClientRect();
			return { name: node.getAttribute('aria-label') ?? node.textContent.trim(), left, right, height };
		}));
		expect(targets.length).toBeGreaterThan(10);
		for (const { name, left, right, height } of targets) {
			expect(height, name).toBeGreaterThanOrEqual(44);
			expect(left, name).toBeGreaterThanOrEqual(0);
			expect(right, name).toBeLessThanOrEqual(390);
		}
		await controls.save('setAdjust', async () => {
			await field(page, 'size').fill('32');
			await field(page, 'size').press('Enter');
		}, (_, deck) => {
			expect(adjust(deck)).toEqual([{ at: '/points/1', text: POINT, size: 32 }]);
			return Promise.resolve();
		});
	});

	test('자유 배치의 글 상자를 두 번 톡 누르면 그 글 칸으로 가고, 옮겨 온 화면의 단추는 눌리지 않는다', async ({ page, controls, browserName }) => {
		const props = await preview('free-layout');
		const boxes = props.boxes.map((one: object) => ({ ...one, appear: 0 }));
		await controls.open((deck) => {
			deck.segments = [{ id: 'boxes', scene: 'free-layout', sceneVersion: 3, seed: 1, props: { boxes }, beats: [] }];
		});
		const pressed = await page.evaluateHandle(() => {
			const seen: string[] = [];
			document.addEventListener('click', ({ target }) => {
				const at = target instanceof Element ? target.closest('button, [role="combobox"]') : null;
				if (at) seen.push(at.textContent.trim());
			}, true);
			return seen;
		});
		for (const [index, one] of boxes.entries()) {
			if (one.kind !== 'text') continue;
			await page.locator('[data-canvas-wrap]').evaluate((node) => { node.scrollIntoView({ block: 'center' }); });
			const at = await middle(said(page, one.text));
			// 느린 WebKit은 첫 누르기의 답을 기다리는 사이에 두 번 누르기의 시간이 지나, 답을 기다리지 않고 잇는다.
			// Chrome은 닿기와 떼기를 따로 보내, 기다리지 않으면 두 누르기가 섞인다
			const first = page.touchscreen.tap(at.x, at.y);
			if (browserName !== 'webkit') await first;
			await Promise.all([first, page.touchscreen.tap(at.x, at.y)]);
			await expect(page.locator(`[data-at="/boxes/${index}/text"]`)).toBeFocused();
			await page.waitForTimeout(600);
		}
		expect(await pressed.jsonValue()).toEqual([]);
		await controls.unchanged();
	});

	test('고른 상자 밖에서 시작한 손가락 끌기는 브라우저가 스크롤로 거두지 않아도 요소를 옮기지 않는다', async ({ page, controls }) => {
		await columns(page, controls);
		await page.locator('[data-canvas-wrap]').evaluate((node) => { node.scrollIntoView({ block: 'center' }); });
		const at = await middle(said(page, TITLE));
		await page.touchscreen.tap(at.x, at.y);
		await expect(panel(page)).toContainText(TITLE);
		await expect(outline(page)).toBeVisible();
		const away = await middle(said(page, POINT));
		await page.waitForTimeout(600);
		// pointercancel을 보내지 않는 브라우저를 대신한다
		const swipe = (from: { x: number; y: number }) => cover(page).evaluate((node, { x, y }) => {
			node.setPointerCapture = () => undefined;
			const send = (type: string, dx: number) => node.dispatchEvent(new PointerEvent(type, {
				pointerId: 7, pointerType: 'touch', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
				clientX: x + dx, clientY: y, bubbles: true, cancelable: true
			}));
			send('pointerdown', 0);
			for (const dx of [6, 12, 24]) send('pointermove', dx);
			send('pointerup', 24);
		}, from);
		await swipe(away);
		await controls.unchanged();
		await expect(panel(page)).toContainText(TITLE);
		await page.waitForTimeout(600);
		await controls.save('setAdjust', () => swipe(at), (_, deck) => {
			expect(adjust(deck)).toEqual([{ at: '/title', move: [expect.any(Number), 0] }]);
			return Promise.resolve();
		});
	});
});

test.describe('그림 링크의 터치', () => {
	test.use({ hasTouch: true, isMobile: true });

	test('화면을 채운 그림에서 쓸거나 가장자리를 누르면 넘기고 가운데는 링크를 따른다', async ({ controls }) => {
		const image = (await preview('free-layout')).boxes[3];
		const props = { boxes: [{ ...image, x: 0, y: 0, width: 1280, height: 720 }] };
		const slide = { scene: 'free-layout', sceneVersion: 2, seed: 1, props, beats: [] };
		await controls.open(deck => {
			deck.segments = [
				{ ...slide, id: 'first', links: [{ at: '/boxes/0', to: { segment: 'last' } }] },
				{ ...slide, id: 'middle', links: [{ at: '/boxes/0' }] },
				{ ...slide, id: 'last' }
			];
		});
		const page = await controls.present(0);
		try {
			await page.setViewportSize({ width: 390, height: 844 });
			const finger = await page.context().newCDPSession(page);
			const swipe = async (x: number) => {
				await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: 422 }] });
				await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: 422 }] });
				await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			};
			const at = async (stop: number) => {
				await expect(page).toHaveURL(new RegExp('&at=' + stop + '$'));
				await page.evaluate(() => window.__deck.ready());
			};
			await expect(page.locator('.ph-stage:not([inert]) [data-ph-link]')).toBeVisible();
			await swipe(70);
			await at(1);
			await page.touchscreen.tap(195, 422);
			await expect(page.locator('.ph-missing-notice')).toContainText('링크가 꺼져 있습니다.');
			await swipe(320);
			await at(0);
			await page.touchscreen.tap(365, 422);
			await at(1);
			await page.touchscreen.tap(25, 422);
			await at(0);
			await page.touchscreen.tap(195, 422);
			await at(2);
		} finally { await page.close(); }
	});
});

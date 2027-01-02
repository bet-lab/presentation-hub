/** 편집 화면에서 슬라이드를 발표처럼 이어서 보고, 멈춘 자리를 그대로 고친다. */
import { expect, type Page } from '@playwright/test';
import { button, select, stage, test } from '../helpers/editor-controls.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(180_000);

const RUN = { timeout: 30_000 };
const line = (page: Page) => page.locator('[data-scrub]');
const playing = (page: Page) => page.locator('[data-scrub][data-playing]');
const value = async (page: Page) => Number(await line(page).getAttribute('data-value'));
const pan = (page: Page) => stage(page).locator('.board-scene').evaluate((node) => Number(getComputedStyle(node).getPropertyValue('--scene-pan')));

/** 여기부터 막대가 지난 진행도를 모은다. 돌려준 함수가 그것을 준다. */
async function passed(page: Page) {
	const seen = await line(page).evaluateHandle((node) => {
		const values = [Number(node.dataset.value)];
		new MutationObserver(() => values.push(Number(node.dataset.value))).observe(node, { attributeFilter: ['data-value'] });
		return values;
	});
	return () => seen.jsonValue();
}

test('재생하면 도착에서 마지막 멈춤 지점까지 이어서 보이고, 덱을 바꾸지 않은 채 거기서 멈춘다', async ({ page, controls }) => {
	await controls.open();
	const play = line(page).locator('[data-play]');
	await expect(play).toHaveAccessibleName('재생');
	const values = await passed(page);
	await play.click();
	await expect(play).toHaveAccessibleName('멈추기');
	await expect(playing(page)).toHaveCount(0, RUN);
	const seen = await values();
	// 멈춤 지점 사이를 실제로 지나고 되돌아가지 않는다
	for (const [low, high] of [[0, 0.2], [0.2, 0.4], [0.4, 0.6]]) expect(seen.some((at) => at > low && at < high), low + '–' + high).toBe(true);
	expect(seen).toEqual(seen.toSorted((a, b) => a - b));
	await expect(line(page)).toHaveAttribute('data-value', '0.6');
	await expect(stage(page).locator('.board-scene')).toHaveCSS('--scene-pan', '3');
	await expect(play).toHaveAccessibleName('재생');
	await controls.unchanged();
});

test('멈추면 보이던 자리에 서고 거기서 이어 가며, 재생하다 B를 누르면 그 자리에 멈춤 지점이 생긴다', async ({ page, controls }) => {
	// 첫 멈춤 지점까지 천천히 가야 느린 기계에서도 닿기 전에 B를 누른다
	await controls.open((deck) => { deck.segments[0].beats[0].dur = 6000; });
	await page.locator('[data-segment-id]').first().press('p');
	await expect.poll(() => value(page), RUN).toBeGreaterThan(0.2);
	await page.keyboard.press('p');
	await expect(playing(page)).toHaveCount(0);
	const rested = await value(page);
	expect(rested).toBeGreaterThanOrEqual(0.2);
	await expect.poll(() => pan(page)).toBeCloseTo(rested * 5, 3);

	const values = await passed(page);
	await page.getByRole('slider', { name: '진행도' }).press('Space');
	await expect.poll(() => value(page), RUN).toBeGreaterThan(Math.max(0.4, rested));
	expect(Math.min(...await values())).toBeGreaterThanOrEqual(rested - 0.001);
	// 무대를 누르면 요소를 고르지 않고 멈춘다
	await page.locator('[data-stop-playing]').click();
	await expect(playing(page)).toHaveCount(0);
	await expect(page.locator('[data-element-layer][data-picked]')).toHaveCount(0);

	// 멈춤 지점의 손잡이에서도 P가 재생하고 멈춘다
	const handle = line(page).locator('[data-beat="1"]');
	await handle.press('p');
	await expect(playing(page)).toHaveCount(1);
	await handle.press('p');
	await expect(playing(page)).toHaveCount(0);

	await page.locator('[data-stop="0"]').click();
	await button(page, '재생').click();
	await expect.poll(() => value(page), RUN).toBeGreaterThan(0.01);
	await page.keyboard.press('Escape');
	await expect(playing(page)).toHaveCount(0);
	await controls.unchanged();

	await button(page, '재생').click();
	await controls.save('setBeats', async () => {
		await page.keyboard.press('b');
		await expect(playing(page)).toHaveCount(0);
	}, async (_, deck) => {
		const points = deck.segments[0].beats.map(({ at }) => at);
		expect(points).toHaveLength(4);
		expect(points[0]).toBeGreaterThan(0);
		expect(points[0]).toBeLessThan(0.2);
	});
});

test('전환을 보고 있으면 들어오는 전환만 보이고, 움직일 것이 없는 첫 슬라이드는 까닭을 적는다', async ({ page, controls }) => {
	await controls.open((deck) => {
		deck.segments[0].beats = [];
		deck.segments[1].enter = { kind: 'crossfade', dur: 800 };
		deck.segments[1].beats = [];
	});
	const play = line(page).locator('[data-play]');
	await expect(play).toBeDisabled();
	await expect(play).toHaveAttribute('title', '첫 슬라이드에 멈춤 지점이 없어 재생할 움직임이 없습니다.');
	await page.locator('[data-segment-id]').first().press('p');
	await expect(page.getByText('첫 슬라이드에 멈춤 지점이 없어 재생할 움직임이 없습니다.')).toBeVisible();

	await select(page, 'local-rule');
	const look = line(page).locator('[data-look]');
	await look.click();
	await expect(look).toHaveAttribute('aria-pressed', 'true');
	const values = await passed(page);
	await play.click();
	await expect(playing(page)).toHaveCount(1);
	await expect(playing(page)).toHaveCount(0, RUN);
	expect((await values()).some((at) => at > 0.5 && at < 1)).toBe(true);
	await expect(line(page)).toHaveAttribute('data-value', '1');
	await expect(look).toHaveAttribute('aria-pressed', 'true');

	// 멈춤 지점이 없는 슬라이드는 앞 슬라이드에서 넘어와 도착에 선다
	await look.click();
	await expect(look).toHaveAttribute('aria-pressed', 'false');
	await play.click();
	await expect(playing(page)).toHaveCount(1);
	await expect(playing(page)).toHaveCount(0, RUN);
	await expect(line(page)).toHaveAttribute('data-value', '0');
	await expect(look).toHaveAttribute('aria-pressed', 'false');
	await controls.unchanged();
});

test('자유 배치에서도 재생하는 동안에는 상자를 고르지 않고, 무대의 지우기가 슬라이드에 닿지 않으며, 멈추면 다시 상자를 고친다', async ({ page, controls }) => {
	await controls.open((deck) => {
		const box = { kind: 'shape', x: 200, y: 200, width: 300, height: 200, rotation: 0, group: 0, appear: 0, shape: 'rect', fill: '--color-accent', stroke: '--color-accent' };
		const slide = { scene: 'free-layout', sceneVersion: 3, seed: 1, props: { boxes: [box, { ...box, x: 700, appear: 1 }] }, beats: [{ at: 1, dur: 4000 }] };
		deck.segments = [{ id: 'boxes', ...slide }, { id: 'after', ...slide }];
	});
	const cover = page.locator('[data-editor-stage] [data-slot="covered-frame-cover"]');
	const tools = page.locator('[data-slot="free-layout-tools"]');
	await cover.press('Space');
	await expect(tools).toHaveAttribute('data-picked', '0');
	await cover.press('p');
	await expect(playing(page)).toHaveCount(1);
	await expect(tools).not.toHaveAttribute('data-picked');
	for (const key of ['Delete', 'Backspace', 'ControlOrMeta+d']) await cover.press(key);
	await expect(page.locator('[data-segment-id]')).toHaveCount(2);
	await expect(playing(page)).toHaveCount(1);
	await cover.press('Space');
	await expect(playing(page)).toHaveCount(0);
	await expect(tools).not.toHaveAttribute('data-picked');
	await controls.unchanged();

	await page.locator('[data-stop="0"]').first().click();
	await cover.press('Space');
	await expect(tools).toHaveAttribute('data-picked', '0');
	await controls.save('setProps', () => cover.press('ArrowRight'), async (_, deck) => {
		expect(deck.segments.map(({ id }) => id)).toEqual(['boxes', 'after']);
		expect(deck.segments[0].props.boxes).toMatchObject([{ x: 201, y: 200 }, { x: 700 }]);
	});
});

test('자동 넘김이 있는 마지막 지점에서도 남은 범위를 끝까지 재생하고 현재 슬라이드에 머문다', async ({ page, controls }) => {
	await controls.open((deck) => {
		deck.segments[0].beats = [{ at: 0.303, dur: 500, ease: 'ease', auto: 20 }, { at: 0.441, dur: 400, ease: 'linear', auto: 20 }];
	});
	const axis = line(page).locator('[data-axis]');
	const curves = axis.locator('svg[data-ease]');
	await expect(curves).toHaveCount(3);
	await expect(curves.last()).toHaveAttribute('data-preview-end', 'true');
	await expect(curves.first()).toHaveAttribute('data-ease', 'ease');
	await expect(curves.nth(1)).toHaveAttribute('data-ease', 'linear');
	const widths = await axis.evaluate((node) => Array.from(node.querySelectorAll('svg'), (svg) => svg.getBoundingClientRect().width / node.getBoundingClientRect().width));
	expect(widths[0]).toBeCloseTo(0.505, 2);
	expect(widths[1]).toBeCloseTo(0.23, 2);
	expect(widths[2]).toBeCloseTo(0.265, 2);
	const margins = await axis.evaluate((node) => Array.from(node.querySelectorAll('svg'), (svg) => {
		const box = svg.getBoundingClientRect();
		const matrix = svg.getScreenCTM();
		if (!matrix) return 0;
		return Math.min(matrix.f - box.top, box.bottom - (matrix.f + matrix.d * 100));
	}));
	for (const margin of margins) expect(margin).toBeGreaterThan(1.5);
	// 이 슬라이드의 범위가 0–60%라서 44.1%는 막대의 73.5%다.
	await line(page).locator('[data-beat="2"]').click();
	await expect(line(page)).toHaveAttribute('data-value', '0.441');
	await expect(line(page).locator('[data-timing]')).toContainText('발표 시 다음 슬라이드');
	await expect(line(page).getByLabel('자동 넘김 대기 시간(초)')).toHaveValue('0.02');
	const values = await passed(page);
	await line(page).locator('[data-play]').click();
	await expect(playing(page)).toHaveCount(1);
	await expect(playing(page)).toHaveCount(0, RUN);
	const seen = await values();
	expect(Math.min(...seen)).toBeGreaterThanOrEqual(0.441);
	expect(seen.some((at) => at > 0.441 && at < 0.6)).toBe(true);
	await expect(page.locator('[data-segment-id="board-rules"]')).toHaveAttribute('aria-current', 'true');
	await expect(line(page)).toHaveAttribute('data-value', '0.6');
	await expect.poll(() => pan(page)).toBeCloseTo(3, 3);
	await expect(line(page).locator('[data-beat]')).toHaveCount(2);
	await controls.unchanged();
});

test('멈춤 지점을 다시 누르면 대화창 없이 시간 칸으로 이동한다', async ({ page, controls }) => {
	await controls.open();
	const handle = line(page).locator('[data-beat="2"]');
	const time = line(page).getByLabel('이동 시간(초)');
	await handle.click();
	await expect(handle).toHaveAttribute('aria-pressed', 'true');
	await expect(line(page).locator('[data-timing]')).toContainText('40%까지');
	await handle.click();
	await expect(time).toBeFocused();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await handle.press('Enter');
	await expect(time).toBeFocused();
	await controls.unchanged();
});

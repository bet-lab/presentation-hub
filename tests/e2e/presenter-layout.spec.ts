import { expect, test, type Locator, type Page } from '@playwright/test';

const token = '0123456789abcdef0123456789abcdef';

async function open(stage: Page, query = '') {
	await stage.goto(`/decks/pages/present#s=${token}&at=3`);
	const presenter = await stage.context().newPage();
	await presenter.setViewportSize({ width: 1440, height: 900 });
	await presenter.goto(`/decks/pages/presenter${query}#presenter&s=${token}`);
	await expect(presenter.locator('.ph-presenter-frame[data-state=shown]')).toHaveCount(2);
	return presenter;
}

async function box(locator: Locator) {
	const bounds = await locator.boundingBox();
	if (!bounds) throw new Error(`${locator.toString()}가 보이지 않는다`);
	return bounds;
}

test('배치를 고르던 중에도 클리커와 가리기, 전체 보기, 분할선의 번호 이동을 쓴다', async ({ page }) => {
	const presenter = await open(page);
	const select = presenter.getByRole('combobox', { name: '화면 배치' });
	const grip = presenter.getByRole('separator');
	for (const [key, at] of [['PageDown', 4], ['PageUp', 3], ['ArrowRight', 4], ['ArrowLeft', 3]] as const) {
		await select.press(key);
		await expect(page).toHaveURL(new RegExp(`&at=${at}$`));
		await page.evaluate(() => window.__deck.ready());
		await expect(select).not.toBeFocused();
		await expect(select).toHaveValue('cue');
	}
	const cover = presenter.locator('.ph-presenter-covered');
	await select.press('b');
	await expect(cover).toContainText('검게');
	await select.press('w');
	await expect(cover).toContainText('희게');
	await select.press('w');
	await expect(cover).toBeEmpty();
	await select.press('o');
	await expect(presenter.locator('.ph-overview')).toBeVisible();
	await presenter.keyboard.press('Escape');
	const start = await box(grip);
	await grip.press('ArrowLeft');
	await presenter.keyboard.press('2');
	await expect(presenter.locator('.ph-presenter-status')).toContainText('2번 슬라이드');
	await presenter.keyboard.press('Enter');
	await expect(page).toHaveURL(/&at=1$/);
	expect((await box(grip)).x).toBeCloseTo(start.x - 16, 0);
	await grip.press('Enter');
	expect((await box(grip)).x).toBeCloseTo(start.x, 0);
});

test('도구 단추는 같은 크기의 아이콘이고, 마우스를 올리거나 초점이 가면 이름과 키가 창 안에 뜬다', async ({ page }) => {
	const presenter = await open(page);
	/** 단추의 크기와 이름표의 글, 다 떴는지, 창 밖으로 나간 길이 */
	const read = (tool: Locator) => tool.evaluate((button) => {
		const rect = button.getBoundingClientRect();
		const tip = getComputedStyle(button, '::after');
		const edge = getComputedStyle(button);
		const width = parseFloat(tip.width);
		const shift = tip.translate === 'none' ? 0 : -width / 2;
		const left = rect.left + parseFloat(edge.borderLeftWidth) + parseFloat(tip.left) + shift;
		return { size: [rect.width, rect.height], tip: button.dataset.tip, shown: tip.content !== 'none' && tip.opacity === '1', over: Math.max(0, -left, left + width - innerWidth) };
	});
	for (const [width, height, size] of [[1440, 900, 38], [900, 700, 44], [320, 640, 0]] as const) {
		await presenter.setViewportSize({ width, height });
		await expect(presenter.locator('main[data-wide]')).toHaveCount(width === 1440 ? 1 : 0);
		const tools = presenter.locator('.ph-presenter-steps, .ph-mark-tools').getByRole('button');
		const names: (string | undefined)[] = [];
		for (const tool of await tools.all()) {
			await tool.hover();
			await expect.poll(async () => (await read(tool)).shown, { message: String(width) }).toBe(true);
			const { size: measured, tip, over } = await read(tool);
			// 가장 좁은 창에서는 한 줄을 나눠 쓰므로 폭이 줄에 맞춰 늘어난다
			if (size) expect(measured, `${width} ${tip}`).toEqual([size, size]);
			expect(over, `${width} ${tip}`).toBe(0);
			names.push(tip);
		}
		// 머리줄의 밝기 단추도 같은 줄에 있는 배치 고르기와 가운데가 맞는다
		const [light, layout] = await Promise.all(['.desk-pref', '.ph-presenter-layout-label'].map((one) => box(presenter.locator(one))));
		expect(light.y + light.height / 2, String(width)).toBeCloseTo(layout.y + layout.height / 2, 0);
		expect(names).toEqual(expect.arrayContaining(['전체 보기 (O)', '화면 가리기 (B)', '표시 (M)', '개인 메모 (R)', '표시 기록과 개인 메모']));
	}
	await presenter.setViewportSize({ width: 1440, height: 900 });
	await expect(presenter.locator('main[data-wide]')).toHaveCount(1);
	const next = presenter.getByRole('button', { name: '다음', exact: true });
	await next.focus();
	await presenter.keyboard.press('Shift+Tab');
	await presenter.keyboard.press('Tab');
	await expect(next).toBeFocused();
	await expect.poll(async () => (await read(next)).shown).toBe(true);
	// 이름표의 글이 화면 낭독기가 읽는 이름에 덧붙지 않는다
	await expect(presenter.getByRole('button', { name: '화면 가리기', exact: true })).toHaveAccessibleName('화면 가리기');
});

test('낮은 창에서도 분할선의 범위가 실제 높이와 맞고, 두 화면과 노트를 가리지 않고 움직인다', async ({ page }) => {
	const presenter = await open(page);
	const main = presenter.locator('.ph-presenter');
	const work = presenter.locator('.ph-presenter-work');
	const grip = presenter.getByRole('separator');
	const select = presenter.getByRole('combobox', { name: '화면 배치' });
	for (const height of [260, 440]) {
		await presenter.setViewportSize({ width: 480, height });
		await presenter.reload();
		await expect(presenter.locator('.ph-presenter-frame[data-state=shown]')).toHaveCount(2);
		expect(await main.evaluate((element) => element.scrollTop)).toBe(0);
		for (const layout of ['cue', 'pair', 'focus']) {
			await select.selectOption(layout);
			await expect(grip).toHaveAttribute('aria-orientation', 'horizontal');
			const min = Number(await grip.getAttribute('aria-valuemin'));
			const max = Number(await grip.getAttribute('aria-valuemax'));
			expect(min).toBeGreaterThanOrEqual(0);
			expect(max).toBeLessThanOrEqual(100);
			expect(min).toBeLessThan(max);
			for (const [key, value] of [['End', max], ['Home', min]] as const) {
				await grip.press(key);
				const region = await box(work);
				const bounds = await box(grip);
				const ratio = (bounds.y - region.y) / (region.height - bounds.height);
				await expect(grip).toHaveAttribute('aria-valuenow', String(value));
				await expect(grip).toHaveAttribute('aria-valuetext', `슬라이드 ${value}%`);
				expect(Math.abs(100 * ratio - value)).toBeLessThan(0.75);
				const notes = await box(presenter.locator('.ph-presenter-notes'));
				expect(notes.y).toBeGreaterThanOrEqual(bounds.y + bounds.height);
				expect(notes.y + notes.height).toBeLessThanOrEqual(region.y + region.height + 1);
				expect(notes.height).toBeGreaterThan(65);
				for (const frame of await presenter.locator('.ph-presenter-frame').all()) {
					const picture = await box(frame);
					expect(picture.height).toBeGreaterThan(20);
					expect(picture.y + picture.height <= bounds.y || picture.y >= notes.y + notes.height).toBeTruthy();
				}
			}
			await grip.press('ArrowDown');
			expect(Number(await grip.getAttribute('aria-valuenow'))).toBeGreaterThan(min);
			await grip.press('Home');
			await grip.evaluate((element) => element.scrollIntoView({ block: 'center' }));
			const from = await box(grip);
			const x = from.x + from.width / 2;
			const y = from.y + from.height / 2;
			await presenter.mouse.move(x, y);
			await presenter.mouse.down();
			await presenter.mouse.move(x, y + 24, { steps: 3 });
			await presenter.mouse.up();
			expect(Number(await grip.getAttribute('aria-valuenow'))).toBeGreaterThan(min);
		}
	}
	await presenter.setViewportSize({ width: 480, height: 260 });
	await main.evaluate((element) => { element.scrollTop = 0; });
	await presenter.keyboard.press('End');
	const last = presenter.locator('.ph-presenter-stop').last();
	await expect(last).toHaveAttribute('aria-current', 'step');
	const strip = await box(presenter.locator('.ph-presenter-strip'));
	const stop = await box(last);
	expect(stop.x + stop.width).toBeLessThanOrEqual(strip.x + strip.width + 1);
	expect(await main.evaluate((element) => element.scrollTop)).toBe(0);
});

test('현재 장면을 유지한 채 창의 폭을 바꿔도 자리 띠에 현재 번호가 보인다', async ({ page }) => {
	const presenter = await open(page);
	const main = presenter.locator('.ph-presenter');
	const strip = presenter.locator('.ph-presenter-strip');
	const last = presenter.locator('.ph-presenter-stop').last();
	const wide = { width: 1100, height: 760 };
	await presenter.setViewportSize(wide);
	const reel = presenter.locator('.desk-reel');
	await expect(reel).toBeVisible();
	await expect(strip).toBeHidden();
	await presenter.keyboard.press('End');
	await expect(last).toHaveAttribute('aria-current', 'step');
	const atEnd = new RegExp(`&at=${await last.getAttribute('data-at')}$`);
	for (const size of [wide, { width: 390, height: 844 }, wide, { width: 480, height: 440 }]) {
		await presenter.setViewportSize(size);
		await expect(size === wide ? reel : strip).toBeVisible();
		await expect.poll(async () => {
			const bounds = await box(size === wide ? reel : strip);
			const stop = await box(size === wide ? reel.locator('[aria-current="page"]') : last);
			return Math.max(bounds.x - stop.x, stop.x + stop.width - (bounds.x + bounds.width));
		}, `${size.width}×${size.height} 창에서 마지막 번호가 가려진 폭`).toBeLessThanOrEqual(1);
		await expect(last).toHaveAttribute('aria-current', 'step');
		expect(await main.evaluate((element) => element.scrollTop)).toBe(0);
		await expect(page).toHaveURL(atEnd);
	}
});

test('두 미리보기를 그대로 두고 배치와 비율을 고른다. 전체 보기를 닫거나 창을 다시 열어도 그대로다', async ({ page }) => {
	const presenter = await open(page);
	const select = presenter.getByRole('combobox', { name: '화면 배치' });
	const grip = presenter.getByRole('separator');
	const cue = presenter.locator('.ph-presenter-cue');
	await expect(cue).toHaveText('칸의 30%를 채워 시작한 판이다.');
	let loaded = 0;
	presenter.on('framenavigated', () => { loaded += 1; });
	const start = await box(grip);
	const x = start.x + start.width / 2;
	const y = start.y + start.height / 2;
	await presenter.mouse.move(x, y);
	await presenter.mouse.down();
	await presenter.mouse.move(x - 200, y, { steps: 3 });
	await presenter.mouse.up();
	expect((await box(grip)).x).toBeCloseTo(start.x - 200, 0);
	await grip.dblclick();
	expect((await box(grip)).x).toBeCloseTo(start.x, 0);
	await select.focus();
	await presenter.keyboard.press('ArrowDown');
	await expect(select).toHaveValue('pair');
	await presenter.keyboard.press('Enter');
	await expect(select).not.toBeFocused();
	await expect(cue).toBeHidden();
	await expect(grip).toHaveAttribute('aria-orientation', 'horizontal');
	const pair = await box(grip);
	await grip.press('ArrowUp');
	expect((await box(grip)).y).toBeCloseTo(pair.y - 16, 0);
	await grip.press('Enter');
	expect((await box(grip)).y).toBeCloseTo(pair.y, 0);
	await select.selectOption('focus');
	await expect(grip).toHaveAttribute('aria-orientation', 'vertical');
	const focus = await box(grip);
	await grip.press('ArrowLeft');
	await grip.press('Escape');
	await presenter.keyboard.press('o');
	await expect(grip).toBeHidden();
	await presenter.keyboard.press('Escape');
	expect((await box(grip)).x).toBeCloseTo(focus.x - 16, 0);
	expect(loaded).toBe(0);
	await expect(page).toHaveURL(/&at=3$/);
	await presenter.reload();
	await expect(select).toHaveValue('focus');
	expect((await box(grip)).x).toBeCloseTo(focus.x - 16, 0);
	await presenter.keyboard.press('End');
	await expect(presenter.locator('.ph-presenter-end')).toBeVisible();
	await expect(cue).toBeEmpty();
});

test('세 배치의 분할선을 양 끝으로 밀어도 16:10 화면과 노트가 서로 가리지 않는다', async ({ page, context }) => {
	// 발표자 문서에 실리는 캔버스만 바꿔 16:10 틀도 확인한다.
	await context.route('**/pages/presenter?layout=pair', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, body: (await response.text()).replace('"h":720', '"h":800') });
	});
	const presenter = await open(page, '?layout=pair');
	const select = presenter.getByRole('combobox', { name: '화면 배치' });
	const grip = presenter.getByRole('separator');
	await expect(select).toHaveValue('pair');
	for (const size of [{ width: 1100, height: 760 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
		await presenter.setViewportSize(size);
		for (const layout of ['cue', 'pair', 'focus']) {
			await select.selectOption(layout);
			for (const end of ['Home', 'End']) {
				await grip.press(end);
				const name = `${size.width} ${layout} ${end}`;
				const notes = await box(presenter.locator('.ph-presenter-notes'));
				expect(notes.height, name).toBeGreaterThan(95);
				expect(notes.width, name).toBeGreaterThan(255);
				for (const frame of await presenter.locator('.ph-presenter-frame').all()) {
					const { x, y, width, height } = await box(frame);
					expect(width / height, name).toBeCloseTo(1.6, 2);
					expect(x + width < notes.x || y + height < notes.y || y > notes.y + notes.height, name).toBeTruthy();
				}
			}
		}
	}
	await expect(page).toHaveURL(/&at=3$/);
});

test.describe('손가락으로 조절', () => {
	test.use({ hasTouch: true });
	test('휴대폰은 너비가 허락하면 번호 띠를 한 줄로 두고 낮은 가로 창에서는 조작 단추 옆에 둔다', async ({ page }) => {
		const presenter = await open(page);
		const nav = presenter.locator('.ph-presenter-nav');
		const strip = presenter.locator('.ph-presenter-strip');
		for (const [width, height] of [[320, 568], [360, 740], [390, 844], [480, 260], [544, 440], [545, 440], [1100, 760]]) {
			await presenter.setViewportSize({ width, height });
			await expect(presenter.locator('main[data-wide]')).toHaveCount(width === 1100 ? 1 : 0);
			const size = `${width}×${height}`;
			const bar = await box(nav);
			const tools = await box(presenter.locator('.ph-mark-tools'));
			expect(await nav.evaluate((el) => el.scrollWidth - el.clientWidth), size).toBe(0);
			if (width === 1100) {
				await expect(strip).toBeHidden();
				await expect(presenter.locator('.desk-reel')).toBeVisible();
				const buttons = presenter.locator('.desk-jump, .desk-transport button:visible, .ph-mark-tools button:visible');
				expect(await buttons.evaluateAll((all) => all.filter((button) => {
					const rect = button.getBoundingClientRect();
					return Math.min(rect.width, rect.height) < 44;
				}).map((button) => button.outerHTML)), size).toEqual([]);
				continue;
			}
			const numbers = await box(strip);
			if (width >= 360 && width <= 544) {
				expect(numbers.width, size).toBeCloseTo(bar.width, 1);
				expect(numbers.y, size).toBeGreaterThanOrEqual(tools.y + tools.height);
			} else {
				expect(numbers.x, size).toBeGreaterThanOrEqual(tools.x + tools.width);
				expect(numbers.width, size).toBeGreaterThanOrEqual(44);
			}
			const controls = nav.locator('.ph-presenter-step, .ph-mark-tools button, .ph-presenter-stop');
			expect(await controls.evaluateAll((all) => all.filter((button) => {
				const rect = button.getBoundingClientRect();
				return Math.min(rect.width, rect.height) < 44;
			}).map((button) => button.textContent)), size).toEqual([]);
		}
	});

	test('세로로 든 휴대폰에서 슬라이드 위로 끌면 노트가 길어진다', async ({ page, context }) => {
		const presenter = await open(page);
		await presenter.setViewportSize({ width: 390, height: 844 });
		const grip = presenter.getByRole('separator');
		await expect(grip).toHaveAttribute('aria-orientation', 'horizontal');
		const before = await box(grip);
		const touch = await context.newCDPSession(presenter);
		const x = Math.floor(before.x + before.width / 2);
		const y = Math.floor(before.y + before.height / 2);
		await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
		await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 130 }] });
		await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await expect.poll(async () => (await box(grip)).y).toBeCloseTo(before.y - 130, 0);
		await expect(page).toHaveURL(/&at=3$/);
	});
});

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
	const select = presenter.getByRole('combobox');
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

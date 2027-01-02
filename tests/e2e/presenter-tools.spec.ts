import { expect, test, type Page } from '@playwright/test';
import { bake } from '../helpers/baked-deck.ts';
import { tempDir } from '../helpers/build.ts';

async function openPresenter(stage: Page, url = '/decks/demo/present') {
	await stage.goto(url);
	await stage.evaluate(() => window.__deck.ready());
	const [view] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
	await view.setViewportSize({ width: 1440, height: 900 });
	await expect(view.locator('main')).toHaveAttribute('data-link', 'linked');
	return view;
}

const screenButton = (view: Page) => view.getByRole('button', { name: /^청중 화면 전체화면/ });
const full = (page: Page) => page.evaluate(() => document.fullscreenElement !== null);

async function checkScreen(stage: Page, view: Page) {
	const button = screenButton(view);
	await expect(button).toHaveAccessibleName('청중 화면 전체화면');
	await button.click();
	await expect.poll(() => full(stage)).toBe(true);
	await expect(button).toHaveAccessibleName('청중 화면 전체화면 끝내기');
	expect(await full(view)).toBe(false);
	await button.focus();
	await view.keyboard.press('Enter');
	await expect.poll(() => full(stage)).toBe(false);
	await expect(button).toHaveAccessibleName('청중 화면 전체화면');
	await expect(button).toBeFocused();
}

test('직접 연 발표자 창만 청중 화면의 전체화면을 제어하고 다시 연 창도 이어진다', async ({ page, context }) => {
	const view = await openPresenter(page);
	await checkScreen(page, view);
	await page.keyboard.press('f');
	await expect(screenButton(view)).toHaveAccessibleName('청중 화면 전체화면 끝내기');
	await page.evaluate(() => document.exitFullscreen());
	await expect(screenButton(view)).toHaveAccessibleName('청중 화면 전체화면');
	const copy = await context.newPage();
	await copy.goto(view.url());
	await expect(copy.locator('main')).toHaveAttribute('data-link', 'linked');
	await expect(screenButton(copy)).toBeHidden();
	await copy.close();
	await page.close();
	const [again] = await Promise.all([view.waitForEvent('popup'), view.getByRole('button', { name: '발표 화면 다시 열기' }).click()]);
	await checkScreen(again, view);
});

test('단축키 표를 열고도 장면을 넘기며, 키보드로 열었으면 닫을 때 초점이 돌아온다', async ({ page }) => {
	const view = await openPresenter(page);
	const help = view.getByRole('button', { name: '단축키', exact: true });
	await expect(help).toHaveAttribute('data-tip', '단축키 (?)');
	await help.click();
	const table = view.getByRole('table', { name: '발표 단축키' });
	await expect(table).toContainText('PageDown');
	await expect(table).toContainText('개인 메모');
	await view.keyboard.press('PageDown');
	await expect(page).toHaveURL(/&at=1$/);
	await view.keyboard.press('ArrowLeft');
	await expect(page).toHaveURL(/&at=0$/);
	await view.keyboard.press('Shift+ArrowDown');
	await view.keyboard.press('Escape');
	await expect(table).toBeHidden();
	// 마우스로 열었으면 단추에 초점을 남기지 않아 스페이스가 다음 장면으로 간다
	await view.keyboard.press('Space');
	await expect(page).toHaveURL(/&at=1$/);
	await expect(table).toBeHidden();
	await help.focus();
	await view.keyboard.press('Enter');
	await expect(table).toBeVisible();
	await view.mouse.click(4, 4);
	await expect(table).toBeHidden();
	await expect(help).toBeFocused();
});

test('로컬 HTML은 위임 단추 없이 발표 화면에서 전체화면을 켜고 끈다', async ({ page }) => {
	const work = await tempDir('ph-present-tools-');
	try {
		const view = await openPresenter(page, (await bake(work.dir, 'demo', 'inline')).url);
		await expect(screenButton(view)).toBeHidden();
		for (const win of [page, view]) {
			await expect(win.locator('.ph-laser')).toHaveAttribute('aria-label', '레이저 포인터');
			await expect(win.locator('.ph-laser')).toHaveAttribute('data-tip', '레이저 포인터 (L)');
		}
		await expect(view.getByRole('button', { name: '기록 0개' })).toHaveAttribute('data-tip', '표시 기록과 개인 메모');
		await view.getByRole('button', { name: '단축키', exact: true }).click();
		await expect(view.getByRole('table')).toContainText('F5');
		await page.bringToFront();
		for (const active of [true, false]) {
			await page.keyboard.press('f');
			await expect.poll(() => full(page)).toBe(active);
		}
	} finally {
		await work.cleanup();
	}
});

test('청중 화면에서 전체화면을 쓸 수 없으면 위임 단추가 없다', async ({ page }) => {
	await page.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
	const view = await openPresenter(page);
	await expect(screenButton(view)).toBeHidden();
});

test.describe('좁은 발표자 창', () => {
	test.use({ hasTouch: true, isMobile: true });
	test('직접 연 창의 도구가 겹치지 않고 44px 이상이다', async ({ page }) => {
		const view = await openPresenter(page);
		for (const width of [320, 360, 384, 390, 400, 480]) {
			await view.setViewportSize({ width, height: 844 });
			await expect(view.getByRole('button', { name: '단축키' })).toBeHidden();
			await expect(screenButton(view)).toBeVisible();
			const tools = view.locator('.ph-presenter-nav .ph-tool:visible');
			await expect(tools).toHaveCount(8);
			expect(await tools.evaluateAll((items) => {
				const boxes = items.map((item) => item.getBoundingClientRect());
				return boxes.every((a, i) => a.width >= 44 && a.height >= 44 && a.left >= 0 && a.right <= innerWidth &&
					boxes.slice(i + 1).every((b) => a.right <= b.left || a.bottom <= b.top));
			}), String(width)).toBe(true);
		}
	});

	test('자동 반복 단추 둘이 더해져도 도구가 겹치거나 잘리지 않는다', async ({ page }) => {
		const view = await openPresenter(page, '/decks/demo/present?loop=30');
		for (const [width, height] of [[320, 568], [355, 844], [360, 740], [390, 844], [430, 932], [480, 844], [503, 844], [504, 844], [560, 390], [667, 375], [768, 1024]]) {
			await view.setViewportSize({ width, height });
			const tools = view.locator('.ph-presenter-nav .ph-tool:visible');
			await expect(tools, String(width)).toHaveCount(width < 356 ? 9 : 10);
			expect(await tools.evaluateAll((items) => {
				const boxes = items.map((item) => item.getBoundingClientRect());
				return boxes.flatMap((a, i) => a.width >= 44 && a.height >= 44 && a.left >= 0 && a.right <= innerWidth &&
					boxes.slice(i + 1).every((b) => a.right <= b.left || a.bottom <= b.top) ? [] : [items[i].className + ' ' + a.left + '-' + a.right]);
			}), width + '×' + height).toEqual([]);
		}
	});
});

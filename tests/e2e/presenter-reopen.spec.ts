import { expect, test, type Page } from '@playwright/test';
import type { DeckWindow } from '../../src/slices/stage/index.ts';

// 발표 중에 청중 화면을 잃었을 때. 닫기 전에 브라우저가 한 번 묻고, 그래도 닫혔으면 열려 있던 발표자 보기가 그 자리와 시계를 이어 준다.

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

const TOKEN = '0123456789abcdef0123456789abcdef';
const WAIT = { timeout: 15_000 };

const seconds = async (presenter: Page): Promise<number> => {
	const [m = 0, s = 0] = (await presenter.locator('.ph-presenter-clock').innerText()).split(':').map(Number);
	return m * 60 + s;
};

/** 떠나려 할 때 문서가 막는지. Playwright 의 WebKit 은 빈 문서도 runBeforeUnload 로는 닫지 않을 때가 있어, 창이 닫히는지로 보지 않는다 */
const blocksLeaving = (page: Page): Promise<boolean> =>
	page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));

/** 자리 3 에서 발표를 시작해 발표자 보기를 열고 다음으로 한 번 넘긴다 */
async function presenting(page: Page): Promise<Page> {
	await page.goto(`/decks/demo/present#s=${TOKEN}&at=3`);
	await page.evaluate(() => window.__deck.ready());
	const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await presenter.setViewportSize({ width: 1440, height: 900 });
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText('1', WAIT);
	await presenter.keyboard.press('PageDown');
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText('2', WAIT);
	return presenter;
}

test('넘긴 뒤에 청중 화면을 닫으려 하면 브라우저가 묻고, 그 전에는 묻지 않는다', async ({ page, context }) => {
	const early = await context.newPage();
	await early.goto('/decks/demo/present');
	await early.evaluate(() => window.__deck.ready());
	expect(await blocksLeaving(early)).toBe(false);
	await early.close();

	await presenting(page);
	expect(await blocksLeaving(page)).toBe(true);
	// 브라우저는 그 화면을 한 번이라도 누른 문서에만 묻는다. 위의 P 가 그 누름이다
	const asked = page.waitForEvent('dialog');
	await page.close({ runBeforeUnload: true });
	const dialog = await asked;
	expect(dialog.type()).toBe('beforeunload');
	await dialog.dismiss();
	expect(page.isClosed()).toBe(false);
	await expect(page).toHaveURL(/&at=4$/);
});

test('닫힌 청중 화면을 발표자 보기의 단추로 다시 열면 자리와 지난 시간이 이어진다', async ({ page, context }) => {
	const presenter = await presenting(page);
	await expect.poll(() => seconds(presenter), WAIT).toBeGreaterThanOrEqual(2);
	await page.close();
	const again = presenter.getByRole('button', { name: '발표 화면 다시 열기' });
	await expect(again).toBeVisible(WAIT);
	const before = await seconds(presenter);
	const [stage] = await Promise.all([context.waitForEvent('page'), again.click()]);
	await stage.waitForFunction(() => window.__deck !== undefined);
	await stage.evaluate(() => window.__deck.ready());
	await expect(stage).toHaveURL(/#s=[0-9a-f]{32}&at=4$/);
	await expect(again).toBeHidden(WAIT);
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText('2');
	expect(await seconds(presenter)).toBeGreaterThanOrEqual(before);
	await presenter.keyboard.press('PageDown');
	await expect(stage).toHaveURL(/&at=5$/, WAIT);
});

test('전체 보기에서 청중 창을 잃으면 키보드로 다시 열고 살펴보던 칸에서 이어 간다', async ({ page, context }) => {
	const presenter = await presenting(page);
	await presenter.keyboard.press('o');
	await presenter.keyboard.press('ArrowRight');
	const tile = presenter.locator('.ph-overview-tile[data-at="5"]');
	await expect(tile).toBeFocused();
	await page.close();
	await expect(presenter.getByRole('status')).toHaveText('발표 화면이 닫혔거나 끊겼습니다', WAIT);
	const again = presenter.getByRole('button', { name: '발표 화면 다시 열기', exact: true });
	await expect(again).toHaveCount(1);
	await expect(again).toBeInViewport({ ratio: 1 });
	await expect(tile).toBeFocused();
	await presenter.keyboard.press('Shift+Tab');
	await expect(again).toBeFocused();
	const [stage] = await Promise.all([context.waitForEvent('page'), presenter.keyboard.press('Enter')]);
	await expect(stage).toHaveURL(/&at=4$/, WAIT);
	await expect(again).toHaveCount(0, WAIT);
	await expect(tile).toBeFocused();
	await presenter.keyboard.press('Enter');
	await expect(stage).toHaveURL(/&at=5$/, WAIT);
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText('3', WAIT);
	await stage.keyboard.press('ArrowLeft');
	await expect(stage).toHaveURL(/&at=4$/, WAIT);
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText('2', WAIT);
});

test('목록에서 같은 덱을 다시 열어도 열려 있던 발표자 보기가 이어진다', async ({ page, context }) => {
	const presenter = await presenting(page);
	await page.close();
	const stage = await context.newPage();
	await stage.goto('/decks/demo/present');
	await stage.evaluate(() => window.__deck.ready());
	await expect(presenter.locator('.ph-presenter')).toHaveAttribute('data-link', 'linked', { timeout: 20_000 });
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText('1');
	await presenter.keyboard.press('PageDown');
	await expect(stage).toHaveURL(/&at=1$/, WAIT);
	const token = /#s=([0-9a-f]{32})&/.exec(stage.url())?.[1];
	expect(token).not.toBe(TOKEN);
	await expect(presenter).toHaveURL(new RegExp(`#presenter&s=${token}$`));
});

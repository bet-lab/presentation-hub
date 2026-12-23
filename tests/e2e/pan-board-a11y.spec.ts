import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { stage } from '../helpers/editor-controls.ts';

/** 세 번째 칸이 활성일 때 다음 칸의 번호와 본문까지 실제로 보이는 문서 전체를 검사한다. */
async function checkBoard(page: Page, root: Locator) {
	await expect(root.locator('.step.current')).toHaveAttribute('data-progress-part', 'station-3');
	const next = root.locator('[data-progress-part="station-4"]');
	const number = next.getByText('04', { exact: true });
	const text = next.getByText('한 번의 계산을 수백 번 되풀이한다', { exact: true });
	for (const label of [number, text]) {
		await expect(label).toBeVisible();
		// 축소한 iframe의 교차 비율은 반올림된다. 플레이어 문서 안에서 네 변을 직접 잰다.
		expect(await label.evaluate((node) => {
			const box = node.getBoundingClientRect();
			return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
		})).toBe(true);
	}

	const result = await new AxeBuilder({ page }).analyze();
	const serious = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
	expect(serious.flatMap((v) => v.nodes.map((n) => [v.id, n.target, n.failureSummary]))).toEqual([]);
	await expect(next).toHaveCSS('opacity', '1');
	await expect(number).toHaveCSS('color', await text.evaluate((node) => getComputedStyle(node).color));
}

test('발표를 다음 멈춤점까지 재생해도 패닝 보드 옆 칸의 글자가 선명하다', async ({ page }) => {
	await page.goto('/decks/demo/present#s=0123456789abcdef0123456789abcdef&at=1');
	await page.evaluate(() => window.__deck.ready());
	await page.keyboard.press('ArrowRight');
	await page.evaluate(() => window.__deck.ready());
	await checkBoard(page, page.locator('.ph-stage:not([inert])'));
});

test('편집기에서 40% 멈춤점을 고르면 플레이어 안의 옆 칸도 대비를 충족한다', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/decks/demo/edit');
	await expect(stage(page).locator('.board-scene')).toBeVisible({ timeout: 30_000 });
	await page.locator('[data-beat][data-at="0.4"]').click();
	await checkBoard(page, stage(page));
});

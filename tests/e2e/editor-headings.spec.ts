import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { stage } from '../helpers/editor-controls.ts';

test('제목 장면 뒤에 오는 시간축은 멈춤점과 전환을 오갈 때 제목 단계를 건너뛰지 않는다', async ({ page }) => {
	await page.goto('/decks/demo/edit?segment=local-rule');
	await expect(stage(page).getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
	const timeline = page.getByRole('region', { name: '타임라인' });
	for (const name of ['멈춤 지점', '슬라이드 전환']) {
		if (name === '슬라이드 전환') await page.locator('[data-entry="local-rule"]').click();
		await expect(timeline.getByRole('heading', { name })).toBeVisible();
		// 이 검사는 플레이어 문서의 제목에서 허브의 다음 제목까지 함께 읽는다.
		const result = await new AxeBuilder({ page }).withRules(['heading-order']).analyze();
		expect.soft(result.violations, name).toEqual([]);
	}
});

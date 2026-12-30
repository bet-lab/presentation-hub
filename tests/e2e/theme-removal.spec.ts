import { expect } from '@playwright/test';
import { button, test } from '../helpers/library-e2e.ts';
import { NIGHT, openReview, PAPER, review, row, WAIT } from '../helpers/theme-e2e.ts';

test('고른 테마를 삭제하고 알림에서 되돌린다', async ({ library, page }) => {
	test.setTimeout(150_000);
	const hub = await library.start();
	const before = await library.repo.git('rev-parse', 'HEAD');
	await openReview(page, hub.url + '/themes?theme=' + PAPER);
	await button(page, '삭제').click({ timeout: 10_000 });
	await expect(row(page, PAPER)).toHaveCount(0, { timeout: WAIT });
	await button(page, '되돌리기').click();
	await expect(row(page, PAPER)).toBeVisible({ timeout: WAIT });
	expect(await library.repo.git('diff', before.trim(), 'HEAD')).toBe('');
});

test.describe('휴대폰의 테마 평가', () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

	test('요청과 쓰는 덱, 삭제가 고른 테마의 평가 안에 있고 손가락으로 누를 자리가 겹치지 않는다', async ({ library, page }) => {
		test.setTimeout(120_000);
		const hub = await library.start();
		await openReview(page, hub.url + '/themes?theme=' + PAPER);
		expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
		const remove = button(page, '삭제');
		await expect(remove).toBeEnabled({ timeout: WAIT });
		const form = review(page);
		const request = button(page, '이 테마 고쳐 줘');
		const usage = page.locator('[data-usage]');
		const [box, ask, used, hit, next] = await Promise.all(
			[form, request, usage, remove, row(page, NIGHT)].map((part) => part.boundingBox())
		);
		if (!box || !ask || !used || !hit || !next) throw new Error('평가와 다음 테마가 보여야 합니다.');
		expect.soft(hit.height).toBeGreaterThanOrEqual(44);
		expect.soft(hit.width).toBeGreaterThanOrEqual(44);
		expect(ask.y + ask.height).toBeLessThanOrEqual(hit.y);
		for (const rect of [ask, used, hit]) expect.soft(rect.y + rect.height).toBeLessThan(box.y + box.height);
		expect(box.y + box.height).toBeLessThan(next.y);
		await expect(usage.getByText('쓰는 덱', { exact: true })).toHaveCSS('font-weight', '600');
		await expect(usage).toHaveCSS('font-weight', '400');
		await button(form, '삭제').tap();
		await expect(row(page, PAPER)).toHaveCount(0, { timeout: WAIT });
		await button(page, '되돌리기').tap();
		await expect(row(page, PAPER)).toBeVisible({ timeout: WAIT });
	});
});

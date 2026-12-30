import { expect } from '@playwright/test';
import { button, test } from '../helpers/library-e2e.ts';
import { openReview, PAPER, row, WAIT } from '../helpers/theme-e2e.ts';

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

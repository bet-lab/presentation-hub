/** 참고를 이어서 보고 판정하는 동안 같은 단추를 같은 자리에서 누를 수 있어야 한다. */
import { expect, type Page } from '@playwright/test';
import { button, judgment, test } from '../helpers/library-e2e.ts';

/** 단추의 위쪽 좌표. */
const top = (page: Page, name: string) => button(page, name).evaluate((node) => Math.round(node.getBoundingClientRect().top));

test('항목을 넘기고 판정을 바꾸는 동안 「다음 항목」이 같은 자리에 있다', async ({ page, library }) => {
	const hub = await library.start();
	for (const [width, height] of [[1440, 1300], [1280, 720]]) {
		await page.setViewportSize({ width, height });
		await page.goto(hub.url + '/library');
		await page.locator('button[data-entry]').first().click();
		const next = button(page, '다음 항목');
		await expect(next).toBeEnabled();
		const seen = [await top(page, '다음 항목')];
		await button(judgment(page), '싫어요').click();
		seen.push(await top(page, '다음 항목'));
		while (await next.isEnabled()) {
			await next.click();
			seen.push(await top(page, '다음 항목'));
		}
		expect(seen.length).toBeGreaterThan(3);
		expect(seen, `${width}×${height}`).toEqual(seen.map(() => seen[0]));
		expect(seen[0]).toBeLessThan(height);
		await button(page, '닫기').click();
	}
});

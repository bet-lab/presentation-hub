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

test('모은 종류가 둘이면 1280px 창에서도 도구 줄이 한 줄이고, 「작은 타일」은 이름이 있는 아이콘 단추다', async ({ page }) => {
	await page.route('**/api/library', async (route) => {
		const response = await route.fetch();
		const list = await response.json();
		const items = list.items.filter(({ kind }: { kind: string }) => ['site', 'deck'].includes(kind));
		await route.fulfill({ response, json: { ...list, items, canvasVersions: {}, sets: [], statements: [], statementTags: [] } });
	});
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto('/library');
	const bar = page.locator('[data-slot="toolbar"]');
	await expect(bar.getByRole('group', { name: '종류' }).getByRole('button')).toHaveText(['전체', '사이트', '발표 자료']);
	expect(await bar.evaluate((node: HTMLElement) => node.offsetHeight)).toBe(40);
	const small = button(page, '작은 타일');
	await expect(small).toHaveAttribute('title', '작은 타일');
	expect(await small.evaluate((node: HTMLElement) => node.offsetWidth)).toBeLessThanOrEqual(32);
	const width = () => page.locator('button[data-entry]').first().evaluate((node) => node.clientWidth);
	const before = await width();
	await small.press('Enter');
	await expect(small).toHaveAttribute('aria-pressed', 'true');
	expect(await width()).toBeLessThan(before);
});

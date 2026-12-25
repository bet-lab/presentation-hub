import { expect, test, type Locator, type Page } from '@playwright/test';

// 여러 허브 화면이 함께 지키는 것. 공유 허브(예제 내용)를 읽기만 한다.

const SCREENS = ['/decks', '/scenes', '/library', '/assets', '/themes', '/requests'];

test('화면마다 1단계 제목은 머리줄의 하나뿐이다', async ({ page }) => {
	for (const path of SCREENS) {
		await page.goto(path);
		await expect(page.getByRole('status').first()).toBeAttached();
		await expect(page.getByRole('heading', { level: 1 }), path).toHaveCount(1);
	}
});

/** 창 안에서 요소가 선 자리(반올림한 px) */
async function place(target: Locator) {
	await expect(target).toBeVisible();
	const box = await target.boundingBox();
	if (!box) throw new Error('요소의 자리를 재지 못했습니다.');
	return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
}
const toolbar = (page: Page) => page.locator('[data-slot="toolbar"]');
/** 테두리를 가진 검색 칸 */
const field = (page: Page) => page.locator('[data-slot="input-group"]').filter({ has: page.getByRole('searchbox') });

test('메뉴를 옮겨도 도구 줄과 검색 칸이 같은 자리에 선다', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/decks');
	const line = await place(toolbar(page));
	const search = await place(field(page));
	expect(line).toMatchObject({ y: 40, height: 40 });
	for (const path of ['/library', '/assets', '/requests']) {
		await page.goto(path);
		expect(await place(toolbar(page)), path).toEqual(line);
		expect(await place(field(page)), path).toEqual(search);
	}
	await page.goto('/themes');
	expect(await place(toolbar(page))).toEqual(line);
	expect((await place(toolbar(page).locator('label').first())).x).toBe(search.x);
});

test('창이 좁아 도구 줄이 두 줄이 돼도 검색 칸의 자리가 같고 상태 글이 잘리지 않는다', async ({ page }) => {
	await page.setViewportSize({ width: 900, height: 900 });
	await page.goto('/decks');
	const search = await place(field(page));
	for (const path of ['/library', '/assets', '/requests']) {
		await page.goto(path);
		const now = await place(field(page));
		expect({ x: now.x, width: now.width }, path).toEqual({ x: search.x, width: search.width });
		expect(Math.abs(now.y - search.y), path).toBeLessThanOrEqual(1);
		if (path === '/library') continue;
		const status = toolbar(page).getByRole('status').filter({ hasText: '읽기 전용' });
		await expect(status).toBeVisible();
		expect(await status.evaluate((line) => line.scrollWidth - line.clientWidth), path).toBeLessThanOrEqual(0);
	}
});

test.describe('손가락 화면', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
	test('도구 줄의 조작부는 44px 이상이다', async ({ page }) => {
		for (const path of ['/decks', '/library', '/assets', '/themes', '/requests']) {
			await page.goto(path);
			await expect(toolbar(page)).toBeVisible();
			const low = await toolbar(page).locator('button, select, [data-slot="input-group"], a').evaluateAll((all) => all
				.filter((one) => one.getBoundingClientRect().height > 0 && one.getBoundingClientRect().height < 44)
				.map((one) => one.getAttribute('aria-label') ?? one.textContent.trim()));
			expect(low, path).toEqual([]);
		}
	});
});

for (const [path, api, name] of [
	['/library', '**/api/library', '작은 타일'], ['/assets', '**/api/library', '참고에서 뽑기'],
	['/themes', '**/api/themes', '격자'], ['/requests', '**/api/requests', '전체']
] as const) {
	test(`${path} 의 자료가 늦게 와도 도구 줄의 단추가 움직이지 않는다`, async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		let release = () => {};
		const held = new Promise<void>((resolve) => { release = resolve; });
		await page.route(api, async (route) => { await held; await route.continue(); });
		await page.goto(path);
		const target = toolbar(page).getByRole('button', { name, exact: true });
		const before = await place(target);
		const answered = page.waitForResponse((response) => new URL(response.url()).pathname === api.slice(2) && response.ok());
		release();
		await answered;
		await expect(toolbar(page).getByRole('combobox', { name: '테마 선택' }).or(page.locator('[data-entry], [data-asset], [data-request-count]')).first()).toBeEnabled();
		expect(await place(target)).toEqual(before);
	});
}

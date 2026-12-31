import { expect, test, type Locator, type Page } from '@playwright/test';
import { hydrated, hydratedNarrow } from '../helpers/hub-screen.ts';

// 여러 허브 화면이 함께 지키는 것. 공유 허브(예제 내용)를 읽기만 한다.

const SCREENS = ['/decks', '/slides', '/library', '/assets', '/themes', '/requests'];

test('화면마다 1단계 제목은 머리줄의 하나뿐이다', async ({ page }) => {
	for (const path of SCREENS) {
		await page.goto(path);
		await expect(page.getByRole('status').first()).toBeAttached();
		await expect(page.getByRole('heading', { level: 1 }), path).toHaveCount(1);
	}
});

test('첫 Tab 에 본문으로 건너뛰는 링크가 나오고, 누르면 다음 Tab 이 본문의 첫 조작부로 간다', async ({ page, browserName }) => {
	// Safari(WebKit)는 Tab 이 링크와 단추를 건너뛰지 않게 Option 을 함께 누른다
	const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
	await page.goto('/decks');
	await expect(page.getByTestId('deck-count')).toBeVisible();
	const skip = page.getByRole('link', { name: '본문으로 건너뛰기' });
	expect((await place(skip)).width).toBeLessThanOrEqual(1);
	await page.keyboard.press(tab);
	await expect(skip).toBeFocused();
	expect((await place(skip)).height).toBeGreaterThanOrEqual(28);
	await page.keyboard.press('Enter');
	await expect(page.locator('#content')).toBeFocused();
	await page.keyboard.press(tab);
	await expect(page.getByRole('searchbox', { name: '덱 검색' })).toBeFocused();
	await expect(page).toHaveURL(/\/decks$/);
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
	for (const path of ['/slides', '/library', '/assets', '/requests']) {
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
	for (const path of ['/slides', '/library', '/assets', '/requests']) {
		await page.goto(path);
		const now = await place(field(page));
		expect({ x: now.x, width: now.width }, path).toEqual({ x: search.x, width: search.width });
		expect(Math.abs(now.y - search.y), path).toBeLessThanOrEqual(1);
		if (path === '/slides' || path === '/library') continue;
		const status = toolbar(page).getByRole('status').filter({ hasText: '읽기 전용' });
		await expect(status).toBeVisible();
		expect(await status.evaluate((line) => line.scrollWidth - line.clientWidth), path).toBeLessThanOrEqual(0);
	}
});

test.describe('손가락 화면', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
	test('도구 줄의 조작부는 44px 이상이다', async ({ page }) => {
		for (const path of ['/decks', '/slides', '/library', '/assets', '/themes', '/requests']) {
			await page.goto(path);
			await expect(toolbar(page)).toBeVisible();
			const low = await toolbar(page).locator('button, select, [data-slot="input-group"], a').evaluateAll((all) => all
				.filter((one) => one.getBoundingClientRect().height > 0 && one.getBoundingClientRect().height < 44)
				.map((one) => one.getAttribute('aria-label') ?? one.textContent.trim()));
			expect(low, path).toEqual([]);
		}
	});

	test('상태 글은 조작부 옆에 자리가 모자라면 잘리지 않고 다음 줄로 내려간다', async ({ page }) => {
		for (const path of ['/assets', '/requests']) {
			await page.goto(path);
			const status = toolbar(page).getByRole('status').filter({ hasText: '읽기 전용' });
			await expect(status, path).toBeVisible();
			expect(await status.evaluate((line) => line.scrollWidth - line.clientWidth), path).toBeLessThanOrEqual(0);
		}
	});

	test('사이드바의 단추는 펼치나 접으나 44px 이상이고, 누를 자판이 없는 ⌘K 는 보이지 않는다', async ({ page }) => {
		// 허브 이름, 다섯 페이지, 찾기, 밝기, 허브 정보. 접으면 툴팁이 단추의 data-slot 을 바꾸므로 틀이 붙인 이름으로 찾는다
		const buttons = page.locator('[data-slot="sidebar"] [data-shell-item]');
		const large = () => buttons.evaluateAll((all) => all.filter((one) => {
			const { width, height } = one.getBoundingClientRect();
			return width >= 44 && height >= 44;
		}).length);
		const key = page.locator('[data-slot="sidebar"] [data-slot="kbd"]');

		await page.goto('/decks');
		await hydratedNarrow(page);
		await page.getByRole('button', { name: '사이드바 펴기' }).click();
		await expect(buttons).toHaveCount(9);
		await expect.poll(large).toBe(9);
		await expect(key).toBeHidden();

		// 펼쳐도 메뉴를 닫으면 본문에 폭을 전부 돌려준다. 큰 창에서는 다시 붙박이 메뉴를 쓴다.
		await page.setViewportSize({ width: 820, height: 1180 });
		await page.getByRole('dialog', { name: '사이드바' }).getByRole('link', { name: '덱', exact: true }).click();
		await page.getByRole('link', { name: '슬라이드 보기', exact: true }).click();
		await expect(page.getByRole('dialog', { name: '사이드바' })).toBeHidden();
		await expect(page).toHaveURL(/\/slides$/);
		await expect.poll(() => page.locator('main').evaluate((node) => node.clientWidth)).toBe(820);
		await page.setViewportSize({ width: 1024, height: 768 });
		await hydrated(page);
		expect(await large()).toBe(9);
		await expect(key).toBeHidden();
		// 단추가 커져도 머리의 아래 선은 머리줄의 아래 선과 이어진다
		const bottom = async (target: Locator) => { const box = await place(target); return box.y + box.height; };
		expect(await bottom(page.locator('[data-slot="sidebar-header"]'))).toBe(await bottom(page.locator('header').first()));
		await page.getByRole('button', { name: '사이드바 접기' }).click();
		await expect(page.locator('[data-slot="sidebar"]').first()).toHaveAttribute('data-state', 'collapsed');
		await expect.poll(large).toBe(9);
	});
});

for (const [path, api, name] of [
	['/library', '/api/library', '작은 타일'], ['/assets', '/api/library', '참고에서 가져오기'],
	['/themes', '/api/themes', '격자'], ['/requests', '/api/requests', /^전체/]
] as const) {
	test(`${path} 의 자료가 늦게 와도 도구 줄의 단추가 움직이지 않는다`, async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		let release = () => {};
		const held = new Promise<void>((resolve) => { release = resolve; });
		// 요청함의 개인화 쿼리와 무관하게 가로챈 경로의 응답을 기다린다.
		const matches = (url: URL) => url.pathname === api;
		await page.route(matches, async (route) => { await held; await route.continue(); });
		await page.goto(path);
		const target = toolbar(page).getByRole('button', { name, exact: true });
		const before = await place(target);
		const answered = page.waitForResponse((response) => matches(new URL(response.url())) && response.ok());
		release();
		await answered;
		await expect(toolbar(page).getByRole('combobox', { name: '테마 선택' }).or(page.locator('[data-entry], [data-asset], [data-request-count]')).first()).toBeEnabled();
		expect(await place(target)).toEqual(before);
	});
}

// 창을 여는 법과, 아래에 닫는 단추가 따로 있으면 그 이름
const DIALOGS: { name: string; open(page: Page): Promise<void>; footer?: string }[] = [
	{ name: '새 덱', open: async (page) => {
		await page.getByRole('button', { name: '새 덱', exact: true }).click();
		await page.getByRole('button', { name: '빈 덱 만들기' }).click();
		await expect(page.getByRole('dialog')).toHaveCount(1);
	}, footer: '취소' },
	{ name: '단축키', open: (page) => page.keyboard.press('?') },
	{ name: '새 실험', open: async (page) => {
		await page.getByTestId('workspace-menu').click();
		await page.getByRole('menuitem', { name: '새 실험' }).click();
	} },
	{ name: '동기화', open: (page) => page.getByRole('button', { name: /동기화 상태$/ }).click() }
];
for (const { name, open, footer } of DIALOGS) {
	test(`${name} 대화 상자의 제목 크기, 단추 높이와 닫는 단추는 다른 창과 같다`, async ({ page }) => {
		await page.route('**/api/hub/sync', (route) => route.fulfill({ json: {
			sync: { report: { state: 'synced', stage: 'done', problem: null, retry: 'none', experiment: null }, lastSyncedAt: '2026-12-21T18:39:00Z', running: false },
			writeBlocked: false, cleanup: null
		} }));
		if (name === '새 덱') {
			// 예제 허브는 권한과 별개로 라이브 쓰기도 막는다. 두 응답을 쓸 수 있는 상태로 맞춘다.
			await page.route('**/api/hub/write-review', (route) => route.fulfill({
				json: { state: 'clean', message: '', changes: [] }, headers: { etag: '"version:1"' }
			}));
		}
		await page.route('**/api/access', (route) => route.fulfill({ json: { writable: true, held: false } }));
		await page.goto('/decks');
		await expect(page.getByRole('button', { name: /동기화 상태$/ })).toBeVisible();
		await open(page);
		const dialog = page.getByRole('dialog');
		const title = dialog.locator('[data-slot="dialog-title"]');
		await expect(title).toHaveCSS('font-size', '14px');
		await expect(title).toHaveCSS('font-weight', '600');
		await expect(title.locator('*').or(title).last()).toHaveCSS('font-size', '14px');
		// 창을 넓히는 등장 움직임이 끝난 뒤 잰다
		await dialog.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
		const close = dialog.getByRole('button', { name: footer ?? '닫기', exact: true });
		await expect(close).toHaveCount(1);
		for (const button of await dialog.getByRole('button').all()) {
			expect(await button.evaluate((node: HTMLElement) => node.offsetHeight)).toBe(footer === undefined && await button.getAttribute('aria-label') === '닫기' ? 24 : 28);
		}
		await close.click();
		await expect(dialog).toHaveCount(0);
	});
}

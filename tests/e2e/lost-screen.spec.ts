// 없는 주소, 없는 덱, 없는 실험을 연 화면. 허브 틀 안에서 무엇이 없는지와 갈 곳을 보인다. 공유 서버의 예제 내용은 실험이 없는 폴더라 실험 이름은 모두 없는 것이다.
import { expect, test, type Page } from '@playwright/test';
import { axe, hydrated, hydratedNarrow } from '../helpers/hub-screen.ts';

const lost = (page: Page) => page.getByTestId('lost');
const sidebar = (page: Page) => page.locator('[data-slot="sidebar"]').first();

async function expectAccessible(page: Page) {
	const serious = (await axe(page)).filter(({ impact }) => impact === 'serious' || impact === 'critical');
	expect(serious.map((one) => [one.id, one.nodes.map((node) => node.target)])).toEqual([]);
}

test('없는 주소는 404 이고, 틀 안에서 그 주소와 덱 목록으로 가는 길을 보인다', async ({ page }) => {
	const response = await page.goto('/decks/demo?view=grid');
	expect(response?.status()).toBe(404);
	await hydrated(page);
	await expect(page).toHaveTitle('없는 화면 · 발표 허브');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('없는 화면');
	await expect(lost(page).getByRole('heading')).toHaveText('없는 주소입니다.');
	await expect(lost(page)).toContainText('/decks/demo');
	await expect(page.locator('[data-slot="sidebar"] [aria-current]')).toHaveCount(0);
	await expectAccessible(page);

	// 틀이 살아 있다. 찾기 창으로도 다른 화면에 간다
	await page.keyboard.press('Control+k');
	await expect(page.getByRole('dialog', { name: '명령 팔레트' })).toBeVisible();
	await page.keyboard.press('Escape');

	await page.evaluate(() => Reflect.set(window, '__sameDocument', true));
	await lost(page).getByRole('link', { name: '덱 목록' }).click();
	await expect(page).toHaveURL((url) => url.pathname === '/decks');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('덱');
	expect(await page.evaluate(() => Reflect.get(window, '__sameDocument'))).toBe(true);
});

test('휴대폰에서 없는 실험을 열면 그 이름을 적고, 버린 실험을 되살리는 창과 라이브로 가는 길을 준다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: 'dark' });
	try {
		const page = await context.newPage();
		for (const path of ['/w/spring-talk/decks', '/w/spring-talk']) {
			expect((await page.goto(path))?.status(), path).toBe(404);
			await expect(lost(page).getByRole('heading'), path).toHaveText('‘spring-talk’ 실험이 없습니다.');
		}
		await hydratedNarrow(page);
		await expectAccessible(page);
		expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

		await lost(page).getByRole('button', { name: '버린 실험 복원' }).tap();
		const dialog = page.getByRole('dialog', { name: '버린 실험 복원' });
		await expect(dialog).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).toHaveCount(0);
		const home = lost(page).getByRole('link', { name: '라이브의 덱 목록' });
		expect((await home.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		await home.tap();
		await expect(page).toHaveURL((url) => url.pathname === '/decks');

		// 실험의 이름이 될 수 없는 글은 주소에서 화면으로 옮기지 않는다
		await page.goto('/w/' + encodeURIComponent('여기로 오세요') + '/decks');
		await expect(lost(page).getByRole('heading')).toHaveText('그런 이름의 실험이 없습니다.');
		await expect(lost(page)).not.toContainText('여기로 오세요');
	} finally {
		await context.close();
	}
});

test('없는 덱의 편집 주소는 편집기와 실패 알림 대신 덱 목록으로 가는 길 하나를 보인다', async ({ page }) => {
	const reads: string[] = [];
	page.on('request', (request) => { if (request.url().includes('/api/decks/')) reads.push(request.url()); });
	await page.goto('/decks/gone-talk/edit');
	await hydrated(page);
	await expect(page).toHaveTitle('없는 화면 · 발표 허브');
	await expect(lost(page).getByRole('heading')).toHaveText('없는 덱입니다.');
	await expect(lost(page)).toContainText('삭제했거나 주소가 바뀐 덱일 수 있습니다.');
	// 편집기가 서지 않았으므로 편집 화면처럼 사이드바를 접지 않는다
	await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded');
	await expect(page.locator('[data-deck-editor]')).toHaveCount(0);
	await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
	await expect(page.getByRole('button', { name: /다시/ })).toHaveCount(0);
	expect(reads).toEqual([]);
	await expectAccessible(page);
	await lost(page).getByRole('link', { name: '덱 목록' }).click();
	await expect(page).toHaveURL((url) => url.pathname === '/decks');
});

test('없는 실험의 편집 주소도 편집기가 서지 않으므로 사이드바를 펼친 채 연다', async ({ page }) => {
	expect((await page.goto('/w/spring-talk/decks/demo/edit'))?.status()).toBe(404);
	await hydrated(page);
	await expect(lost(page).getByRole('heading')).toHaveText('‘spring-talk’ 실험이 없습니다.');
	await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded');
});

test('편집하는 동안 덱이 없어져도 열어 둔 편집기를 걷지 않는다', async ({ page }) => {
	const { promise: gone, resolve: remove } = Promise.withResolvers<void>();
	await page.route('**/events', async (route) => {
		await gone;
		await route.fulfill({
			contentType: 'text/event-stream',
			body: `retry: 60000\nevent: build\ndata: ${JSON.stringify({ ok: true, generation: 'ffffffffffffffff', themeErrors: [] })}\n\n`
		});
	});
	// 새 장면이 빌드되어 화면 자료를 다시 받을 때 그 덱이 없다고 답한다
	let told = 0;
	await page.route('**/decks/demo/edit/__data.json*', async (route) => {
		const response = await route.fetch();
		const lines = (await response.text()).split('\n');
		const answer: { nodes?: { data?: unknown[] }[] } = JSON.parse(lines[0] ?? '');
		for (const { data } of answer.nodes?.filter(Boolean) ?? []) {
			const [fields] = data ?? [];
			if (typeof fields !== 'object' || fields === null || !('missing' in fields) || typeof fields.missing !== 'number') continue;
			data?.splice(fields.missing, 1, true);
			told++;
		}
		await route.fulfill({ response, body: [JSON.stringify(answer), ...lines.slice(1)].join('\n') });
	});
	await page.goto('/decks/demo/edit');
	const editor = page.locator('[data-deck-editor="demo"]');
	await expect(editor).toBeVisible({ timeout: 45_000 });
	await editor.evaluate((element) => element.setAttribute('data-kept', ''));
	remove();
	// 둘째 답은 첫 답을 화면에 그린 뒤에 청한다
	await expect.poll(() => told).toBeGreaterThan(1);
	await expect(lost(page)).toHaveCount(0);
	await expect(editor).toHaveAttribute('data-kept', '');
	await expect(sidebar(page)).toHaveAttribute('data-state', 'collapsed');
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

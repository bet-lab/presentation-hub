import { expect, test, type Request } from '@playwright/test';

test('뿌리 주소는 덱 목록으로 보내고, 덱 목록은 200 으로 열리며 h1 이 덱 이다', async ({ page }) => {
	const response = await page.goto('/');
	expect(response?.status()).toBe(200);
	expect(new URL(page.url()).pathname).toBe('/decks');
	// 마지막 요청에서 거꾸로 거슬러 뿌리까지 간다. 한 번 보내 바로 /decks 에 닿는다
	const hops: string[] = [];
	for (let at: Request | null = response?.request() ?? null; at !== null; at = at.redirectedFrom()) hops.unshift(new URL(at.url()).pathname);
	expect(hops).toEqual(['/', '/decks']);
	await expect(page.locator('h1')).toHaveText('덱');
});

test('뿌리 주소의 첫 답은 307 이고 덱 목록을 가리킨다', async ({ request }) => {
	const response = await request.get('/', { maxRedirects: 0 });
	expect(response.status()).toBe(307);
	expect(response.headers()['location']).toBe('/decks');
});

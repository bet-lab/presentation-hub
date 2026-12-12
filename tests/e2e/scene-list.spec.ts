import { expect, test } from '@playwright/test';

// playwright.config.ts 의 서버는 기본 예제 내용(examples/content)을 가리킨다. 이 시험은 내용을 고치지 않는다.
// 목록은 장면 id 순이다.

test('/scenes/ 에 title 과 sample-card 가 보이고, 고르면 플레이어가 그 장면을 그린다', async ({ page }) => {
	const response = await page.goto('/scenes/');
	expect(response?.status()).toBe(200);
	const items = page.getByTestId('scene-item');
	await expect(items).toHaveText(['sample-card', 'title']);
	await expect(page.getByTestId('build-error')).toHaveCount(0);

	const player = page.frameLocator('[data-testid="scene-player"]');
	// 처음에는 첫 장면을 그린다
	await expect(player.locator('h2')).toHaveText('에너지와 공간');
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'sample-card');
	await expect(items.filter({ hasText: 'sample-card' })).toHaveAttribute('aria-pressed', 'true');

	// 1280×720 논리 캔버스가 iframe 의 폭에 맞춰 줄거나 늘어난다
	const frame = await page.getByTestId('scene-player').boundingBox();
	const card = await player.locator('article').boundingBox();
	expect(frame).not.toBeNull();
	expect(card).not.toBeNull();
	expect(Math.abs((card?.width ?? 0) - (frame?.width ?? 0))).toBeLessThan(2);
	expect(Math.abs((card?.height ?? 0) - ((frame?.width ?? 0) * 720) / 1280)).toBeLessThan(2);

	await items.filter({ hasText: 'title' }).click();
	await expect(player.locator('h1')).toHaveText('발표 허브');
	await expect(player.locator('h2')).toHaveCount(0);
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'title');
	await expect(items.filter({ hasText: 'title' })).toHaveAttribute('aria-pressed', 'true');
	await expect(items.filter({ hasText: 'sample-card' })).toHaveAttribute('aria-pressed', 'false');
});

test('플레이어 문서가 받는 응답에 Tailwind 변수(--tw-)가 없다', async ({ page }) => {
	const bodies: Promise<{ url: string; text: string }>[] = [];
	page.on('response', (response) => {
		if (new URL(response.url()).pathname.startsWith('/g/')) {
			bodies.push(response.text().then((text) => ({ url: response.url(), text })));
		}
	});
	await page.goto('/scenes/');
	const player = page.frameLocator('[data-testid="scene-player"]');
	await expect(player.locator('h2')).toHaveText('에너지와 공간');
	await page.getByTestId('scene-item').filter({ hasText: 'title' }).click();
	await expect(player.locator('h1')).toHaveText('발표 허브');

	const received = await Promise.all(bodies);
	const paths = received.map((r) => new URL(r.url).pathname);
	// 플레이어 문서, 그 스크립트, 두 장면의 청크와 스타일을 받았다
	expect(paths.some((p) => p.endsWith('/player.html'))).toBe(true);
	expect(paths.some((p) => /\/scenes\/title-[^/]+\.js$/.test(p))).toBe(true);
	expect(paths.some((p) => /\/scenes\/sample-card-[^/]+\.js$/.test(p))).toBe(true);
	expect(paths.some((p) => p.endsWith('.css'))).toBe(true);
	expect(received.filter((r) => r.text.includes('--tw-')).map((r) => r.url)).toEqual([]);
});

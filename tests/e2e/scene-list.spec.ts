import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Frame, type Page, type Request, type Route } from '@playwright/test';
import { HUB_SCENES } from '../helpers/build.ts';
import { unlessNavigating } from '../helpers/navigating.ts';
import { press } from '../helpers/pointer.ts';
import { test } from '../helpers/scene-screen.ts';
import { sceneSite, type SceneSite } from '../helpers/scene-site.ts';

// 장면끼리 견주는 화면은 실험에만 있다. 예제 내용의 실험(lab) 하나를 연 허브를 함께 쓰고, 그 허브를 쓰는 시험은 내용을 고치지 않는다.
// 장면을 고쳐 빌드를 일으키는 시험은 허브를 따로 띄운다.
// 목록은 장면 id 순이다.

// 목록의 첫 장면(허브의 big-number)과, 그 장면이 preview.json 으로 그리는 숫자
const FIRST = 'big-number';
const FIRST_VALUE = '256';
const examplePng = join(import.meta.dirname, 'present.spec.ts-snapshots', 'stop-1-chrome-linux.png');
/** 카드가 다 보인다. WebKit 은 묶음의 둥근 모서리로 자르는 자리를 px 에 맞추므로 다 보여도 1px 까지 모자라게 센다(카드 높이는 104px) */
const WHOLE_CARD = { ratio: 0.99 };

test('/w/lab/scenes/ 에 허브의 기본 장면과 sample-card 가 보이고, 고르면 플레이어가 그 장면을 그린다', async ({ page }) => {
	test.setTimeout(90_000);
	const response = await page.goto('/w/lab/scenes/');
	expect(response?.status()).toBe(200);
	const items = page.getByTestId('scene-item');
	await expect(items.locator('[data-scene-key]')).toHaveText([...HUB_SCENES, 'sample-card'].sort());
	await expect(page.getByTestId('build-error')).toHaveCount(0);
	await expect(items.locator('[data-picture="drawn"] img')).toHaveCount(HUB_SCENES.length + 1, { timeout: 45_000 });
	for (const item of await items.all()) {
		const id = await item.getAttribute('data-scene-id');
		const image = item.locator('img');
		expect(await image.evaluate((el: HTMLImageElement) => new URL(el.src).pathname)).toBe(`/w/lab/scenes/${id}/thumbnail`);
		await expect(image).toHaveAttribute('alt', '');
		await expect(image).toHaveAttribute('loading', 'eager');
	}
	await expect(page.locator('iframe')).toHaveCount(1);

	const player = page.frameLocator('[data-testid="scene-player"]');
	// 처음에는 첫 장면을 그린다
	await expect(player.locator('.value')).toHaveText(FIRST_VALUE);
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', FIRST);
	await expect(items.filter({ hasText: FIRST })).toHaveAttribute('aria-pressed', 'true');

	await items.filter({ hasText: 'sample-card' }).click();
	await expect(player.locator('h2')).toHaveText('에너지와 공간');
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'sample-card');
	await expect(items.filter({ hasText: 'sample-card' })).toHaveAttribute('aria-pressed', 'true');
	await expect(items.filter({ hasText: FIRST })).toHaveAttribute('aria-pressed', 'false');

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

for (const fail of [false, true]) {
	test(`첫 장면을 ${fail ? '올리지 못해도' : '올리면'} 무대의 첫 응답 뒤에 목록 그림을 청한다`, async ({ page }) => {
		// 테마와 글꼴까지 읽고도 장면 스타일을 기다리는 동안에는 목록 그림이 연결을 차지하지 않는다.
		const pending = Promise.withResolvers<Route>();
		await page.route('**/g/*/assets/big-number-*.css', (route) => pending.resolve(route));
		const pictures: string[] = [];
		page.on('request', (request) => {
			if (new URL(request.url()).pathname.endsWith('/thumbnail')) pictures.push(request.url());
		});
		await page.goto('/w/lab/scenes/');
		const route = await pending.promise;
		const items = page.getByTestId('scene-item');
		try {
			await expect(items.first()).toBeEnabled();
			expect(pictures).toEqual([]);
			expect(await items.locator('img').count()).toBe(0);
		} finally {
			if (fail) await route.abort();
			else await route.continue();
		}
		if (fail) await expect(page.getByTestId('scene-failure')).toContainText(FIRST);
		else await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', FIRST);
		await expect(items.locator('img')).toHaveCount(HUB_SCENES.length + 1);
	});
}

test('플레이어 문서를 받지 못해도 목록 그림은 15초 뒤에 청한다', async ({ page }) => {
	await page.clock.install();
	await page.route('**/g/*/player.html', (route) => route.abort());
	await page.goto('/w/lab/scenes/');
	const items = page.getByTestId('scene-item');
	await expect(items.first()).toBeEnabled();
	await page.clock.fastForward(6_000);
	await expect(items.locator('img')).toHaveCount(0);
	await page.clock.fastForward(9_000);
	await expect(items.locator('img')).toHaveCount(HUB_SCENES.length + 1);
	await expect(items.locator('img[src]').first()).toBeAttached();
});

test('목록 그림 두 개가 느려도 다른 장면을 올리고 실패한 그림의 자리를 다음 요청에 내준다', async ({ page }) => {
	const held: Route[] = [];
	let hold = true;
	await page.route('**/scenes/*/thumbnail*', (route) => {
		if (hold) held.push(route);
		else return route.continue();
	});
	await openScenes(page, '/w/lab/scenes', FIRST);
	const items = page.getByTestId('scene-item');
	try {
		await expect.poll(() => held.length).toBeGreaterThanOrEqual(2);
		// 기다리는 칸은 비어 보이지 않는다.
		await expect(items.locator('[data-picture="drawing"] svg').first()).toBeVisible();
		await expect(sceneItem(page, FIRST)).toHaveAccessibleDescription('미리보기를 준비하고 있습니다.');
		await sceneItem(page, 'chart').click();
		await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'chart');
		expect(held).toHaveLength(2);
		const first = held.shift();
		if (!first) throw new Error('먼저 도착한 그림 요청이 없다');
		// 누르고 있는 사이에 그 그림이 실패 표시로 바뀌어도 누른 장면을 고른다.
		const slow = sceneItem(page, new URL(first.request().url()).pathname.split('/')[4]);
		await expect(slow).toHaveAttribute('aria-pressed', 'false');
		await press(page, slow.locator('[data-picture]'));
		await first.abort();
		await expect(slow.locator('[data-picture="failed"]')).toBeVisible();
		await expect(items.locator('[data-picture="failed"]')).toHaveCount(1);
		await page.mouse.up();
		await expect(slow).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(() => held.length).toBe(2);
	} finally {
		hold = false;
		await Promise.all(held.map((route) => route.continue()));
	}
	await expect(items.locator('[data-picture="drawn"]')).toHaveCount(HUB_SCENES.length, { timeout: 45_000 });
});

test('화면 밖의 장면 그림은 목록을 스크롤해 보일 때 청한다', async ({ page }) => {
	await page.setViewportSize({ width: 850, height: 225 });
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await openScenes(page, '/w/lab/scenes', FIRST);
	const last = sceneItem(page, 'two-column');
	await expect(sceneItem(page, FIRST).locator('[data-picture="drawn"]')).toHaveCount(1);
	await expect(last).not.toBeInViewport();
	await expect(last.locator('img[src]')).toHaveCount(0);
	await last.scrollIntoViewIfNeeded();
	await expect(last.locator('[data-picture="drawn"] img')).toBeInViewport();
});

test('첫 그림에 주소를 붙이자마자 긴 목록 끝으로 이동해도 마지막 그림을 받는다', async ({ page }) => {
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await page.addInitScript(() => {
		// 브라우저가 첫 두 그림을 받기 전에 그 자리가 화면에서 멀어지도록 긴 목록의 간격을 만든다.
		const observer = new MutationObserver(() => {
			const list = document.querySelector('[data-testid="scene-list"] > ul');
			const last = list?.querySelector<HTMLElement>('li:last-child');
			if (!last || !list?.querySelector('img[src]')) return;
			observer.disconnect();
			last.style.marginTop = '6000px';
			list.scrollTop = list.scrollHeight;
		});
		observer.observe(document, { subtree: true, attributes: true, attributeFilter: ['src'] });
	});
	await openScenes(page, '/w/lab/scenes', FIRST);
	const last = sceneItem(page, 'two-column');
	await expect(last).toBeInViewport();
	await expect(sceneItem(page, FIRST)).not.toBeInViewport();
	await expect(last.locator('[data-picture="drawn"] img')).toBeInViewport();
});

test('장면 그림 하나가 실패해도 그 단추로 같은 무대에 장면을 올린다', async ({ page }) => {
	await page.route('**/scenes/*/thumbnail*', (route) =>
		new URL(route.request().url()).pathname === '/w/lab/scenes/chart/thumbnail'
			? route.fulfill({ status: 503, body: '' })
			: route.fulfill({ path: examplePng })
	);
	await openScenes(page, '/w/lab/scenes', FIRST);
	const items = page.getByTestId('scene-item');
	await expect(items.locator('[data-picture="drawn"]')).toHaveCount(HUB_SCENES.length);
	const chart = page.getByRole('button', { name: /차트.*chart/ });
	await expect(chart.locator('[data-picture="failed"] svg')).toBeVisible();
	await expect(chart).toHaveAccessibleDescription('미리보기를 만들지 못했습니다.');
	await expect(sceneItem(page, FIRST)).toHaveAccessibleDescription('');
	// 그림 오류가 나도 같은 줄의 다른 카드와 크기가 같고 그림 자리가 그대로다.
	const first = sceneItem(page, FIRST);
	const picture = await first.locator('img').boundingBox();
	expect(picture).not.toBeNull();
	// 소수점 픽셀의 행 시작 위치에 따라 레이아웃 반올림 단위(1/64px)만큼 달라질 수 있다.
	expect((await chart.boundingBox())?.height).toBeCloseTo((await first.boundingBox())?.height ?? 0, 1);
	expect((await chart.locator('[data-picture]').boundingBox())?.height).toBeCloseTo(picture?.height ?? 0, 1);
	expect(picture?.height).toBeCloseTo((picture?.width ?? 0) * 9 / 16, 1);
	const stage = await playerFrame(page);
	await chart.focus();
	await page.keyboard.press('Enter');
	await expect(chart).toBeFocused();
	await expect(chart).toHaveAttribute('aria-pressed', 'true');
	await expect(page).toHaveURL(/\?scene=chart$/);
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'chart');
	await expect(page.getByTestId('scene-failure')).toHaveCount(0);
	await expect(page.locator('iframe')).toHaveCount(1);
	expect(await playerFrame(page)).toBe(stage);
});

test('플레이어 문서가 받는 응답에 Tailwind 변수(--tw-)가 없다', async ({ page }) => {
	const bodies: Promise<{ url: string; text: string }>[] = [];
	page.on('response', (response) => {
		if (new URL(response.url()).pathname.startsWith('/g/')) {
			bodies.push(response.text().then((text) => ({ url: response.url(), text })));
		}
	});
	await page.goto('/w/lab/scenes/');
	const player = page.frameLocator('[data-testid="scene-player"]');
	await expect(player.locator('.value')).toHaveText(FIRST_VALUE);
	await page.getByTestId('scene-item').filter({ hasText: 'sample-card' }).click();
	await expect(player.locator('h2')).toHaveText('에너지와 공간');
	await page.getByTestId('scene-item').filter({ hasText: 'title' }).click();
	await expect(player.locator('h1')).toHaveText('발표 허브');

	const received = await Promise.all(bodies);
	const paths = received.map((r) => new URL(r.url).pathname);
	// 플레이어 문서, 그 스크립트, 세 장면의 청크와 스타일을 받았다
	expect(paths.some((p) => p.endsWith('/player.html'))).toBe(true);
	expect(paths.some((p) => /\/scenes\/big-number-[^/]+\.js$/.test(p))).toBe(true);
	expect(paths.some((p) => /\/scenes\/title-[^/]+\.js$/.test(p))).toBe(true);
	expect(paths.some((p) => /\/scenes\/sample-card-[^/]+\.js$/.test(p))).toBe(true);
	expect(paths.some((p) => p.endsWith('.css'))).toBe(true);
	expect(received.filter((r) => r.text.includes('--tw-')).map((r) => r.url)).toEqual([]);
});

/** 플레이어 문서의 테마 뿌리에 단 테마와, 그 문서에 건 기본 테마 스타일의 주소 */
async function themeOf(player: Frame): Promise<{ theme: string | null; styles: string[] }> {
	return player.evaluate(() => ({
		theme: document.querySelector('.ph-stage > .ph-theme')?.getAttribute('data-theme') ?? null,
		styles: [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][data-theme-style="default"]')].map(
			(link) => new URL(link.href).pathname
		)
	}));
}

/** pan-board 의 칸마다 계산된 왼쪽 자리(px) */
async function stationLefts(player: Frame): Promise<number[]> {
	return player.evaluate(() =>
		[...document.querySelectorAll('.ph-theme .station')].map((station) => Number.parseFloat(getComputedStyle(station).left))
	);
}

/** title 의 제목에 계산된 글자 크기와, 테마 뿌리에서 읽은 테마의 제목 크기 변수(--font-size-3xl)의 값(px) */
async function titleSizes(player: Frame): Promise<{ heading: number; theme: number }> {
	return player.evaluate(() => {
		const root = document.querySelector('.ph-stage > .ph-theme');
		const heading = root?.querySelector('h1');
		if (root === null || heading === null || heading === undefined) throw new Error('제목을 찾지 못했다');
		return {
			heading: Number.parseFloat(getComputedStyle(heading).fontSize),
			theme: Number.parseFloat(getComputedStyle(root).getPropertyValue('--font-size-3xl'))
		};
	});
}

test('/w/lab/scenes/ 는 장면을 그 세대의 기본 테마로 그리고, 새 세대가 와도 새 세대의 기본 테마로 다시 그린다', async ({ page }) => {
	// 모의 세대의 그림은 실제 장면 요청과 나누어 받는다.
	const pictures: string[] = [];
	await page.route('**/scenes/*/thumbnail*', (route) => {
		const url = new URL(route.request().url());
		if (url.pathname === '/w/lab/scenes/title/thumbnail') pictures.push(url.searchParams.get('generation') ?? '');
		return route.fulfill({ path: examplePng });
	});
	// /events 는 시험이 알릴 때까지 답을 미룬다. 알리면 build 알림 하나를 보내고 끝내며, EventSource 가 다시 붙는다
	let announce: (generation: string) => void = () => {};
	const announced = new Promise<string>((resolve) => {
		announce = resolve;
	});
	let served: string | null = null;
	await page.route('**/events', async (route: Route) => {
		const generation = await announced;
		served = generation;
		await route
			.fulfill({
				status: 200,
				headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
				body: `retry: 60000\nevent: build\ndata: ${JSON.stringify({ ok: true, generation, themeErrors: [] })}\n\n`
			})
			.catch(() => {});
	});

	await page.goto('/w/lab/scenes/');
	const items = page.getByTestId('scene-item');
	const shown = page.getByTestId('scene-player');
	await expect(shown).toHaveAttribute('data-mounted', FIRST);
	const first = await page.getByTestId('scene-list').getAttribute('data-generation');
	if (first === null || first === '') throw new Error('지금 세대를 읽지 못했다');
	const player = await playerFrame(page);
	await items.filter({ hasText: 'pan-board' }).click();
	await expect(shown).toHaveAttribute('data-mounted', 'pan-board');

	// pan-board: 테마 뿌리에 기본 테마가 달리고, 칸마다 테마의 배치 값으로 왼쪽 자리가 서로 다르다
	expect(await themeOf(player)).toEqual({ theme: 'default', styles: [expect.stringMatching(new RegExp(`^/g/${first}/themes/default/`))] });
	const lefts = await stationLefts(player);
	expect(lefts).toHaveLength(6);
	expect(new Set(lefts).size).toBe(lefts.length);
	expect(lefts.every((left) => left === 0)).toBe(false);

	// title: 제목의 글자 크기가 테마가 정한 제목 크기다
	await items.filter({ hasText: 'title' }).click();
	await expect(shown).toHaveAttribute('data-mounted', 'title');
	expect((await themeOf(player)).theme).toBe('default');
	const sizes = await titleSizes(player);
	expect(sizes.theme).toBeGreaterThan(0);
	expect(sizes.heading).toBe(sizes.theme);

	// 새 세대: 페이지 데이터의 세대 id 를 바꾸고(플레이어 파일은 같아 문서는 그대로다), 그 세대의 파일은 처음 세대의 것을 내준다
	const next = '0000000000000004';
	await page.route('**/__data.json*', async (route) => {
		const response = await route.fetch();
		if (served === null) return route.fulfill({ response });
		return route.fulfill({ response, body: (await response.text()).replaceAll(first, served) });
	});
	await page.route('**/g/**', async (route) => {
		const url = new URL(route.request().url());
		const path = url.pathname.replace(/^\/g\/[0-9a-f]{16}\//, `/g/${first}/`);
		if (path === url.pathname) return route.fallback();
		return route.fulfill({ response: await route.fetch({ url: `${url.origin}${path}` }) });
	});
	await expect(sceneItem(page, 'title').locator('[data-picture="drawn"] img')).toBeVisible();
	expect(pictures).toEqual([first]);
	// 앞 세대가 올린 제목. 새 세대의 load 가 장면을 다시 올리면 이 노드는 문서에서 사라진다
	const shownTitle = await player.evaluateHandle(() => document.querySelector('.ph-stage > .ph-theme h1'));
	announce(next);
	await expect(page.getByTestId('scene-list')).toHaveAttribute('data-generation', next);
	await player.evaluate(
		(node) =>
			new Promise<void>((resolve) => {
				if (node === null || !node.isConnected) return resolve();
				const observer = new MutationObserver(() => {
					if (node.isConnected) return;
					observer.disconnect();
					resolve();
				});
				observer.observe(document, { childList: true, subtree: true });
			}),
		shownTitle
	);
	await expect.poll(() => pictures).toEqual([first, next]);
	await expect(sceneItem(page, 'title').locator('[data-picture="drawn"] img')).toBeVisible();
	// 새 세대의 load 가 다시 올린 제목: 새 세대 주소의 테마 스타일 하나만 남고, 제목 크기는 테마가 정한 크기다
	await expect(page.frameLocator('[data-testid="scene-player"]').locator('h1')).toHaveText('발표 허브');
	await expect(shown).toHaveAttribute('data-mounted', 'title');
	expect(await themeOf(player)).toEqual({ theme: 'default', styles: [expect.stringMatching(new RegExp(`^/g/${next}/themes/default/`))] });
	const after = await titleSizes(player);
	expect(after.heading).toBe(after.theme);
	expect(after.theme).toBe(sizes.theme);

	// 새 세대에서 pan-board 를 다시 고르면 그 세대의 기본 테마로 그린다
	await items.filter({ hasText: 'pan-board' }).click();
	await expect(shown).toHaveAttribute('data-mounted', 'pan-board');
	expect(await themeOf(player)).toEqual({ theme: 'default', styles: [expect.stringMatching(new RegExp(`^/g/${next}/themes/default/`))] });
	expect(await stationLefts(player)).toEqual(lefts);
});

test('새 세대의 기본 테마 CSS 는 한 번만 청하고, 읽어 둔 그 스타일로 장면을 올린다. 같은 주소를 다시 청하면 실패해도 새 테마로 그린다', async ({
	page
}) => {
	// /events 는 시험이 알릴 때까지 답을 미룬다. 알리면 build 알림 하나를 보내고 끝내며, EventSource 가 다시 붙는다
	let announce: (generation: string) => void = () => {};
	const announced = new Promise<string>((resolve) => {
		announce = resolve;
	});
	let served: string | null = null;
	await page.route('**/events', async (route: Route) => {
		const generation = await announced;
		served = generation;
		await route
			.fulfill({
				status: 200,
				headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
				body: `retry: 60000\nevent: build\ndata: ${JSON.stringify({ ok: true, generation, themeErrors: [] })}\n\n`
			})
			.catch(() => {});
	});

	await page.goto('/w/lab/scenes/');
	const shown = page.getByTestId('scene-player');
	await expect(shown).toHaveAttribute('data-mounted', FIRST);
	const first = await page.getByTestId('scene-list').getAttribute('data-generation');
	if (first === null || first === '') throw new Error('지금 세대를 읽지 못했다');
	const player = await playerFrame(page);
	await page.getByTestId('scene-item').filter({ hasText: 'title' }).click();
	await expect(shown).toHaveAttribute('data-mounted', 'title');
	const sizes = await titleSizes(player);
	expect(sizes.heading).toBe(sizes.theme);

	// 새 세대: 그 세대의 파일은 처음 세대의 것을 내준다. 기본 테마 CSS 만은 제목 크기를 바꿔 내주고, 두 번째 요청부터는 실패시킨다
	const next = '0000000000000005';
	const bigger = sizes.theme + 11;
	await page.route('**/__data.json*', async (route) => {
		const response = await route.fetch();
		if (served === null) return route.fulfill({ response });
		return route.fulfill({ response, body: (await response.text()).replaceAll(first, served) });
	});
	const themeCss: string[] = [];
	await page.route('**/g/**', async (route) => {
		const url = new URL(route.request().url());
		const path = url.pathname.replace(/^\/g\/[0-9a-f]{16}\//, `/g/${first}/`);
		if (path === url.pathname) return route.fallback();
		const response = await route.fetch({ url: `${url.origin}${path}` });
		if (!/^\/g\/[0-9a-f]{16}\/themes\/default\/[^/]+\.css$/.test(url.pathname)) return route.fulfill({ response });
		themeCss.push(url.pathname);
		if (themeCss.length > 1) return route.abort();
		const css = await response.text();
		const changed = css.replace(/--font-size-3xl:\s*[\d.]+px/, `--font-size-3xl: ${bigger}px`);
		if (changed === css) throw new Error('기본 테마 CSS 에서 제목 크기 변수를 찾지 못했다');
		return route.fulfill({ response, body: changed });
	});
	// 앞 세대가 올린 제목. 새 세대의 load 가 장면을 다시 올리면 이 노드는 문서에서 사라진다
	const shownTitle = await player.evaluateHandle(() => document.querySelector('.ph-stage > .ph-theme h1'));
	announce(next);
	await expect(page.getByTestId('scene-list')).toHaveAttribute('data-generation', next);
	await player.evaluate(
		(node) =>
			new Promise<void>((resolve) => {
				if (node === null || !node.isConnected) return resolve();
				const observer = new MutationObserver(() => {
					if (node.isConnected) return;
					observer.disconnect();
					resolve();
				});
				observer.observe(document, { childList: true, subtree: true });
			}),
		shownTitle
	);
	await expect(shown).toHaveAttribute('data-mounted', 'title');
	expect(await themeOf(player)).toEqual({ theme: 'default', styles: [expect.stringMatching(new RegExp(`^/g/${next}/themes/default/`))] });
	expect(await titleSizes(player)).toEqual({ heading: bigger, theme: bigger });
	expect(themeCss).toEqual([expect.stringMatching(new RegExp(`^/g/${next}/themes/default/`))]);
});

/** 장면 화면의 플레이어 문서의 Frame */
async function playerFrame(page: Page): Promise<Frame> {
	const frame = await (await page.getByTestId('scene-player').elementHandle())?.contentFrame();
	if (frame === null || frame === undefined) throw new Error('플레이어 iframe 의 문서를 찾지 못했다');
	return frame;
}

/**
 * 플레이어 문서가 지금까지 받은 load 의 수. 허브 문서가 그 문서에 probe 를 보내고 그것이 닿을 때까지 기다린 뒤 읽는다.
 * 같은 창이 보낸 메시지는 보낸 차례로 닿으므로, 그 앞에 허브가 보낸 load 는 모두 닿았다
 */
async function loadsAfterProbe(page: Page, player: Frame): Promise<number> {
	const probe = `probe-${Math.random()}`;
	const arrived = player.evaluate(
		(id) =>
			new Promise<void>((resolve) => {
				const seen = (): boolean => Reflect.get(window, '__probe') === id;
				if (seen()) return resolve();
				addEventListener('message', () => {
					if (seen()) resolve();
				});
			}),
		probe
	);
	await page.evaluate((id) => {
		const frame = document.querySelector<HTMLIFrameElement>('[data-testid="scene-player"]');
		frame?.contentWindow?.postMessage({ type: 'probe', id }, location.origin);
	}, probe);
	await arrived;
	return loadsReceived(player);
}

/** 플레이어 문서가 지금까지 받은 load 의 수. 아직 세지 않은 문서면 NaN 이다 */
function loadsReceived(player: Frame): Promise<number> {
	return player.evaluate(() => {
		const value: unknown = Reflect.get(window, '__received');
		return typeof value === 'object' && value !== null ? Number(Reflect.get(value, 'loads')) : Number.NaN;
	});
}

test('플레이어 파일이 바뀐 세대가 오면 새 문서가 다 읽힐 때까지 load 를 보내지 않고, 새 문서에 한 번 보낸다', async ({ page }) => {
	// 플레이어 문서마다 받은 load 의 수와 마지막 probe 를 적는다. WebKit 은 iframe 의 빈 첫 문서가 쓰던 window 를 플레이어 문서가 이어 쓰므로,
	// 하이드레이션이 플레이어 문서보다 이르면 한 window 에 이 스크립트가 두 번 돈다. 돈 차례마다 따로 세고 마지막 차례의 수를 읽는다
	await page.addInitScript(() => {
		if (window === window.top) return;
		const received = { loads: 0 };
		Object.assign(window, { __received: received, __probe: null });
		addEventListener('message', (event) => {
			const data: unknown = event.data;
			if (typeof data !== 'object' || data === null) return;
			if (Reflect.get(data, 'type') === 'load') received.loads += 1;
			if (Reflect.get(data, 'type') === 'probe') Object.assign(window, { __probe: Reflect.get(data, 'id') });
		});
	});

	// /events 는 시험이 알릴 때까지 답을 미룬다. 알리면 build 알림 하나를 보내고 끝내며, EventSource 가 다시 붙는다
	let announce: (generation: string) => void = () => {};
	const announced = new Promise<string>((resolve) => {
		announce = resolve;
	});
	let served: string | null = null;
	await page.route('**/events', async (route: Route) => {
		const generation = await announced;
		served = generation;
		await route
			.fulfill({
				status: 200,
				headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
				body: `retry: 60000\nevent: build\ndata: ${JSON.stringify({ ok: true, generation, themeErrors: [] })}\n\n`
			})
			.catch(() => {});
	});

	await page.goto('/w/lab/scenes/');
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', FIRST);
	const first = await page.getByTestId('scene-list').getAttribute('data-generation');
	if (first === null || first === '') throw new Error('지금 세대를 읽지 못했다');
	const player = await playerFrame(page);
	await player.evaluate(() => Object.assign(window, { __mark: 'first-document' }));
	expect(await loadsAfterProbe(page, player)).toBe(1);

	// 알린 세대의 페이지 데이터는 세대 id 를 바꾸고 플레이어 js 의 이름도 바꾼다. 그 세대의 파일은 처음 세대의 것을 내주되,
	// 새 플레이어 문서의 응답은 시험이 풀 때까지 붙잡아 둔다
	const renamed = '0000000000000003';
	const playerJs = /assets\/_player-[^"\\]+\.js/;
	await page.route('**/__data.json*', async (route) => {
		const response = await route.fetch();
		if (served === null) return route.fulfill({ response });
		const text = (await response.text()).replaceAll(first, served).replace(playerJs, (name) => name.replace('_player-', '_player-renamed-'));
		return route.fulfill({ response, body: text });
	});
	let release: () => void = () => {};
	const released = new Promise<void>((resolve) => {
		release = resolve;
	});
	let held: () => void = () => {};
	const holding = new Promise<void>((resolve) => {
		held = resolve;
	});
	await page.route('**/g/**', async (route) => {
		const url = new URL(route.request().url());
		const path = url.pathname.replace(/^\/g\/[0-9a-f]{16}\//, `/g/${first}/`).replace('_player-renamed-', '_player-');
		if (path === url.pathname) return route.fallback();
		if (url.pathname === `/g/${renamed}/player.html`) {
			held();
			await released;
		}
		return route.fulfill({ response: await route.fetch({ url: `${url.origin}${path}` }) });
	});

	announce(renamed);
	await expect(page.getByTestId('scene-list')).toHaveAttribute('data-generation', renamed);
	await expect(page.getByTestId('scene-player')).toHaveAttribute('src', `/g/${renamed}/player.html`);
	await holding;
	// 새 문서의 응답을 붙잡아 둔 동안: 앞 문서가 그대로이고, 새 세대의 load 를 받지 않았다
	expect(await player.evaluate(() => Reflect.get(window, '__mark'))).toBe('first-document');
	expect(await loadsAfterProbe(page, player)).toBe(1);

	// 풀면 새 문서가 load 를 한 번 받고 그 장면을 그린다. 문서가 넘어가는 순간에 읽으면 던지므로, 그때는 「아직」으로 보고 다시 묻는다
	release();
	await expect.poll(() => unlessNavigating(() => player.evaluate(() => Reflect.get(window, '__mark') ?? null))).toBeNull();
	await expect.poll(() => unlessNavigating(() => loadsReceived(player))).toBe(1);
	await expect(page.frameLocator('[data-testid="scene-player"]').locator('.value')).toHaveText(FIRST_VALUE);
	expect(await loadsAfterProbe(page, player)).toBe(1);
});

// ---------- 고른 장면과 주소 ----------

/** 장면 화면을 열고, 첫 load 의 답을 받을 때까지 기다린다(하이드레이션이 끝나 고르기를 듣는다) */
async function openScenes(page: Page, path: string, mounted: string): Promise<void> {
	await page.goto(path);
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', mounted);
}

const sceneItem = (page: Page, id: string) => page.locator(`[data-testid="scene-item"][data-scene-id="${id}"]`);

test('큰 썸네일로 바꿔도 선택을 지키고 재생 가능한 컴포넌트만 보는 설정은 새로 고쳐도 남는다', async ({ page }) => {
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await page.setViewportSize({ width: 1440, height: 900 });
	await openScenes(page, '/w/lab/scenes?scene=timeline', 'timeline');
	const card = sceneItem(page, 'timeline');
	const width = await card.evaluate((el) => el.clientWidth);
	const large = page.getByRole('button', { name: '큰 썸네일' });
	await large.click();
	await expect(large).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(() => card.evaluate((el) => el.clientWidth)).toBeGreaterThan(width);
	await expect(card).toBeInViewport(WHOLE_CARD);
	await expect(card).toHaveAttribute('aria-pressed', 'true');
	const scope = page.getByRole('combobox', { name: '볼 범위' });
	await scope.selectOption({ label: '재생 가능한 컴포넌트' });
	await expect(page).toHaveURL((url) => url.searchParams.get('from') === 'playable');
	await expect(sceneItem(page, 'title')).toBeHidden();
	await expect(card).toBeVisible();
	await page.reload();
	await expect(scope).toHaveValue('playable');
	await expect(page.getByRole('button', { name: '재생', exact: true })).toBeVisible();
	await expect(sceneItem(page, 'title')).toBeHidden();
});

test('고른 장면이 주소의 scene 에 남고 다시 읽어도 같다', async ({ page }) => {
	await openScenes(page, '/w/lab/scenes', FIRST);
	await sceneItem(page, 'sample-card').click();
	await expect(page).toHaveURL(/\/scenes\?scene=sample-card$/);
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'sample-card');

	await page.reload();
	await expect(page).toHaveURL(/\/scenes\?scene=sample-card$/);
	// 서버가 그린 첫 그림부터 그 장면이 골라져 있다
	await expect(sceneItem(page, 'sample-card')).toHaveAttribute('aria-pressed', 'true');
	await expect(sceneItem(page, FIRST)).toHaveAttribute('aria-pressed', 'false');
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'sample-card');
	await expect(page.frameLocator('[data-testid="scene-player"]').locator('h2')).toHaveText('에너지와 공간');
});

test('장면을 바꿔 골라도 기록이 쌓이지 않고 초점이 고른 줄에 남는다', async ({ page }) => {
	await openScenes(page, '/w/lab/scenes', FIRST);
	const before = await page.evaluate(() => history.length);
	// 얕은 이동이면 서버에 페이지 데이터를 다시 묻지 않는다
	const asked: string[] = [];
	page.on('request', (request) => {
		if (new URL(request.url()).pathname.endsWith('/__data.json')) asked.push(request.url());
	});

	// 키보드로 고른다. 격자 안에서는 방향키가 초점만 옮기고 Enter 와 Space 가 고른다
	await sceneItem(page, 'pan-board').focus();
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowRight');
	await expect(sceneItem(page, 'sample-card')).toBeFocused();
	await expect(sceneItem(page, FIRST)).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/scenes\?scene=sample-card$/);
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'sample-card');
	await expect(sceneItem(page, 'sample-card')).toHaveAttribute('aria-pressed', 'true');
	await expect(sceneItem(page, 'sample-card')).toBeFocused();

	await page.keyboard.press('ArrowRight');
	await expect(sceneItem(page, 'section')).toBeFocused();
	await page.keyboard.press('Space');
	await expect(page).toHaveURL(/\/scenes\?scene=section$/);
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'section');
	await expect(sceneItem(page, 'section')).toBeFocused();

	// 포인터로 골라도 같다
	await sceneItem(page, 'pan-board').click();
	await expect(page).toHaveURL(/\/scenes\?scene=pan-board$/);
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'pan-board');

	expect(await page.evaluate(() => history.length)).toBe(before);
	expect(asked).toEqual([]);
});

test('장면 격자는 Tab 한 번으로 지나고, 다시 오면 있던 카드로 돌아온다', async ({ page, browserName }) => {
	await openScenes(page, '/w/lab/scenes?scene=sample-card', 'sample-card');
	// Safari(WebKit)는 Tab 이 단추를 건너뛰지 않게 Option 을 함께 누른다
	const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
	const back = browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab';
	const cards = page.getByTestId('scene-item');
	await expect(page.locator('[data-testid="scene-item"][tabindex="0"]')).toHaveCount(1);

	// 처음에는 고른 장면에 선다
	await page.getByRole('button', { name: /^컴포넌트 목록/ }).focus();
	await page.keyboard.press(tab);
	await expect(sceneItem(page, 'sample-card')).toBeFocused();

	// 아래 줄로 갔다가 처음과 끝으로 간다
	const top = async (id: string) => (await sceneItem(page, id).boundingBox())?.y ?? 0;
	await page.keyboard.press('Home');
	await expect(cards.first()).toBeFocused();
	const from = await top(FIRST);
	await page.keyboard.press('ArrowDown');
	const below = await page.evaluate(() => document.activeElement?.getAttribute('data-scene-id') ?? '');
	expect(await top(below)).toBeGreaterThan(from + 1);
	await expect(cards.first()).not.toBeFocused();
	await page.keyboard.press('End');
	await expect(cards.last()).toBeFocused();

	// 다음 Tab 은 격자를 벗어나고, 되돌아오면 있던 카드다
	await page.keyboard.press(tab);
	expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-scene-id'))).toBe(false);
	await page.keyboard.press(back);
	await expect(cards.last()).toBeFocused();
});

test('이름이나 id 로 장면을 찾고 Enter 로 고르며, 지우면 모두 보이고 고른 장면이 목록 창 안에 있다', async ({ page }) => {
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await openScenes(page, '/w/lab/scenes?scene=two-column', 'two-column');
	// 목록 끝의 장면을 골라 열어도 그 카드가 보이고, 화면은 맨 위에 있다
	await expect(sceneItem(page, 'two-column')).toBeInViewport(WHOLE_CARD);
	expect(await page.evaluate(() => scrollY)).toBe(0);
	const all = page.getByTestId('scene-item');
	const total = await all.count();
	await expect(page.getByTestId('scene-count')).toHaveText(`${total}개`);

	const search = page.getByRole('searchbox', { name: '컴포넌트 검색' });
	await search.fill('안 비교');
	await expect(page.getByTestId('scene-count')).toHaveText(`1 / ${total}개`);
	await expect(all.filter({ visible: true })).toHaveCount(1);
	await search.press('Enter');
	await expect(page).toHaveURL(/\/scenes\?scene=comparison$/);
	await expect(search).toBeFocused();
	await search.fill('없는 장면');
	await expect(page.getByRole('link', { name: '덱 끝에 넣기' })).toHaveCount(0);
	await expect(page.locator('[data-scene-request]')).toHaveCount(0);
	await expect(page.getByText('검색에 맞는 컴포넌트가 없습니다.', { exact: true })).toBeVisible();
	await search.fill('');
	await expect(all.filter({ visible: true })).toHaveCount(total);
	await expect(sceneItem(page, 'comparison')).toBeInViewport(WHOLE_CARD);
});

test('이름에 없는 말도 미리보기의 글과 쓰는 덱의 제목으로 찾고, 이름이 맞은 장면을 먼저 보인다', async ({ page }) => {
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await openScenes(page, '/w/lab/scenes', FIRST);
	const shown = page.getByTestId('scene-item').filter({ visible: true });
	const search = page.getByRole('searchbox', { name: '컴포넌트 검색' });
	await search.fill('모두 256가지');
	await expect(shown).toHaveCount(1);
	await expect(sceneItem(page, 'big-number')).toBeVisible();

	// 덱의 제목은 낱말의 차례를 가리지 않는다
	await search.fill('무늬 작은');
	for (const id of ['pan-board', 'title', 'two-column']) await expect(sceneItem(page, id)).toBeVisible();
	await expect(sceneItem(page, 'chart')).toBeHidden();

	await search.fill('두');
	expect(await shown.count()).toBeGreaterThan(2);
	await expect(shown.nth(0)).toHaveAttribute('data-scene-id', 'comparison');
	await expect(shown.nth(1)).toHaveAttribute('data-scene-id', 'two-column');
});

test('기본 슬라이드나 덱 하나가 쓰는 장면만 골라 보고, 범위는 장면을 바꾸거나 새로 고쳐도 남는다', async ({ page }) => {
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await openScenes(page, '/w/lab/scenes', FIRST);
	const shown = page.getByTestId('scene-item').filter({ visible: true });
	const total = await shown.count();
	const count = page.getByTestId('scene-count');
	const scope = page.getByRole('combobox', { name: '볼 범위' });
	await expect(scope).toHaveValue('');

	// 콘텐츠 폴더의 장면은 템플릿이 아니다
	await scope.selectOption({ label: '템플릿' });
	await expect(sceneItem(page, 'sample-card')).toBeHidden();
	await expect(sceneItem(page, 'title')).toBeVisible();
	await expect(count).toHaveText(`${await shown.count()} / ${total}개`);

	await scope.selectOption({ label: '작은 규칙이 만드는 무늬' });
	await expect(count).toHaveText(`3 / ${total}개`);
	await sceneItem(page, 'two-column').click();
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'two-column');
	await expect(page).toHaveURL(/[?&]from=deck-demo(?:&|$)/);
	await page.reload();
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'two-column');
	await expect(count).toHaveText(`3 / ${total}개`);
	await expect(scope).toHaveValue('deck-demo');

	// 범위 밖에만 있으면 그 자리에서 전체로 넓힌다
	const search = page.getByRole('searchbox', { name: '컴포넌트 검색' });
	await search.fill('카드');
	await expect(page.getByText('고른 범위에 맞는 컴포넌트가 없습니다.', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: '전체에서 찾기' }).click();
	await expect(sceneItem(page, 'sample-card')).toBeVisible();
	await expect(scope).toHaveValue('');
	await expect(page).not.toHaveURL(/from=/);
});

test('태블릿 세로 화면에서도 필터 이름이 보이고 큰 썸네일로 바꾸면 카드가 넓어진다', async ({ page }) => {
	await page.setViewportSize({ width: 768, height: 1024 });
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await openScenes(page, '/w/lab/scenes?scene=timeline&from=playable', 'timeline');
	const scope = page.getByRole('combobox', { name: '볼 범위' });
	expect(await scope.evaluate((el) => el.clientWidth)).toBeGreaterThanOrEqual(150);
	const card = sceneItem(page, 'timeline');
	const width = await card.evaluate((el) => el.clientWidth);
	await page.getByRole('button', { name: '큰 썸네일' }).click();
	await expect.poll(() => card.evaluate((el) => el.clientWidth)).toBeGreaterThan(width);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(768);
});

test('휴대폰 폭에서는 목록을 편 동안에만 범위를 고르고, 화면이 옆으로 넘치지 않는다', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await openScenes(page, '/w/lab/scenes', FIRST);
	const scope = page.getByRole('combobox', { name: '볼 범위' });
	const toggle = page.getByRole('button', { name: /^컴포넌트 목록/ });
	await expect(scope).toBeHidden();
	const [search, list] = await Promise.all([page.getByRole('searchbox', { name: '컴포넌트 검색' }), toggle].map((one) => one.boundingBox()));
	expect(Math.abs(search!.y - list!.y), '검색 칸과 「컴포넌트 목록」은 한 줄이다').toBeLessThan(8);
	await toggle.click();
	await scope.selectOption({ label: '작은 규칙이 만드는 무늬' });
	await expect(page.getByTestId('scene-item').filter({ visible: true })).toHaveCount(3);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
	await sceneItem(page, 'title').click();
	await expect(scope).toBeHidden();
	await expect(page.getByTestId('scene-player')).toBeInViewport({ ratio: 1 });
});

test('넣을 덱을 제목으로 고르면 그 장면을 편집기로 보내고, 읽기 전용이면 까닭을 알리며, 돌아와도 그 덱이다', async ({ page }) => {
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await openScenes(page, '/w/lab/scenes?scene=chart', 'chart');
	const deck = page.locator('[data-deck-picker]');
	await expect(deck).toBeEnabled();
	await expect(page.getByRole('link', { name: '덱 끝에 넣기' })).toHaveCount(0);
	await deck.click();
	const search = page.getByRole('searchbox', { name: '덱 검색' });
	await search.fill('없는 덱 이름');
	await expect(page.getByText('일치하는 덱이 없습니다.')).toBeVisible();
	await search.fill('작은 규칙이 만드는 무늬');
	await page.locator('[data-pick-deck="demo"]').click();
	await expect(page).toHaveURL(/\/scenes\?scene=chart&deck=demo$/);
	await sceneItem(page, 'timeline').click();
	const insert = page.getByRole('link', { name: '덱 끝에 넣기' });
	await expect(insert).toHaveAttribute('href', '/w/lab/decks/demo/edit?scene=timeline');
	await insert.click();
	await expect(page.getByText('읽기 전용 덱이라 슬라이드를 넣지 못했습니다.', { exact: true })).toBeVisible({ timeout: 45_000 });
	await expect(page).toHaveURL((url) => url.pathname === '/w/lab/decks/demo/edit' && !url.searchParams.has('scene'));
	await page.goBack();
	await expect(page).toHaveURL(/\/scenes\?scene=timeline&deck=demo$/);
	await expect(deck).toContainText('작은 규칙이 만드는 무늬');
});

test('덱 목록을 받지 못하면 그 자리에서 다시 불러온다', async ({ page }) => {
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	let fail = true;
	await page.route('**/decks.json', (route) => fail ? route.fulfill({ status: 503, body: '' }) : route.continue());
	await openScenes(page, '/w/lab/scenes', FIRST);
	await expect(page.getByText('덱 목록을 불러오지 못했습니다.', { exact: true })).toBeVisible();
	fail = false;
	await page.getByRole('button', { name: '다시 불러오기' }).click();
	await expect(page.locator('[data-deck-picker]')).toBeEnabled();
});

for (const [width, height] of [[1920, 1080], [1440, 900], [1280, 720], [1024, 768], [1000, 768], [820, 1180], [390, 844]] as const) {
	test(`${width}×${height} 창에서 장면을 고르면 화면을 내리지 않아도 무대가 다 보이고, 목록은 보던 자리와 검색어를 지킨다`, async ({ page }) => {
		await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
		await page.setViewportSize({ width, height });
		await openScenes(page, '/w/lab/scenes', FIRST);
		const toggle = page.getByRole('button', { name: /^컴포넌트 목록/ });
		const list = page.locator('ul[aria-label="컴포넌트 목록"]');
		const stage = page.getByTestId('scene-player');
		const phone = width < 768;
		await expect(toggle).toHaveAttribute('aria-expanded', String(!phone));

		for (const id of ['title', 'comparison', 'two-column']) {
			if (phone) await toggle.click();
			// 낮은 창에서는 뒤쪽 장면이 목록 안에서 아래에 있다. 사람이 하듯 목록만 굴려서 찾는다
			await sceneItem(page, id).scrollIntoViewIfNeeded();
			await expect(sceneItem(page, id)).toBeInViewport();
			await sceneItem(page, id).click();
			await expect(stage).toHaveAttribute('data-mounted', id);
			await expect(stage).toBeInViewport({ ratio: 1 });
			expect(await page.evaluate(() => scrollY)).toBe(0);
			// 도구 줄 아래에 있고, 넓은 창에서는 목록에 가리지도 않는다
			const bar = await page.locator('[data-slot="toolbar"]').boundingBox();
			const box = await stage.boundingBox();
			if (!bar || !box) throw new Error('도구 줄과 무대의 자리를 재지 못했다');
			expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
			await expect(toggle).toHaveAttribute('aria-expanded', String(!phone));
			if (phone) await expect(toggle).toBeFocused();
			else await expect(sceneItem(page, id)).toBeInViewport(WHOLE_CARD);
		}

		// 찾은 뒤 골라도 검색어가 남고, 목록을 다시 열면 고른 카드가 보인다
		const search = page.getByRole('searchbox', { name: '컴포넌트 검색' });
		await search.fill('두');
		await sceneItem(page, 'comparison').click();
		await expect(stage).toHaveAttribute('data-mounted', 'comparison');
		await expect(stage).toBeInViewport({ ratio: 1 });
		if (phone) await toggle.click();
		await expect(search).toHaveValue('두');
		await expect(sceneItem(page, 'comparison')).toBeInViewport(WHOLE_CARD);
		await expect(sceneItem(page, 'title')).toBeHidden();

		// 목록 안에서 내려 본 자리는 고르고 다시 열어도 그대로다
		await search.fill('');
		await list.evaluate((el) => { el.scrollTop = 40; });
		const at = await list.evaluate((el) => el.scrollTop);
		const seen = page.getByTestId('scene-item').filter({ visible: true });
		for (const item of await seen.all()) {
			const id = await item.getAttribute('data-scene-id');
			if (!await item.evaluate((el) => {
				const [card, box] = [el.getBoundingClientRect(), (el.closest('ul') ?? el).getBoundingClientRect()];
				return card.top >= box.top && card.bottom <= box.bottom;
			})) continue;
			await item.click();
			await expect(stage).toHaveAttribute('data-mounted', id ?? '');
			break;
		}
		if (phone) await toggle.click();
		expect(await list.evaluate((el) => el.scrollTop)).toBe(at);
	});
}

test('넓은 화면에서는 컴포넌트 목록과 무대가 나란히 서고, 목록을 접으면 무대가 넓어진다', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await openScenes(page, '/w/lab/scenes', FIRST);
	const list = await page.getByTestId('scene-list').boundingBox();
	const stage = await page.getByTestId('scene-player').boundingBox();
	if (!list || !stage) throw new Error('목록과 무대의 자리를 재지 못했다');
	expect(list.x + list.width).toBeLessThanOrEqual(stage.x);
	expect(list.y + list.height).toBeCloseTo(900, 0);
	expect(stage.y + stage.height).toBeLessThanOrEqual(900);
	await page.getByRole('button', { name: '컴포넌트 목록' }).click();
	await expect(page.getByTestId('scene-list')).toBeHidden();
	expect((await page.getByTestId('scene-player').boundingBox())?.width).toBeGreaterThan(stage.width);
});

test('미리보기의 테마와 화면비를 고르면 진행도를 그대로 두고 다시 그리고, 주소에 남아 다른 장면과 새로 고침에도 이어진다', async ({ page }) => {
	test.setTimeout(90_000);
	const stage = page.getByTestId('scene-player');
	const theme = page.getByRole('combobox', { name: '미리보기 테마' });
	const wide = page.getByRole('button', { name: '16:10', exact: true });
	const looks = async (id: string, height: number) => {
		await expect(stage.contentFrame().locator('.ph-stage:not([inert]) .ph-theme')).toHaveAttribute('data-theme', id, { timeout: 45_000 });
		await expect.poll(async () => {
			const box = await stage.boundingBox();
			return box && Math.round(box.height / box.width * 1280);
		}).toBe(height);
		await expect(stage.contentFrame().locator('.ph-stage:not([inert])')).toHaveCSS('height', height + 'px');
	};
	await openScenes(page, '/w/lab/scenes?scene=key-question', 'key-question');
	await expect(theme).toHaveValue('default');
	await expect(theme.locator('option[value="paper-register"]')).toHaveText('종이 색인');
	await page.getByRole('slider', { name: '진행도' }).press('End');
	await expect(stage).toHaveAttribute('data-progress', '1');
	await looks('default', 720);

	await theme.selectOption('paper-register');
	await looks('paper-register', 720);
	await expect(stage).toHaveAttribute('data-progress', '1');
	await wide.click();
	await expect(wide).toHaveAttribute('aria-pressed', 'true');
	await looks('paper-register', 800);
	await expect(page).toHaveURL(/\/scenes\?scene=key-question&theme=paper-register&ratio=16%3A10$/);

	await sceneItem(page, 'section').click();
	await expect(stage).toHaveAttribute('data-mounted', 'section');
	await looks('paper-register', 800);
	await page.reload();
	await expect(stage).toHaveAttribute('data-mounted', 'section', { timeout: 45_000 });
	await expect(theme).toHaveValue('paper-register');
	await looks('paper-register', 800);

	// 기본값은 주소에서 뺀다. 없는 테마와 화면비는 기본값으로 그린다.
	await theme.selectOption('default');
	await page.getByRole('button', { name: '16:9', exact: true }).click();
	await looks('default', 720);
	await expect(page).toHaveURL(/\/scenes\?scene=section$/);
	await page.goto('/w/lab/scenes?scene=section&theme=gone&ratio=4:3');
	await expect(stage).toHaveAttribute('data-mounted', 'section', { timeout: 45_000 });
	await looks('default', 720);
});

test('넣을 덱을 고르면 그 덱의 테마와 화면비로 미리 보고, 직접 고른 값은 덱을 바꿔도 남는다', async ({ page }) => {
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await page.route('**/decks.json', async (route) => {
		const response = await route.fetch();
		const { decks, ...rest }: { decks: { id: string }[] } = await response.json();
		await route.fulfill({ response, json: { ...rest, decks: decks.map((deck) =>
			deck.id === 'demo' ? { ...deck, theme: 'paper-register', canvas: { w: 1280, h: 800 } } : deck) } });
	});
	const drawn = page.getByTestId('scene-player').contentFrame().locator('.ph-stage:not([inert])');
	const theme = page.getByRole('combobox', { name: '미리보기 테마' });
	const choose = async (id: string) => {
		await page.locator('[data-deck-picker]').click();
		await page.locator('[data-pick-deck="' + id + '"]').click();
	};
	const looks = async (id: string, height: number) => {
		await expect(theme).toHaveValue(id);
		await expect(drawn.locator('.ph-theme')).toHaveAttribute('data-theme', id);
		await expect(drawn).toHaveCSS('height', height + 'px');
	};
	await openScenes(page, '/w/lab/scenes?scene=section', 'section');
	await expect(theme.locator('option:checked')).toHaveText('기본');
	await looks('default', 720);
	await choose('demo');
	await looks('paper-register', 800);
	await expect(page).toHaveURL(/\/scenes\?scene=section&deck=demo$/);
	await page.reload();
	await looks('paper-register', 800);
	await choose('pages');
	await looks('default', 720);

	// 직접 고른 값이 앞선다. 덱의 것과 같은 값을 고르면 다시 덱을 따른다
	await choose('demo');
	await theme.selectOption('default');
	await looks('default', 800);
	await expect(page).toHaveURL(/theme=default/);
	await choose('pages');
	await looks('default', 720);
	await choose('demo');
	await looks('default', 800);
	await theme.selectOption('paper-register');
	await looks('paper-register', 800);
	await expect(page).not.toHaveURL(/theme=/);
});

test('장면을 이어서 재생하고, 멈추거나 손잡이를 잡으면 그 자리에 선다. 움직임이 없는 장면에는 진행도가 없다', async ({ page }) => {
	test.setTimeout(60_000);
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await page.setViewportSize({ width: 1440, height: 900 });
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	const stage = page.getByTestId('scene-player');
	const slider = page.getByRole('slider', { name: '진행도' });
	const play = page.getByRole('button', { name: '재생', exact: true });
	const pause = page.getByRole('button', { name: '멈춤', exact: true });
	const at = async () => Number(await stage.getAttribute('data-progress'));

	await openScenes(page, '/w/lab/scenes?scene=title', 'title');
	for (const control of [slider, play, page.getByRole('button', { name: '끝', exact: true })]) await expect(control).toHaveCount(0);
	const bare = await stage.boundingBox();

	// 멈춤점 다섯을 하나에 900ms 씩 이어서 지난다. 넓은 창에서는 진행도가 있어도 무대가 같은 자리에 있다
	await sceneItem(page, 'pan-board').click();
	await expect(stage).toHaveAttribute('data-mounted', 'pan-board');
	expect((await stage.boundingBox())?.y).toBeCloseTo(bare?.y ?? 0, 0);
	const started = Date.now();
	await play.click();
	await expect.poll(at).toBeGreaterThan(0.2);
	expect(await at()).toBeLessThan(1);
	await expect(page.getByText('반영 중')).toHaveCount(0);
	await expect(play).toBeVisible({ timeout: 15_000 });
	expect(Date.now() - started).toBeGreaterThan(4300);
	await expect(stage).toHaveAttribute('data-progress', '1');

	// 끝에서 누르면 처음부터 다시 간다. 멈추면 그 자리에 서고, 다시 누르면 거기서 잇는다
	await play.click();
	await expect.poll(at).toBeLessThan(0.5);
	await expect.poll(at).toBeGreaterThan(0.1);
	// Safari 는 마우스로 누른 단추에 초점을 옮기지 않으므로 초점은 키보드로 본다
	await pause.press('Enter');
	await expect(play).toBeFocused();
	// 멈춘 자리를 그렸다는 무대의 답은 한두 프레임 뒤에 온다
	await page.waitForTimeout(300);
	const held = await at();
	await page.waitForTimeout(300);
	expect(await at()).toBe(held);
	await play.press('Enter');
	await expect.poll(at).toBeGreaterThan(held);
	expect(await at()).toBeLessThan(1);

	// 손잡이를 옮기면 재생이 그 자리를 밀어내지 않는다
	await slider.press('Home');
	await expect(play).toBeVisible();
	await page.waitForTimeout(300);
	expect(await at()).toBe(0);

	// 재생하는 동안 다른 장면을 고르면 그 장면은 처음에 서 있다. 화면을 떠나도 오류가 없다
	await play.click();
	await expect.poll(at).toBeGreaterThan(0.05);
	await sceneItem(page, 'key-question').click();
	await expect(stage).toHaveAttribute('data-mounted', 'key-question');
	await expect(play).toBeVisible();
	await page.waitForTimeout(300);
	expect(await at()).toBe(0);
	await play.click();
	await expect.poll(at).toBeGreaterThan(0.05);
	await page.locator('a[data-shell-item="decks"]:visible').first().click();
	await expect(page).toHaveURL(/\/decks/);
	await page.waitForTimeout(300);
	expect(errors).toEqual([]);
});

test('움직임을 줄이라는 설정에서는 재생이 멈춤점의 모습만 차례로 보인다', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await openScenes(page, '/w/lab/scenes?scene=pan-board', 'pan-board');
	const stage = page.getByTestId('scene-player');
	await stage.evaluate((frame) => {
		const seen: string[] = [];
		Object.assign(window, { seen });
		new MutationObserver(() => { seen.push(frame.dataset.progress ?? ''); }).observe(frame, { attributeFilter: ['data-progress'] });
	});
	await page.getByRole('button', { name: '재생', exact: true }).click();
	await expect(stage).toHaveAttribute('data-progress', '1', { timeout: 15_000 });
	expect(await page.evaluate(() => Reflect.get(window, 'seen'))).toEqual(['0.2', '0.4', '0.6', '0.8', '1']);
});

test('주소의 scene 이 목록에 없는 id 면 첫 장면을 고른다', async ({ page }) => {
	await openScenes(page, '/w/lab/scenes?scene=gone', FIRST);
	await expect(sceneItem(page, FIRST)).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-testid="scene-item"][aria-pressed="true"]')).toHaveCount(1);
	await expect(page.frameLocator('[data-testid="scene-player"]').locator('.value')).toHaveText(FIRST_VALUE);
});

test('명령 팔레트에서 장면을 고르면 그 장면이 골라진 장면 화면으로 간다', async ({ page }) => {
	const palette = page.getByRole('dialog', { name: '명령 팔레트' });
	await page.goto('/w/lab/decks');
	await expect(page.locator('[data-slot="sidebar"] [data-slot="kbd"]').first()).toBeVisible();

	await page.keyboard.press('ControlOrMeta+k');
	await expect(palette).toBeVisible();
	// 장면은 치기 시작한 뒤에 보인다
	await expect(palette.getByRole('combobox')).toBeFocused();
	await expect(palette.getByRole('option', { name: 'sample-card' })).toHaveCount(0);
	await page.keyboard.type('sample-card');
	await expect(palette.getByRole('option', { name: 'sample-card' })).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/scenes\?scene=sample-card$/);
	await expect(palette).toHaveCount(0);
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'sample-card');
	await expect(sceneItem(page, 'sample-card')).toHaveAttribute('aria-pressed', 'true');

	// 이미 장면 화면에 있어도, 목록에서 얕게 고른 뒤여도 팔레트가 고른 장면으로 바뀐다
	await sceneItem(page, 'pan-board').click();
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'pan-board');
	await page.keyboard.press('ControlOrMeta+k');
	await expect(palette).toBeVisible();
	await expect(palette.getByRole('combobox')).toBeFocused();
	// 화면에 보이는 이름의 낱말을 차례를 바꿔 친다
	await page.keyboard.type('비교 두');
	await expect(palette.getByRole('option', { name: '두 안 비교 comparison' })).toHaveAttribute('aria-selected', 'true');
	await palette.getByRole('combobox').fill('두 단');
	await expect(palette.getByRole('option', { name: '두 단 two-column' })).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/scenes\?scene=two-column$/);
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'two-column');
	await expect(sceneItem(page, 'two-column')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-testid="scene-item"][aria-pressed="true"]')).toHaveCount(1);
});

test('390px 폭에서 장면 화면이 가로로 넘치지 않는다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
	try {
		const page = await context.newPage();
		await openScenes(page, '/w/lab/scenes', FIRST);
		// 좁은 화면에서는 붙박이 사이드바가 없다(하이드레이션이 끝났다)
		await expect(page.locator('[data-slot="sidebar-container"]')).toHaveCount(0);
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(overflow).toBeLessThanOrEqual(0);
		const first = sceneItem(page, FIRST);
		const toggle = page.getByRole('button', { name: /컴포넌트 목록/ });
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await expect(first).toBeHidden();
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		// 좌우 여백 16px 을 뺀 폭을 셋으로 나눈다
		expect((await first.boundingBox())?.width).toBeCloseTo(113.3, 0);
		const picture = await first.locator('[data-picture]').boundingBox();
		expect(picture?.width).toBeCloseTo(101.3, 0);
		expect(picture?.height).toBeCloseTo(57, 0);
		const top = (await first.boundingBox())?.y;
		// 한 줄에 카드 셋이 놓인다. 넷째 카드부터 다음 줄이다
		expect(top).toBe((await sceneItem(page, 'chart').boundingBox())?.y);
		expect(top).toBe((await sceneItem(page, 'comparison').boundingBox())?.y);
		expect((await sceneItem(page, 'free-layout').boundingBox())?.y).toBeGreaterThan(top ?? 0);
		// 목록과 무대가 모두 화면 폭 안에 있다. 어긋나면 어느 상자의 어느 끝이 몇 px 인지 보인다
		for (const testId of ['scene-list', 'scene-player']) {
			const box = await page.getByTestId(testId).boundingBox();
			expect(box, `${testId} 의 상자`).not.toBeNull();
			const left = box?.x ?? Number.NaN;
			const right = left + (box?.width ?? Number.NaN);
			expect(left, `${testId} 의 왼쪽 끝(px)`).toBeGreaterThanOrEqual(0);
			expect(right, `${testId} 의 오른쪽 끝(px)`).toBeLessThanOrEqual(390);
		}
		await expect(page.getByTestId('scene-player')).toBeInViewport();
	} finally {
		await context.close();
	}
});

// ---------- 빌드 알림과 장면 고르기(예제 내용의 사본) ----------

test.describe('장면을 고친 사본', () => {
	const WAIT = 45_000;
	let site: SceneSite;

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		site = await sceneSite();
	});

	test.afterAll(async () => {
		await site?.close();
	});

	/** sample-card 의 제목 뒤에 붙는 글을 suffix 로 바꿔 새 세대를 만든다. 앞 시험이 글을 붙여 둔 줄도 바꾼다 */
	const retitle = async (suffix: string): Promise<void> => {
		const scene = join(site.root, 'scenes', 'sample-card', 'Scene.svelte');
		const original = await readFile(scene, 'utf8');
		const changed = original.replace(/<h2>\{title\}[^<]*<\/h2>/, `<h2>{title} ${suffix}</h2>`);
		if (changed === original) throw new Error('sample-card 의 제목 줄을 찾지 못했다');
		await writeFile(scene, changed);
	};

	test('빌드 알림으로 다시 읽는 동안 고른 장면을 다시 고르고 다른 장면을 골라도, 새 세대의 그 장면을 그린다', async ({ page }) => {
		test.setTimeout(150_000);
		await page.goto(`${site.url}/scenes?scene=pan-board`);
		await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'pan-board', { timeout: WAIT });
		const list = page.getByTestId('scene-list');
		const first = (await list.getAttribute('data-generation')) ?? '';
		expect(first).not.toBe('');

		// 다시 읽기(페이지 데이터 요청)를 하나씩 붙잡아 둔다. 장면을 다 고르고 나면 붙잡지 않는다
		const held: (() => void)[] = [];
		let holding = true;
		await page.route('**/__data.json*', async (route) => {
			if (holding) await new Promise<void>((resolve) => held.push(resolve));
			await route.continue();
		});
		await retitle('고친 뒤');

		// 다시 읽기가 붙잡힐 때마다 이미 고른 장면을 다시 누르고 놓아 준다. 같은 주소로 가는 얕은 이동도 붙잡힌 다시 읽기를 버리고,
		// 화면은 다시 읽는다. 주소는 바뀌지 않는다. 이동 없이 다시 읽는 횟수의 위 끝(넷)만큼 누른 뒤, 다섯째에는 다른 장면을 고르고
		// 놓아 준다. 이때의 주소는 읽기 전과 다르다
		const SAME = 4;
		let released = 0;
		for (let round = 1; round <= SAME; round++) {
			await expect.poll(() => held.length, { timeout: WAIT }).toBeGreaterThan(released);
			await sceneItem(page, 'pan-board').click();
			await expect(page).toHaveURL(/\/scenes\?scene=pan-board$/);
			while (released < held.length) held[released++]?.();
		}
		await expect.poll(() => held.length, { timeout: WAIT }).toBeGreaterThan(released);
		await sceneItem(page, 'sample-card').click();
		await expect(page).toHaveURL(/\/scenes\?scene=sample-card$/);
		holding = false;
		while (released < held.length) held[released++]?.();

		// 다시 읽는 동안 고른 장면이 새 세대의 것으로 그려지고, 고른 것과 주소가 그대로다
		await expect(page.frameLocator('[data-testid="scene-player"]').locator('h2')).toHaveText('에너지와 공간 고친 뒤', { timeout: WAIT });
		await expect(list).not.toHaveAttribute('data-generation', first);
		await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'sample-card');
		await expect(sceneItem(page, 'sample-card')).toHaveAttribute('aria-pressed', 'true');
		await expect(page).toHaveURL(/\/scenes\?scene=sample-card$/);
	});

	test('끝나지 않는 페이지 이동 위에서 링크를 다시 누르고 장면을 골라도, 다시 읽어 새 세대의 그 장면을 그린다', async ({ page }) => {
		test.setTimeout(150_000);
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto(`${site.url}/scenes?scene=pan-board`);
		await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'pan-board', { timeout: WAIT });
		const list = page.getByTestId('scene-list');
		const first = (await list.getAttribute('data-generation')) ?? '';
		expect(first).not.toBe('');

		// 덱 화면으로 가는 이동의 페이지 데이터는 맨 끝에 놓아 줄 때까지 붙잡아 그 이동이 끝나지 않게 한다. 장면 화면의 다시 읽기는 하나씩
		// 붙잡아 둔다. 장면을 고르고 나면 붙잡지 않는다
		const stuck: { request: Request; release(): void }[] = [];
		const held: (() => void)[] = [];
		let holding = true;
		await page.route('**/__data.json*', async (route) => {
			const request = route.request();
			if (new URL(request.url()).pathname.startsWith('/w/lab/decks/')) await new Promise<void>((release) => stuck.push({ request, release }));
			else if (holding) await new Promise<void>((resolve) => held.push(resolve));
			await route.continue();
		});
		// 링크는 자판으로 누른다. 포인터를 올리면 SvelteKit 이 페이지 데이터를 미리 읽어 두고 뒤의 이동들이 그 요청 하나를 함께 써서,
		// 새 이동이 시작됐는지를 요청의 수로 알 수 없다
		const decks = page.locator('[data-slot="sidebar"]').getByRole('link', { name: '덱' });
		const leave = async (nth: number): Promise<void> => {
			await decks.focus();
			await page.keyboard.press('Enter');
			await expect.poll(() => stuck.length, { timeout: WAIT }).toBe(nth);
			await expect(page).toHaveURL(/\/scenes\?scene=pan-board$/);
		};
		await leave(1);
		await retitle('가는 동안 고친 뒤');

		// 다시 읽기가 붙잡힐 때마다 같은 링크를 다시 누르고 놓아 준다. 앞 이동이 끝나지 않았으므로 화면은 새 이동의 시작을 듣지 못하는데,
		// 새 이동은 붙잡힌 다시 읽기를 버린다. 넷째에는 다른 장면을 고른다. 얕은 이동이 앞 이동들을 밀어내고 끝나며 다시 읽기를 버린다.
		// 버려진 다시 읽기가 이동 없이 다시 읽는 횟수의 위 끝(넷)과 같다
		const AGAIN = 3;
		let released = 0;
		for (let round = 1; round <= AGAIN; round++) {
			await expect.poll(() => held.length, { timeout: WAIT }).toBeGreaterThan(released);
			await leave(round + 1);
			while (released < held.length) held[released++]?.();
		}
		await expect.poll(() => held.length, { timeout: WAIT }).toBeGreaterThan(released);
		await sceneItem(page, 'sample-card').click();
		await expect(page).toHaveURL(/\/scenes\?scene=sample-card$/);
		holding = false;
		while (released < held.length) held[released++]?.();

		await expect(page.frameLocator('[data-testid="scene-player"]').locator('h2')).toHaveText('에너지와 공간 가는 동안 고친 뒤', { timeout: WAIT });
		await expect(list).not.toHaveAttribute('data-generation', first);
		await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'sample-card');
		// 밀려난 이동들의 페이지 데이터를 놓아 주고 브라우저가 그 응답(200)을 끝까지 받기를 기다린다. 다 받은 뒤에도 장면 화면이다
		const late = stuck.map(async ({ request }) => {
			const response = await request.response();
			return { url: request.url(), status: response?.status(), failure: await response?.finished() };
		});
		for (const { release } of stuck) release();
		expect(await Promise.all(late)).toEqual(stuck.map(({ request }) => ({ url: request.url(), status: 200, failure: null })));
		await expect(page).toHaveURL(/\/scenes\?scene=sample-card$/);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('컴포넌트');
	});

	test('덱 화면에서 빌드 알림을 놓친 채 장면 화면으로 오면 명령 팔레트도 새 세대의 장면을 보인다', async ({ page }) => {
		test.setTimeout(150_000);
		// 이 탭의 알림 연결을 붙잡아 둔다. 덱 화면은 빌드 알림을 듣지 못한다
		const parked: Route[] = [];
		await page.route('**/events', (route) => {
			parked.push(route);
		});
		await page.goto(`${site.url}/decks`);
		await expect(page.locator('[data-slot="sidebar"] [data-slot="kbd"]').first()).toBeVisible();
		await expect.poll(() => parked.length, { timeout: WAIT }).toBe(1);

		// 장면을 하나 더해 새 세대를 만든다. 허브가 새 세대를 냈는지는 이 탭 밖에서 장면 화면의 문서를 받아 본다
		const added = join(site.root, 'scenes', 'late-card');
		await cp(join(site.root, 'scenes', 'sample-card'), added, { recursive: true });
		const meta = join(added, 'scene.ts');
		await writeFile(meta, (await readFile(meta, 'utf8')).replace("id: 'sample-card'", "id: 'late-card'"));
		await expect
			.poll(async () => (await (await page.request.get(`${site.url}/scenes`)).text()).includes('data-scene-id="late-card"'), {
				timeout: WAIT
			})
			.toBe(true);

		// 사이드바로 장면 화면에 간다. 장면 목록은 새 세대로 읽히고, 틀의 값(명령 팔레트의 장면)은 앞 세대의 것이 남는다
		await page.locator('[data-slot="sidebar"]').getByRole('link', { name: '컴포넌트' }).click();
		await expect(sceneItem(page, 'late-card')).toBeVisible({ timeout: WAIT });

		// 장면 화면의 알림 연결을 놓아 준다. 연결 직후의 알림이 새 세대를 알리고, 화면은 틀의 세대가 다른 것을 보고 다시 읽는다
		await expect.poll(() => parked.length, { timeout: WAIT }).toBe(2);
		await parked[1]?.continue();
		const palette = page.getByRole('dialog', { name: '명령 팔레트' });
		await page.keyboard.press('ControlOrMeta+k');
		await palette.getByRole('combobox').fill('late-card');
		await expect(palette.getByRole('option', { name: 'late-card' })).toBeVisible({ timeout: WAIT });
	});
});

test('격자 보기에서 무대를 열지 않고 찾은 뒤 카드를 고르고 같은 목록으로 돌아간다', async ({ page }) => {
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/w/lab/scenes?view=grid');
	const grid = page.getByRole('button', { name: '격자 보기' });
	const preview = page.getByRole('button', { name: '미리보기', exact: true });
	await expect(preview).toBeEnabled();
	await expect(page.getByTestId('scene-player')).toHaveCount(0);
	await expect(sceneItem(page, FIRST).locator('[data-picture="drawn"]')).toBeVisible();
	const scope = page.getByRole('combobox', { name: '볼 범위' });
	await expect(scope.locator('option[value="used"]')).toBeEnabled();
	await scope.selectOption('used');
	await expect(sceneItem(page, 'title')).toContainText(/덱 \d+개에서 사용/);
	const input = page.getByRole('searchbox', { name: '컴포넌트 검색' });
	await input.fill('title');
	const drawn = () => sceneItem(page, 'title').locator('img').evaluate((el) => el instanceof HTMLImageElement && el.naturalWidth > 0);
	await expect.poll(drawn).toBe(true);
	await sceneItem(page, 'title').click();
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'title');
	await expect.poll(drawn).toBe(true);
	await grid.click();
	await expect(input).toHaveValue('title');
	await expect(scope).toHaveValue('used');
	await expect(sceneItem(page, 'title')).toHaveAttribute('aria-pressed', 'true');
	await input.clear();
	await scope.selectOption('unused');
	await expect(sceneItem(page, 'title')).toBeHidden();
	for (const width of [768, 390, 320]) {
		await page.setViewportSize({ width, height: 820 });
		await expect(preview).toBeInViewport();
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
	}
});

test('미리보기에서 닫기와 Esc로 선택한 격자 카드에 돌아가고 입력과 대화창은 먼저 Esc를 받는다', async ({ page }) => {
	await page.route('**/scenes/*/thumbnail*', (route) => route.fulfill({ path: examplePng }));
	await page.goto('/w/lab/scenes?view=grid');
	const card = sceneItem(page, 'title');
	const close = page.getByRole('button', { name: '미리보기 닫기' });
	const search = page.getByRole('searchbox', { name: '컴포넌트 검색' });
	await expect(card).toBeEnabled();
	await card.click();
	await expect(close).toBeVisible();
	await search.fill('title');
	await search.press('Escape');
	await expect(close).toBeVisible();
	await page.locator('[data-deck-picker]').click();
	await expect(page.getByRole('dialog')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(close).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(card).toBeFocused();
	await expect(page.getByTestId('scene-player')).toHaveCount(0);
	await page.setViewportSize({ width: 390, height: 844 });
	await card.press('Enter');
	await close.click();
	await expect(card).toBeFocused();
	await expect(card).toBeInViewport();
});

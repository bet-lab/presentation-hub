import { expect, test, type Frame, type Page, type Route } from '@playwright/test';
import { unlessNavigating } from '../helpers/navigating.ts';

// playwright.config.ts 의 서버는 기본 예제 내용(examples/content)을 가리킨다. 이 시험은 내용을 고치지 않는다.
// 목록은 장면 id 순이다.

// 목록의 첫 장면(허브의 pan-board)이 preview.json 으로 그리는 제목
const FIRST_TITLE = '작은 규칙이 무늬가 되기까지';

test('/scenes/ 에 허브의 기본 장면 넷과 sample-card 가 보이고, 고르면 플레이어가 그 장면을 그린다', async ({ page }) => {
	const response = await page.goto('/scenes/');
	expect(response?.status()).toBe(200);
	const items = page.getByTestId('scene-item');
	await expect(items).toHaveText(['pan-board', 'placeholder', 'sample-card', 'title', 'two-column']);
	await expect(page.getByTestId('build-error')).toHaveCount(0);

	const player = page.frameLocator('[data-testid="scene-player"]');
	// 처음에는 첫 장면을 그린다
	await expect(player.locator('h2')).toHaveText(FIRST_TITLE);
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'pan-board');
	await expect(items.filter({ hasText: 'pan-board' })).toHaveAttribute('aria-pressed', 'true');

	await items.filter({ hasText: 'sample-card' }).click();
	await expect(player.locator('h2')).toHaveText('에너지와 공간');
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'sample-card');
	await expect(items.filter({ hasText: 'sample-card' })).toHaveAttribute('aria-pressed', 'true');
	await expect(items.filter({ hasText: 'pan-board' })).toHaveAttribute('aria-pressed', 'false');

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
	await expect(player.locator('h2')).toHaveText(FIRST_TITLE);
	await page.getByTestId('scene-item').filter({ hasText: 'sample-card' }).click();
	await expect(player.locator('h2')).toHaveText('에너지와 공간');
	await page.getByTestId('scene-item').filter({ hasText: 'title' }).click();
	await expect(player.locator('h1')).toHaveText('발표 허브');

	const received = await Promise.all(bodies);
	const paths = received.map((r) => new URL(r.url).pathname);
	// 플레이어 문서, 그 스크립트, 세 장면의 청크와 스타일을 받았다
	expect(paths.some((p) => p.endsWith('/player.html'))).toBe(true);
	expect(paths.some((p) => /\/scenes\/pan-board-[^/]+\.js$/.test(p))).toBe(true);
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

/** title 의 제목에 계산된 글자 크기와, 테마 뿌리에서 읽은 테마의 제목 크기 변수(--font-size-6xl)의 값(px) */
async function titleSizes(player: Frame): Promise<{ heading: number; theme: number }> {
	return player.evaluate(() => {
		const root = document.querySelector('.ph-stage > .ph-theme');
		const heading = root?.querySelector('h1');
		if (root === null || heading === null || heading === undefined) throw new Error('제목을 찾지 못했다');
		return {
			heading: Number.parseFloat(getComputedStyle(heading).fontSize),
			theme: Number.parseFloat(getComputedStyle(root).getPropertyValue('--font-size-6xl'))
		};
	});
}

test('/scenes/ 는 장면을 그 세대의 기본 테마로 그리고, 새 세대가 와도 새 세대의 기본 테마로 다시 그린다', async ({ page }) => {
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

	await page.goto('/scenes/');
	const items = page.getByTestId('scene-item');
	const shown = page.getByTestId('scene-player');
	await expect(shown).toHaveAttribute('data-mounted', 'pan-board');
	const first = await page.getByTestId('scene-list').getAttribute('data-generation');
	if (first === null || first === '') throw new Error('지금 세대를 읽지 못했다');
	const player = await playerFrame(page);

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

	await page.goto('/scenes/');
	const shown = page.getByTestId('scene-player');
	await expect(shown).toHaveAttribute('data-mounted', 'pan-board');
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
		const changed = css.replace(/--font-size-6xl:\s*[\d.]+px/, `--font-size-6xl: ${bigger}px`);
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
	return Number(await player.evaluate(() => Reflect.get(window, '__loads')));
}

test('플레이어 파일이 바뀐 세대가 오면 새 문서가 다 읽힐 때까지 load 를 보내지 않고, 새 문서에 한 번 보낸다', async ({ page }) => {
	// 플레이어 문서마다 받은 load 의 수와 마지막 probe 를 적는다
	await page.addInitScript(() => {
		if (window === window.top) return;
		Object.assign(window, { __loads: 0, __probe: null });
		addEventListener('message', (event) => {
			const data: unknown = event.data;
			if (typeof data !== 'object' || data === null) return;
			if (Reflect.get(data, 'type') === 'load') Object.assign(window, { __loads: Number(Reflect.get(window, '__loads')) + 1 });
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

	await page.goto('/scenes/');
	await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'pan-board');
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
	await expect.poll(() => unlessNavigating(() => player.evaluate(() => Number(Reflect.get(window, '__loads'))))).toBe(1);
	await expect(page.frameLocator('[data-testid="scene-player"]').locator('h2')).toHaveText(FIRST_TITLE);
	expect(await loadsAfterProbe(page, player)).toBe(1);
});

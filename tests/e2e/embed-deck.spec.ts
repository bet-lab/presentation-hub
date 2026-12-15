import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Frame, type Page, type Route } from '@playwright/test';
import { copyFixtureContent } from '../helpers/content.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 시험용 페이지(/test-pages/embed)가 덱의 거절, 새 플레이어 문서를 기다리는 동안, 덱을 열지 못한 세대를 어떻게 적는지.
// 시험용 내용(plain, with-font 테마)의 사본에 덱 셋을 더하고 그 사본으로 허브를 띄운다. empty 는 구간이 없어 플레이어가 거절하고,
// card 는 plain 테마로 그려지며, missing-theme 은 세대에 없는 테마를 골라 알림을 받고 마지막 시험이 그 덱 파일을 깨뜨린다.

/** 감시가 바뀐 내용으로 새 세대를 빌드해 화면에 알리기까지 기다리는 상한 */
const WATCH_WAIT = 45_000;

const segment = { id: 'card', scene: 'sample-card', sceneVersion: 1, seed: 1, props: { title: 'Energy 에너지' }, beats: [] };
const deckJson = (id: string, theme: string, segments: unknown[]): string =>
	`${JSON.stringify({ v: 1, id, title: `${id} 덱`, canvas: { w: 1280, h: 720 }, theme, segments }, null, 2)}\n`;

const DECKS: Record<string, string> = {
	empty: deckJson('empty', 'plain', []),
	card: deckJson('card', 'plain', [segment]),
	'missing-theme': deckJson('missing-theme', 'nowhere', [segment])
};

let hub: Hub;
let root: string;
let cleanup: () => Promise<void>;

test.beforeAll(async () => {
	const content = await copyFixtureContent();
	root = content.root;
	cleanup = content.cleanup;
	for (const [id, json] of Object.entries(DECKS)) {
		await mkdir(join(root, 'decks', id), { recursive: true });
		await writeFile(join(root, 'decks', id, 'deck.json'), json);
	}
	hub = await startHub({ content: root, env: { HUB_TEST_PAGES: '1' } });
});

test.afterAll(async () => {
	await hub?.close();
	await cleanup?.();
});

type Received = { decks: number; keys: number; themes: number };

/** 플레이어 문서마다 받은 deck·key·theme 의 수와 마지막 probe 를 적는다 */
async function record(page: Page): Promise<void> {
	await page.addInitScript(() => {
		if (window === window.top) return;
		const received = { decks: 0, keys: 0, themes: 0 };
		Object.assign(window, { __received: received, __probe: null });
		addEventListener('message', (event) => {
			const data: unknown = event.data;
			if (typeof data !== 'object' || data === null) return;
			const type: unknown = Reflect.get(data, 'type');
			if (type === 'deck') received.decks += 1;
			if (type === 'key') received.keys += 1;
			if (type === 'theme') received.themes += 1;
			if (type === 'probe') Object.assign(window, { __probe: Reflect.get(data, 'id') });
		});
	});
}

const stage = (page: Page) => page.locator('[data-slot="covered-frame-document"]');

async function playerFrame(page: Page): Promise<Frame> {
	const frame = await (await stage(page).elementHandle())?.contentFrame();
	if (frame === null || frame === undefined) throw new Error('플레이어 iframe 의 문서를 찾지 못했다');
	return frame;
}

/** 문서가 새 문서로 넘어가 읽을 문서가 없는 동안 markOf 가 돌려주는 값. 「아직」이므로 poll 이 다시 묻는다 */
const NAVIGATING = '새 문서로 넘어가는 중';

/**
 * 지금 플레이어 문서에 남긴 표시(__mark, 없으면 null). 읽는 사이 문서가 새 문서로 넘어가 evaluate 가 던지면 NAVIGATING 을 돌려주고,
 * 다른 오류는 그대로 던진다
 */
async function markOf(player: Frame): Promise<unknown> {
	try {
		return await player.evaluate(() => Reflect.get(window, '__mark') ?? null);
	} catch (error) {
		if (error instanceof Error && error.message.includes('Execution context was destroyed')) return NAVIGATING;
		throw error;
	}
}

/**
 * 지금 플레이어 문서가 받은 deck·key·theme 의 수. 허브 문서가 그 문서에 probe 를 보내고 그것이 닿을 때까지 기다린 뒤 읽는다.
 * 같은 창이 보낸 메시지는 보낸 차례로 닿으므로, 그 앞에 허브가 보낸 메시지는 모두 닿았다
 */
async function receivedAfterProbe(page: Page): Promise<Received> {
	const player = await playerFrame(page);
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
		document.querySelector<HTMLIFrameElement>('[data-slot="covered-frame-document"]')?.contentWindow?.postMessage({ type: 'probe', id }, location.origin);
	}, probe);
	await arrived;
	return player.evaluate(() => {
		const value: unknown = Reflect.get(window, '__received');
		const count = (key: string): number => (typeof value === 'object' && value !== null ? Number(Reflect.get(value, key)) : Number.NaN);
		return { decks: count('decks'), keys: count('keys'), themes: count('themes') };
	});
}

/** 메뉴에서 덱 테마를 고르고 메뉴를 닫는다(보냈는지는 가리지 않는다) */
async function chooseTheme(page: Page, theme: string): Promise<void> {
	await page.getByTestId('embed-menu').click();
	await page.getByRole('menuitemradio', { name: theme, exact: true }).click();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('menu')).toHaveCount(0);
}

/** 메뉴를 다시 열어 덱 테마 가운데 고른 것으로 보이는 이름이 theme 인지 보고 닫는다 */
async function expectShownTheme(page: Page, theme: string): Promise<void> {
	await page.getByTestId('embed-menu').click();
	await expect(page.getByRole('menuitemradio', { name: theme, exact: true })).toHaveAttribute('aria-checked', 'true');
	await page.keyboard.press('Escape');
	await expect(page.getByRole('menu')).toHaveCount(0);
}

/** 사람이 무대의 한가운데를 누르듯 그 점을 누른다 */
async function clickStage(page: Page): Promise<void> {
	const box = await stage(page).boundingBox();
	if (box === null) throw new Error('무대의 자리를 얻지 못했다');
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

test('플레이어가 거절한 덱(구간 없음)은 그리는 중을 보이지 않고 까닭을 적으며, 방향키와 테마를 보내지 않고 메뉴의 테마도 그대로다', async ({
	page
}) => {
	await record(page);
	await page.goto(`${hub.url}/test-pages/embed?deck=empty`);
	const failure = page.getByTestId('embed-failure');
	await expect(failure).toContainText('덱을 그리지 못했다');
	await expect(page.getByTestId('embed-stop')).toHaveCount(0);
	await expect(page.getByText('그리는 중')).toHaveCount(0);

	await clickStage(page);
	await page.keyboard.press('ArrowRight');
	await chooseTheme(page, 'with-font');
	expect(await receivedAfterProbe(page)).toEqual({ decks: 1, keys: 0, themes: 0 });
	await expectShownTheme(page, 'plain');
	await expect(failure).toContainText('덱을 그리지 못했다');
	await expect(page.getByTestId('embed-stop')).toHaveCount(0);
	await expect(page.getByText('그리는 중')).toHaveCount(0);
});

test('플레이어 파일이 바뀐 세대의 새 문서를 기다리는 동안 앞 문서에 입력을 보내지 않고, 새 문서가 다 읽히면 덱을 보내 다시 받는다', async ({
	page
}) => {
	await record(page);
	// /events 는 시험이 알릴 때까지 답을 미룬다. 알리면 build 알림 하나를 보내고 끝내며, EventSource 는 시험이 끝난 뒤에야 다시 붙는다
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

	await page.goto(`${hub.url}/test-pages/embed?deck=card`);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '0');
	const first = await page.getByTestId('embed-page').getAttribute('data-generation');
	if (first === null || first === '') throw new Error('지금 세대를 읽지 못했다');
	const player = await playerFrame(page);
	await player.evaluate(() => Object.assign(window, { __mark: 'first-document' }));
	expect(await receivedAfterProbe(page)).toEqual({ decks: 1, keys: 0, themes: 0 });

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
	await expect(page.getByTestId('embed-page')).toHaveAttribute('data-generation', renamed);
	await expect(stage(page)).toHaveAttribute('src', `/g/${renamed}/player.html`);
	await holding;

	// 새 문서의 응답을 붙잡아 둔 동안: 앞 문서가 그대로이고 방향키와 테마 고르기가 그 문서에 가지 않는다. 메뉴의 테마는 그대로이고
	// 화면은 그리는 중이다
	await clickStage(page);
	await page.keyboard.press('ArrowRight');
	await chooseTheme(page, 'with-font');
	expect(await player.evaluate(() => Reflect.get(window, '__mark'))).toBe('first-document');
	expect(await receivedAfterProbe(page)).toEqual({ decks: 1, keys: 0, themes: 0 });
	await expectShownTheme(page, 'plain');
	await expect(page.getByTestId('embed-stop')).toHaveText('그리는 중');

	// 풀면 새 문서가 덱을 한 번 받고 stop 이 온다. 그 뒤의 방향키와 테마는 새 문서가 받는다
	release();
	await expect.poll(() => markOf(player)).toBeNull();
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '0');
	await clickStage(page);
	await page.keyboard.press('ArrowRight');
	await chooseTheme(page, 'with-font');
	expect(await receivedAfterProbe(page)).toEqual({ decks: 1, keys: 1, themes: 1 });
	await expectShownTheme(page, 'with-font');
});

test('새 세대에서 서버가 덱을 열지 못하면 덱 오류를 보이고 앞 덱의 자리·알림을 남기지 않는다', async ({ page }) => {
	await page.goto(`${hub.url}/test-pages/embed?deck=missing-theme`);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '0');
	await expect(page.getByTestId('embed-notice')).toHaveAttribute('data-kind', 'theme-unavailable');
	const first = await page.getByTestId('embed-page').getAttribute('data-generation');
	if (first === null || first === '') throw new Error('지금 세대를 읽지 못했다');

	// 덱 파일을 깨뜨리고 테마 CSS 를 고쳐 새 세대를 빌드하게 한다
	await writeFile(join(root, 'decks', 'missing-theme', 'deck.json'), '{\n');
	await appendFile(join(root, 'themes', 'plain', 'theme.css'), '\n/* 새 세대 */\n');
	await expect(page.getByTestId('embed-page')).not.toHaveAttribute('data-generation', first, { timeout: WATCH_WAIT });

	await expect(page.getByTestId('embed-deck-errors')).toBeVisible();
	await expect(page.getByTestId('embed-stop')).toHaveCount(0);
	await expect(page.getByTestId('embed-notice')).toHaveCount(0);
	await expect(page.getByTestId('embed-failure')).toHaveCount(0);
});

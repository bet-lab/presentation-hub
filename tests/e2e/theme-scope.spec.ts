import { cp, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Frame, type Page, type Request, type Route } from '@playwright/test';
import { THEME_CONTRACT } from '../../src/scene-kit/core.ts';
import { tempDir } from '../helpers/build.ts';
import { copyFixtureContent } from '../helpers/content.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 플레이어 문서 안 테마의 범위. 시험용 내용(plain, with-font 테마)의 사본에 덱 넷과 검사에 걸리는 테마 하나(hub-token)를 더하고
// 그 사본으로 허브를 띄운다. 시험용 페이지(/test-pages/embed)가 덱을 펴고, 플레이어의 답(stop 등)을 허브 문서에서 적는다.

const REJECTED = fileURLToPath(new URL('../fixtures/themes-rejected/hub-token/', import.meta.url));
const TOKENS = fileURLToPath(new URL('../../src/hub-ui/styles/tokens.css', import.meta.url));

const deckJson = (id: string, theme: string): string =>
	`${JSON.stringify(
		{
			v: 1,
			id,
			title: `${id} 덱`,
			canvas: { w: 1280, h: 720 },
			theme,
			segments: [{ id: 'card', scene: 'sample-card', sceneVersion: 1, seed: 1, props: { title: 'Energy 에너지' }, beats: [] }]
		},
		null,
		2
	)}\n`;

const DECKS: Record<string, string> = {
	plain: 'plain',
	'with-font': 'with-font',
	rejected: 'hub-token',
	missing: 'nowhere',
	swap: 'swap'
};

/** swap 테마는 plain 에 뿌리 선언 하나를 더한 것이다. 마지막 시험이 이 선언을 지워 새 세대를 만든다 */
const SWAP_DECLARATION = '\tletter-spacing: 7px;\n';
/** 감시가 바뀐 테마로 새 세대를 빌드해 화면에 알리기까지 기다리는 상한 */
const WATCH_WAIT = 45_000;

let hub: Hub;
let root: string;
let cleanup: () => Promise<void>;

test.beforeAll(async () => {
	const content = await copyFixtureContent();
	root = content.root;
	cleanup = content.cleanup;
	for (const [id, theme] of Object.entries(DECKS)) {
		await mkdir(join(root, 'decks', id), { recursive: true });
		await writeFile(join(root, 'decks', id, 'deck.json'), deckJson(id, theme));
	}
	await cp(REJECTED, join(root, 'themes', 'hub-token'), { recursive: true });
	const plain = await readFile(join(root, 'themes', 'plain', 'theme.css'), 'utf8');
	const swap = plain.replace('[data-theme="plain"] {\n', `[data-theme="swap"] {\n${SWAP_DECLARATION}`);
	if (swap === plain) throw new Error('plain 테마의 뿌리 규칙을 찾지 못했다');
	await mkdir(join(root, 'themes', 'swap'), { recursive: true });
	await writeFile(join(root, 'themes', 'swap', 'theme.css'), swap);
	hub = await startHub({ content: root, env: { HUB_TEST_PAGES: '1' } });
});

test.afterAll(async () => {
	await hub?.close();
	await cleanup?.();
});

type Reply = { type: string; seq: number; t: number; theme?: string; fonts?: string[] };

/** 허브 문서가 플레이어에게서 받은 답과, 플레이어 문서가 deck 을 받은 때(Date.now)를 적는다 */
async function record(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const replies: unknown[] = [];
		const decks: number[] = [];
		Object.assign(window, { __replies: replies, __decks: decks });
		addEventListener('message', (event) => {
			const data: unknown = event.data;
			if (typeof data !== 'object' || data === null) return;
			const type: unknown = Reflect.get(data, 'type');
			if (window === window.top && event.source !== window) replies.push({ ...data, t: Date.now() });
			if (window !== window.top && type === 'deck') decks.push(Date.now());
		});
	});
}

const replies = (page: Page): Promise<Reply[]> =>
	page.evaluate(() => {
		const value: unknown = Reflect.get(window, '__replies');
		return Array.isArray(value) ? value : [];
	});
const stopCount = async (page: Page): Promise<number> => (await replies(page)).filter((r) => r.type === 'stop').length;

async function openDeck(page: Page, deck: string): Promise<Frame> {
	await page.goto(`${hub.url}/test-pages/embed?deck=${deck}`);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '0');
	const frame = await (await page.locator('[data-slot="covered-frame-document"]').elementHandle())?.contentFrame();
	if (frame === null || frame === undefined) throw new Error('플레이어 iframe 의 문서를 찾지 못했다');
	return frame;
}

/** 메뉴에서 덱 테마를 고르고, 그 자리를 다시 그린 stop 이 올 때까지 기다린다 */
async function chooseTheme(page: Page, theme: string): Promise<void> {
	const before = await stopCount(page);
	await page.getByTestId('embed-menu').click();
	await page.getByRole('menuitemradio', { name: theme }).click();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('menu')).toHaveCount(0);
	await expect.poll(() => stopCount(page)).toBeGreaterThan(before);
}

/** 테마 CSS 의 계약 변수 값(뿌리 규칙에 적힌 그대로) */
async function contractOf(theme: string): Promise<Record<string, string>> {
	const css = await readFile(join(root, 'themes', theme, 'theme.css'), 'utf8');
	const found = Object.fromEntries([...css.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim().replace(/\s+/g, ' ')]));
	return Object.fromEntries(THEME_CONTRACT.map((name) => [name, found[name] ?? '']));
}

/** 테마 뿌리(.ph-theme)의 계약 변수 계산 값 */
const contractSeen = (frame: Frame): Promise<Record<string, string>> =>
	frame.evaluate((names) => {
		const el = document.querySelector('.ph-theme');
		if (el === null) return {};
		const style = getComputedStyle(el);
		return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name).trim().replace(/\s+/g, ' ')]));
	}, [...THEME_CONTRACT]);

test('두 테마를 함께 실은 플레이어에서 덱의 테마를 바꿔도 THEME_CONTRACT 변수의 계산 값이 그 테마의 것이다', async ({ page }) => {
	await record(page);
	const frame = await openDeck(page, 'plain');
	const plain = await contractOf('plain');
	const withFont = await contractOf('with-font');
	expect(THEME_CONTRACT).toHaveLength(120);
	expect(Object.values(plain).filter((v) => v === '')).toEqual([]);
	expect(await contractSeen(frame)).toEqual(plain);

	await chooseTheme(page, 'with-font');
	await expect(frame.locator('.ph-theme')).toHaveAttribute('data-theme', 'with-font');
	// 두 테마의 스타일시트가 함께 실려 있다
	await expect(frame.locator('link[data-theme-style]')).toHaveCount(2);
	expect(await contractSeen(frame)).toEqual(withFont);

	await chooseTheme(page, 'plain');
	await expect(frame.locator('.ph-theme')).toHaveAttribute('data-theme', 'plain');
	await expect(frame.locator('link[data-theme-style]')).toHaveCount(2);
	expect(await contractSeen(frame)).toEqual(plain);
});

test('문서 뿌리의 허브 토큰을 눈에 띄는 값으로 바꿔도 무대 요소의 계산 값이 그대로다', async ({ page }) => {
	const frame = await openDeck(page, 'with-font');
	const tokens = [...(await readFile(TOKENS, 'utf8')).matchAll(/(--[\w-]+):/g)].map((m) => m[1]);
	expect(tokens.length).toBeGreaterThan(20);
	const read = (): Promise<Record<string, string>> =>
		frame.evaluate((names) => {
			const out: Record<string, string> = {};
			for (const selector of ['.ph-theme', '.ph-theme h2']) {
				const el = document.querySelector(selector);
				if (el === null) continue;
				const style = getComputedStyle(el);
				for (const name of [...names, 'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'line-height']) {
					out[`${selector} ${name}`] = style.getPropertyValue(name);
				}
			}
			return out;
		}, [...THEME_CONTRACT]);
	const before = await read();
	expect(Object.keys(before)).toHaveLength(2 * (THEME_CONTRACT.length + 6));

	await frame.evaluate((names) => {
		const loud = 'rgb(255, 0, 255)';
		document.documentElement.classList.add('dark');
		for (const el of [document.documentElement, document.body]) {
			for (const name of names) el.style.setProperty(name, loud);
			el.style.setProperty('color', loud);
			el.style.setProperty('font-family', 'monospace');
		}
	}, tokens);
	expect(await read()).toEqual(before);
});

test('검사에 걸렸거나 세대에 없는 테마를 고른 덱은 default 로 그리고 theme-unavailable 을 알린다', async ({ page }) => {
	await record(page);
	for (const [deck, theme] of [
		['rejected', 'hub-token'],
		['missing', 'nowhere']
	] as const) {
		const frame = await openDeck(page, deck);
		await expect(frame.locator('.ph-theme')).toHaveAttribute('data-theme', 'default');
		await expect(page.getByTestId('embed-notice')).toHaveAttribute('data-kind', 'theme-unavailable');
		await expect(page.getByTestId('embed-notice')).toContainText(theme);
		const got = (await replies(page)).filter((r) => r.type === 'theme-unavailable');
		expect(got.map((r) => r.theme)).toEqual([theme]);
	}

	// 테마 검사의 거절은 브라우저가 붙자마자 받는 빌드 알림(/events) 하나에 실린다
	const errors = await page.evaluate(
		() =>
			new Promise<unknown>((resolve, reject) => {
				const events = new EventSource('/events');
				events.addEventListener('build', (event) => {
					events.close();
					resolve(JSON.parse(event.data));
				});
				events.addEventListener('error', () => {
					events.close();
					reject(new Error('/events 에 붙지 못했다'));
				});
			})
	);
	expect(errors).toMatchObject({ ok: true });
	const themeErrors: unknown = typeof errors === 'object' && errors !== null ? Reflect.get(errors, 'themeErrors') : null;
	// 거절된 테마는 hub-token 하나다(그 테마가 어긴 규칙은 여럿일 수 있다). 세대에 없는 테마(nowhere)는 테마 검사가 보지 않는다
	const rejected = Array.isArray(themeErrors) ? new Set(themeErrors.map((e) => String(Reflect.get(e, 'theme')))) : null;
	expect(rejected === null ? null : [...rejected]).toEqual(['hub-token']);
});

// ---------- 글꼴 ----------

const FONT_TIMEOUT_MS = 1000;
/** 세대(/g/) 안의 테마 글꼴 파일. 허브 화면의 Pretendard 는 /_app/ 아래라 걸리지 않는다 */
const isThemeFont = (url: URL): boolean => url.pathname.startsWith('/g/') && url.pathname.endsWith('.woff2');

/** 플레이어 문서에 부트 값(#ph-boot)을 넣어 글꼴 한도를 줄인다 */
async function shortFontTimeout(page: Page): Promise<void> {
	await page.route('**/player.html', async (route) => {
		const response = await route.fetch();
		const boot = `<script type="application/json" id="ph-boot">${JSON.stringify({ mode: 'embed', fontTimeoutMs: FONT_TIMEOUT_MS })}</script>`;
		await route.fulfill({ response, body: (await response.text()).replace('</head>', `${boot}</head>`) });
	});
}

/** 그 주소의 요청이 끝나면(응답을 다 받았거나 실패했다) 'finished' 나 실패의 글로 끝난다 */
const requestEnd = (page: Page, url: string): Promise<string> =>
	new Promise((resolve) => {
		const finished = (request: Request): void => {
			if (request.url() !== url) return;
			off();
			resolve('finished');
		};
		const failed = (request: Request): void => {
			if (request.url() !== url) return;
			off();
			resolve(`failed: ${request.failure()?.errorText ?? ''}`);
		};
		const off = (): void => {
			page.off('requestfinished', finished);
			page.off('requestfailed', failed);
		};
		page.on('requestfinished', finished);
		page.on('requestfailed', failed);
	});

/** 무대 글자를 그 테마의 글꼴로 그린 폭과, 글꼴 가족을 fallback 하나로 바꿔 그린 폭 */
const widths = (frame: Frame, fallback: string): Promise<{ stage: number; fallback: number }> =>
	frame.evaluate((family) => {
		const h2 = document.querySelector('.ph-theme h2');
		if (h2 === null) return { stage: NaN, fallback: NaN };
		const probe = (fontFamily: string | null): number => {
			const span = document.createElement('span');
			span.textContent = h2.textContent;
			if (fontFamily !== null) span.style.fontFamily = fontFamily;
			h2.append(span);
			const width = span.getBoundingClientRect().width;
			span.remove();
			return width;
		};
		return { stage: probe(null), fallback: probe(family) };
	}, fallback);

/** 첫 deck 을 받은 때부터 그 덱의 첫 stop 까지(ms) */
async function readyTime(page: Page, frame: Frame): Promise<number> {
	const deckAt = await frame.evaluate(() => {
		const value: unknown = Reflect.get(window, '__decks');
		return Array.isArray(value) && typeof value[0] === 'number' ? value[0] : NaN;
	});
	const stop = (await replies(page)).find((r) => r.type === 'stop');
	return (stop?.t ?? NaN) - deckAt;
}

test('글꼴 파일이 오지 않거나 늦게 와도 준비됨이 시간 한도 안에 끝난다', async ({ page }) => {
	await record(page);
	await shortFontTimeout(page);
	for (const kind of ['never', 'late'] as const) {
		// 글꼴 요청을 붙잡아 둔다. late 는 준비됨(stop)을 본 뒤에 내주고, never 는 시험이 끝날 때까지 내주지 않는다
		const held: Route[] = [];
		await page.route(isThemeFont, (route) => {
			held.push(route);
		});
		try {
			await page.evaluate(() => {
				const value: unknown = Reflect.get(window, '__replies');
				if (Array.isArray(value)) value.splice(0);
			});
			const frame = await openDeck(page, 'with-font');
			expect(held.length, kind).toBeGreaterThan(0);
			const elapsed = await readyTime(page, frame);
			expect(elapsed, kind).toBeGreaterThanOrEqual(FONT_TIMEOUT_MS - 50);
			expect(elapsed, kind).toBeLessThan(FONT_TIMEOUT_MS + 2000);
			expect((await replies(page)).map((r) => r.type).slice(0, 2), kind).toEqual(['font-unavailable', 'stop']);
			if (kind === 'late') {
				// 한도 뒤에 온 글꼴은 stop 뒤의 화면을 바꾸지 않는다. 붙잡은 응답을 내주고 그 응답이 다 온 뒤에 견준다
				const before = { width: await widths(frame, 'sans-serif'), replies: (await replies(page)).length };
				expect(before.width.stage).toBe(before.width.fallback);
				const ended = held.map((route) => requestEnd(page, route.request().url()));
				for (const route of held.splice(0)) await route.fallback();
				expect(await Promise.all(ended), kind).toEqual(ended.map(() => 'finished'));
				// 문서의 글꼴 목록에 받는 중인 글꼴이 남지 않았다(늦게 온 글꼴이 목록에 있으면 그것을 다 받은 뒤다)
				await frame.evaluate(() => document.fonts.ready.then(() => undefined));
				expect(await widths(frame, 'sans-serif'), kind).toEqual(before.width);
				expect((await replies(page)).length, kind).toBe(before.replies);
				await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '0');
			}
		} finally {
			await page.unroute(isThemeFont);
			for (const route of held.splice(0)) await route.abort().catch(() => {});
		}
	}
});

test('글꼴 파일이 오지 않으면 그 테마의 다음 글꼴 가족으로 그리고 font-unavailable 을 알린다', async ({ page }) => {
	await record(page);
	await shortFontTimeout(page);
	await page.route(isThemeFont, (route) => route.abort('failed'));
	const frame = await openDeck(page, 'with-font');
	await expect(page.getByTestId('embed-notice')).toHaveAttribute('data-kind', 'font-unavailable');
	const notice = (await replies(page)).find((r) => r.type === 'font-unavailable');
	expect(notice?.theme).toBe('with-font');
	expect(notice?.fonts?.every((url) => url.endsWith('.woff2'))).toBe(true);
	// with-font 의 글꼴 가족은 with-font__pretendard, sans-serif 다. 받지 못한 글꼴 대신 sans-serif 로 그린다
	const seen = await widths(frame, 'sans-serif');
	expect(seen.stage).toBeGreaterThan(0);
	expect(seen.stage).toBe(seen.fallback);
});

test('with-font 테마의 글꼴이 실제로 받아져 무대 글자에 걸린다', async ({ page }) => {
	await record(page);
	const fonts: string[] = [];
	page.on('response', (response) => {
		if (isThemeFont(new URL(response.url())) && response.ok()) fonts.push(response.url());
	});
	const frame = await openDeck(page, 'with-font');
	expect(fonts.length).toBeGreaterThan(0);
	expect((await replies(page)).filter((r) => r.type === 'font-unavailable')).toEqual([]);
	const status = await frame.evaluate(() => [...document.fonts].filter((f) => f.family.includes('with-font__pretendard')).map((f) => f.status));
	expect(status.length).toBeGreaterThan(0);
	expect(status.every((s) => s === 'loaded')).toBe(true);
	// 받은 글꼴로 그린 무대 글자는 다음 글꼴 가족(sans-serif)으로 그린 것과 폭이 다르다
	const seen = await widths(frame, 'sans-serif');
	expect(seen.stage).toBeGreaterThan(0);
	expect(seen.stage).not.toBe(seen.fallback);
});

// ---------- 테마를 고친 새 세대 ----------

test('같은 플레이어 문서에 테마를 고친 새 세대가 오면 지운 선언이 무대에서 사라지고 그 테마의 스타일은 하나다', async ({ page }) => {
	await record(page);
	const frame = await openDeck(page, 'swap');
	const first = await page.getByTestId('embed-page').getAttribute('data-generation');
	if (first === null || first === '') throw new Error('지금 세대를 읽지 못했다');
	await frame.evaluate(() => Object.assign(window, { __mark: 'first-document' }));
	const spacing = (): Promise<string> =>
		frame.evaluate(() => {
			const el = document.querySelector('.ph-theme');
			return el === null ? '' : getComputedStyle(el).letterSpacing;
		});
	expect(await spacing()).toBe('7px');
	const stopsBefore = await stopCount(page);

	// 테마 파일의 선언 하나를 지운다. 플레이어 파일은 그대로라 허브는 문서를 두고 새 세대의 덱만 다시 보낸다. 고친 파일은 감시 밖
	// (같은 파일 시스템의 이 시험만의 임시 폴더)에서 다 쓴 뒤 rename 으로 바꿔 넣는다. 그래서 감시가 쓰는 도중의 파일로 세대를 만들지 않는다
	const file = join(root, 'themes', 'swap', 'theme.css');
	const css = await readFile(file, 'utf8');
	expect(css).toContain(SWAP_DECLARATION);
	const staged = await tempDir('ph-theme-scope-staged-');
	try {
		await writeFile(join(staged.dir, 'theme.css'), css.replace(SWAP_DECLARATION, ''));
		await rename(join(staged.dir, 'theme.css'), file);
	} finally {
		await staged.cleanup();
	}
	await expect(page.getByTestId('embed-page')).not.toHaveAttribute('data-generation', first, { timeout: WATCH_WAIT });
	const second = await page.getByTestId('embed-page').getAttribute('data-generation');
	await expect.poll(() => stopCount(page)).toBeGreaterThan(stopsBefore);

	expect(await frame.evaluate(() => Reflect.get(window, '__mark'))).toBe('first-document');
	expect(await spacing()).toBe('normal');
	const links = frame.locator('link[data-theme-style="swap"]');
	await expect(links).toHaveCount(1);
	expect(await links.getAttribute('href')).toContain(`/g/${second}/`);
});

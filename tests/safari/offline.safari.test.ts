import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, test, type TestContext } from 'vitest';
import { bakeProbe, type BakedProbe } from '../helpers/bake-probe.ts';
import { PROBE_IMAGE, PROBE_VIDEO } from '../helpers/media.ts';
import { PROBE_FORMS, isObserved, type ProbeForm } from '../helpers/probe-forms.ts';
import {
	captureColorSpace,
	channelDistance,
	classifyScreen,
	sampleScreenRgb,
	screenColorRgb,
	type Rgb,
	type ScreenColor,
	type ScreenRect,
	TEXTURE_LIMIT,
	VIDEO_LIMIT
} from './screen-color.ts';
import { serveStatic, type StaticServer } from './static-server.ts';
import { cleanupAll } from './cleanup.ts';
import { WebDriver } from './webdriver.ts';

// 오프라인 발표의 최소판을 실제 Safari 에서 safaridriver(W3C WebDriver)로 본다. tests/e2e/offline.spec.ts 의 시험 가운데
// 키 넘김, 영상 탐색, 텍스처 색, 발표자 창 열기와 다시 잇기를 같은 표식(data-testid)으로 돈다. 굽는 꼴 셋을 따로 굽고
// 따로 된 시험으로 돈다. 한 꼴이 실패해도 나머지 꼴이 돈다. 정리는 하나가 실패해도 나머지를 모두 한다.
//
// 자동화된 Safari 는 file:// 문서를 열지 않는다. 그래서 구운 폴더를 127.0.0.1 정적 서버로 연다. file:// 로 여는 것과
// 네트워크를 끈 채 여는 것은 docs/checks/safari-manual.md 의 손 점검이 맡는다. safaridriver 가 없거나 자동화가 꺼져
// 있거나 쓰던 Safari 가 떠 있으면 건너뛰지 않고 까닭을 적어 실패한다.

/** 정지 자리 n 에서 영상은 n 초로 탐색한다. 시험 영상의 0·1·2 초 색이다 */
const STOP_COLORS: readonly ScreenColor[] = ['red', 'green', 'blue'];

// 문서가 뜨기까지, 발표자 보기가 끊긴 것을 알아채고(조용함 3 초) 다시 제안하기까지(1 초마다) 넉넉히 잡는다
const OPEN_WAIT = { timeout: 15_000, interval: 100 };
const LINK_WAIT = { timeout: 10_000, interval: 50 };
const STATE_WAIT = { timeout: 5_000, interval: 100 };
// 영상 색이 그 정지 자리의 색이 되기를 기다리는 시간(tests/e2e/offline.spec.ts 와 같다)
const COLOR_WAIT = { timeout: 5_000, interval: 200 };
// 발표 화면 창. 논리 캔버스(1280×720)가 다 보이는 크기로 화면 왼쪽에 둔다. 발표자 창은 그 오른쪽에 둔다
const STAGE_WINDOW = { x: 0, y: 30, width: 1320, height: 860 };
const PRESENTER_WINDOW = { x: 1330, y: 30, width: 400, height: 500 };

type Opened = { driver: WebDriver; main: string; url: string };

// 파일 전체가 나눠 쓰는 것은 드라이버(Safari 세션) 하나뿐이다. 꼴마다 굽고 내주는 것은 그 꼴의 describe 훅이 맡는다.
// 그래서 관문(--tagsFilter '!observe')은 관찰 꼴을 굽지 않고, 한 꼴의 굽기가 실패해도 다른 꼴의 시험이 돈다.
let driver: WebDriver | null = null;
let main = '';
let startError: unknown = null;
// 잰 색. 가른 이름마다 sRGB 로 옮긴 값을 모아 끝에 범위와 기준색에서 가장 먼 채널 차를 알린다
const measured = new Map<ScreenColor, Rgb[]>();
const spaces = new Set<string>();
// 발표자 창을 연 길(꼴마다)
const openedBy: string[] = [];

beforeAll(async () => {
	try {
		driver = await WebDriver.start();
	} catch (error) {
		// 시험마다 이 까닭으로 실패한다. 건너뛰지 않는다
		startError = error;
		return;
	}
	try {
		main = await driver.handle();
		await driver.setWindowRect(STAGE_WINDOW);
		const caps = driver.capabilities();
		console.info(
			`Safari ${String(caps.browserVersion)}, ${String(caps.platformName)} ${String(caps['safari:platformVersion'] ?? '')}`
		);
	} catch (error) {
		// 세션은 열렸다. 드라이버는 끝의 정리가 내리도록 두고, 시험은 이 까닭으로 실패한다
		startError = error;
	}
});

afterAll(async () => {
	const d = driver;
	driver = null;
	// 요약을 찍지 못해도 세션과 프로세스 정리는 한다
	await cleanupAll([() => console.info(measuredSummary()), () => d?.quit()]);
});

function opened(url: string): Opened {
	if (startError !== null || driver === null)
		throw new Error(`실제 Safari 세션을 쓸 수 없다: ${startError instanceof Error ? startError.message : String(startError)}`, {
			cause: startError
		});
	return { driver, main, url };
}

// ---- 페이지 안을 읽는 도구 ----

const text = async (d: WebDriver, testid: string): Promise<string | null> => {
	const value = await d.execute(
		'const e = document.querySelector(`[data-testid="${arguments[0]}"]`); return e ? e.textContent : null',
		testid
	);
	return typeof value === 'string' ? value : null;
};

const visible = async (d: WebDriver, testid: string): Promise<boolean> =>
	(await d.execute(
		'const e = document.querySelector(`[data-testid="${arguments[0]}"]`); return !!e && !e.hidden && e.getClientRects().length > 0',
		testid
	)) === true;

const num = (v: unknown): number => (typeof v === 'number' ? v : Number.NaN);

// 발표자 보기의 연결 상태가 바뀔 때마다 그 글을 적는다. 같은 글이 이어지면 한 번만 적는다
const WATCH_LINK = `const e = document.querySelector('[data-testid="link"]');
	window.__linkSeen = [];
	new MutationObserver(() => {
		const t = e.textContent;
		if (window.__linkSeen.at(-1) !== t) window.__linkSeen.push(t);
	}).observe(e, { childList: true, characterData: true, subtree: true });`;

const linkSeen = async (d: WebDriver): Promise<unknown> => d.execute('return window.__linkSeen');

/** 요소의 화면 사각형을 캡처의 픽셀로 바꾼다. 캡처는 기기 배율(devicePixelRatio)대로 찍힌다 */
async function rectOf(d: WebDriver, testid: string, png: Buffer): Promise<ScreenRect> {
	const r = await d.execute(
		'const e = document.querySelector(`[data-testid="${arguments[0]}"]`); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth }',
		testid
	);
	if (typeof r !== 'object' || r === null || !('vw' in r)) throw new Error(`${testid} 가 화면에 없다`);
	const get = (k: string): number => num(k in r ? Reflect.get(r, k) : undefined);
	const scale = PNG.sync.read(png).width / get('vw');
	return { x: get('x') * scale, y: get('y') * scale, w: get('w') * scale, h: get('h') * scale };
}

/** 캡처의 사각형을 sRGB 로 옮겨 재고 시험 색으로 가른다. 잰 값은 기록에 모은다 */
function screenColor(png: Buffer, rect: ScreenRect, limit: number): ScreenColor {
	spaces.add(captureColorSpace(png));
	const rgb = sampleScreenRgb(png, rect);
	const name = classifyScreen(rgb, limit);
	const list = measured.get(name) ?? [];
	list.push(rgb);
	measured.set(name, list);
	return name;
}

function measuredSummary(): string {
	const lines = [`발표자 창을 연 길: ${openedBy.join(', ') || '없음'}`, `캡처의 색 공간: ${[...spaces].join(', ') || '없음'}`];
	for (const [name, list] of measured) {
		const range = [0, 1, 2].map((k) => {
			const v = list.map((rgb) => rgb[k] ?? 0);
			return `${Math.min(...v)}–${Math.max(...v)}`;
		});
		const far = name === 'other' ? '' : `, 기준색에서 가장 먼 채널 차 ${Math.max(...list.map((rgb) => channelDistance(rgb, screenColorRgb(name))))}`;
		lines.push(`${name}: ${list.length} 번, sRGB (${range.join(', ')})${far}`);
	}
	return lines.join('\n');
}

/** 영상 요소 가운데 3 분의 1 의 색 */
async function videoColor(d: WebDriver): Promise<ScreenColor> {
	const png = await d.screenshot();
	const r = await rectOf(d, 'video', png);
	return screenColor(png, { x: r.x + r.w / 3, y: r.y + r.h / 3, w: r.w / 3, h: r.h / 3 }, VIDEO_LIMIT);
}

/** WebGL 캔버스의 네 칸. 칸마다 가운데 절반을 본다 */
async function textureColors(d: WebDriver): Promise<Record<'tl' | 'tr' | 'bl' | 'br', ScreenColor>> {
	const png = await d.screenshot();
	const r = await rectOf(d, 'texture', png);
	const cell = (col: number, row: number): ScreenColor =>
		screenColor(
			png,
			{
				x: r.x + (r.w / 2) * col + r.w / 8,
				y: r.y + (r.h / 2) * row + r.h / 8,
				w: r.w / 4,
				h: r.h / 4
			},
			TEXTURE_LIMIT
		);
	return { tl: cell(0, 0), tr: cell(1, 0), bl: cell(0, 1), br: cell(1, 1) };
}

/** 발표 화면을 해시 없이 새로 열고 장면이 첫 자리를 다 그릴 때까지 기다린다 */
async function openStage(o: Opened): Promise<void> {
	await o.driver.switchTo(o.main);
	await o.driver.navigate(o.url);
	await expect.poll(() => text(o.driver, 'video-time'), OPEN_WAIT).toBe('0.0');
}

/** 정지 자리 at 에서 표식과 영상이 그 자리의 것이 되기를 기다린다 */
async function expectStop(d: WebDriver, at: number): Promise<void> {
	await expect.poll(() => text(d, 'at'), STATE_WAIT).toBe(String(at));
	await expect.poll(() => text(d, 'video-time'), STATE_WAIT).toBe(`${at}.0`);
	await expect.poll(() => videoColor(d), COLOR_WAIT).toBe(STOP_COLORS[at]);
}

/** 새로 생긴 창을 3 초까지 기다린다. 없으면 null */
async function newHandle(d: WebDriver, before: readonly string[]): Promise<string | null> {
	const until = Date.now() + 3_000;
	while (Date.now() < until) {
		const fresh = (await d.handles()).filter((h) => !before.includes(h));
		if (fresh[0] !== undefined) return fresh[0];
		await new Promise((r) => setTimeout(r, 100));
	}
	return null;
}

/**
 * 발표 화면에서 P 를 눌러 발표자 창을 열고 연결될 때까지 기다린다. 팝업이 막히면 '발표자 보기 열기' 버튼을 누른다.
 * 그것도 사용자 입력으로 여는 실제 경로다. 어느 길로 열었는지 적는다.
 */
async function openPresenter(o: Opened, form: ProbeForm, ctx: TestContext): Promise<string> {
	const d = o.driver;
	await d.switchTo(o.main);
	const before = await d.handles();
	await d.keys('KeyP');
	let view = await newHandle(d, before);
	if (view === null) {
		await expect.poll(() => visible(d, 'open-presenter'), STATE_WAIT).toBe(true);
		await d.click('[data-testid="open-presenter"]');
		view = await newHandle(d, before);
		await ctx.annotate('P 의 팝업이 막혀 발표자 보기 열기 버튼으로 열었다');
		openedBy.push(`${form.name} 버튼`);
	} else openedBy.push(`${form.name} P`);
	if (view === null) throw new Error('발표자 창이 뜨지 않았다');
	await d.switchTo(view);
	await d.setWindowRect(PRESENTER_WINDOW);
	await expect.poll(() => text(d, 'link'), LINK_WAIT).toBe('연결됨');
	return view;
}

async function closePresenter(o: Opened, view: string | null): Promise<void> {
	if (view !== null && (await o.driver.handles()).includes(view)) {
		await o.driver.switchTo(view);
		await o.driver.closeWindow();
	}
	await o.driver.switchTo(o.main);
}

for (const form of PROBE_FORMS) {
	// 굽기의 기본값이 아닌 inline 꼴은 관찰 시험이다. 관문(--tagsFilter '!observe')에서 빠진다
	describe(form.name, { tags: isObserved(form) ? ['observe'] : [] }, () => {
		let probe: BakedProbe | null = null;
		let server: StaticServer | null = null;

		beforeAll(async () => {
			probe = await bakeProbe({
				...form.options,
				scene: 'probe-media',
				props: { clip: PROBE_VIDEO, texture: PROBE_IMAGE }
			});
			server = await serveStatic(probe.dir);
			console.info(`${form.name}: 구워 ${server.origin} 로 낸다`);
		});

		afterAll(async () => {
			const s = server;
			const p = probe;
			server = null;
			probe = null;
			// 서버를 닫지 못해도 구운 폴더는 지운다
			await cleanupAll([() => s?.close(), () => p?.cleanup()]);
		});

		const ready = (): Opened => {
			if (server === null) throw new Error(`${form.name} 를 굽거나 내주지 못했다`);
			return opened(`${server.origin}/index.html`);
		};

		test('→·Space·← 로 at 이 움직이고, 정지 자리마다 video-time 과 영상 가운데의 색이 그 자리의 것이다', async () => {
			const o = ready();
			await openStage(o);
			await expectStop(o.driver, 0);
			await o.driver.keys('ArrowRight');
			await expectStop(o.driver, 1);
			await o.driver.keys('Space');
			await expectStop(o.driver, 2);
			await o.driver.keys('ArrowLeft');
			await expectStop(o.driver, 1);
			await o.driver.keys('ArrowLeft');
			await expectStop(o.driver, 0);
		});

		test('texture 의 네 칸 색이 시험 PNG 와 같다', async () => {
			const o = ready();
			await openStage(o);
			await expect
				.poll(() => textureColors(o.driver), COLOR_WAIT)
				.toEqual({ tl: 'magenta', tr: 'cyan', bl: 'yellow', br: 'orange' });
		});

		test('P 로 발표자 창이 뜨고 연결되며, 발표자 창에서 → 를 누르면 두 창의 at 이 함께 오른다', async (ctx) => {
			const o = ready();
			const d = o.driver;
			await openStage(o);
			let view: string | null = null;
			try {
				view = await openPresenter(o, form, ctx);
				await expect.poll(() => text(d, 'at'), STATE_WAIT).toBe('0');
				await d.keys('ArrowRight');
				await expect.poll(() => text(d, 'at'), STATE_WAIT).toBe('1');
				await d.switchTo(o.main);
				await expectStop(d, 1);
				// 발표 화면에서 넘겨도 발표자 보기가 따라온다
				await d.keys('ArrowRight');
				await expectStop(d, 2);
				await d.switchTo(view);
				await expect.poll(() => text(d, 'at'), STATE_WAIT).toBe('2');
			} finally {
				await closePresenter(o, view);
			}
		});

		test('두 창을 저마다 다시 불러와도 다시 이어지고, 영상이 같은 정지 자리의 색을 그린다', async (ctx) => {
			const o = ready();
			const d = o.driver;
			await openStage(o);
			await d.keys('ArrowRight');
			await expectStop(d, 1);
			let view: string | null = null;
			try {
				view = await openPresenter(o, form, ctx);
				await expect.poll(() => text(d, 'at'), STATE_WAIT).toBe('1');

				// 발표 화면을 다시 불러오면 주소 해시의 자리로 선다. 닫힌 포트는 상대에게 알리지 않으므로, 발표자 보기는 조용함
				// 시간 뒤 끊긴 것을 알고 다시 제안한다. 끊긴 동안은 짧아 WebDriver 로 되풀이해 읽으면 놓칠 수 있으므로, 발표자
				// 보기가 그린 연결 상태를 차례로 적어 두고 그 기록을 본다. blob URL 은 창마다 다시 만든다
				await d.execute(WATCH_LINK);
				await d.switchTo(o.main);
				await d.refresh();
				await expectStop(d, 1);
				await d.switchTo(view);
				await expect.poll(() => linkSeen(d), LINK_WAIT).toEqual(['기다리는 중', '연결됨']);
				await expect.poll(() => text(d, 'at'), STATE_WAIT).toBe('1');
				// 다시 이은 연결로 명령이 간다
				await d.keys('ArrowRight');
				await d.switchTo(o.main);
				await expectStop(d, 2);

				// 발표자 창을 다시 불러와도 다시 이어지고 자리가 같다
				await d.switchTo(view);
				await d.refresh();
				await expect.poll(() => text(d, 'link'), LINK_WAIT).toBe('연결됨');
				await expect.poll(() => text(d, 'at'), STATE_WAIT).toBe('2');
				await d.keys('ArrowLeft');
				await d.switchTo(o.main);
				await expectStop(d, 1);
			} finally {
				await closePresenter(o, view);
			}
		});
	});
}

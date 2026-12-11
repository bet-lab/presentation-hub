import { homedir, tmpdir } from 'node:os';
import { dirname, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, test, type TestContext } from 'vitest';
import { DEFAULT_VIDEO_AS } from '../../scripts/bake/video-as.ts';
import type { Box } from '../fixtures/probe-shell/presenter-window.ts';
import { PROBE_JS_TEXT, TRICKY_TITLE } from '../fixtures/probe-shell/probe-strings.ts';
import { bakeProbe, type ProbeVariant } from '../helpers/bake-probe.ts';
import type { ColorName } from '../helpers/color.ts';
import { copyFixtureContent, type FixtureContent } from '../helpers/content.ts';
import type { Rect } from '../helpers/png.ts';
import { sampleScreenColor } from './screen-color.ts';
import { serveStatic, type StaticServer } from './static-server.ts';
import { WebDriver } from './webdriver.ts';

// 구운 탐침을 실제 Safari 에서 safaridriver(W3C WebDriver)로 본다. tests/e2e/offline.spec.ts 와 같은 확인을 한다.
// 판정은 셋이고 따로 낸다. 1 세션이 열리는가, 2 구운 파일을 열 수 있는가, 3 제품(키·영상·텍스처·재생·발표자).
// 앞 판정이 실패하면 뒤 판정은 건너뛴다.
//
// Safari 는 WebDriver 로 연 file:// 문서를 샌드박스 밖이라며 열지 않는다(docs/checks/inline-video.md). 그래서 2 는
// file:// 을 먼저 열어 보고, 그 거절이면 같은 파일을 127.0.0.1 정적 서버로 연다. file:// 로만 볼 수 있는 것(문서 출처
// "null" 에서의 창 열기와 포트 넘기기, folder 의 상대 주소 영상, 바깥 요청이 없음)은 docs/checks/safari-manual.md 의
// 손 점검이 맡는다. 네트워크를 끌 수 없으므로 여기서는 바깥 요청이 없다고 판정하지 않는다.
//
// inline 의 두 영상 꼴은 모두 돌린다. DEFAULT_VIDEO_AS 로 고르지 않은 쪽은 관찰 시험(observe 꼬리표)이다.

const VARIANTS = ['inline-data', 'inline-blob', 'folder'] as const;
const PICKED: ProbeVariant = DEFAULT_VIDEO_AS === 'blob-url' ? 'inline-blob' : 'inline-data';
const OBSERVED: ProbeVariant = PICKED === 'inline-blob' ? 'inline-data' : 'inline-blob';
const tagsOf = (v: ProbeVariant) => (v === OBSERVED ? ['observe'] : []);

// 문서가 뜨기까지, 발표자 보기가 끊긴 것을 알아채고(3 초 조용함) 다시 제안하기까지(1 초마다) 넉넉히 잡는다
const OPEN_WAIT = { timeout: 15_000, interval: 200 };
const LINK_WAIT = { timeout: 10_000, interval: 200 };
const STATE_WAIT = { timeout: 5_000, interval: 100 };
// 영상 색이 그 정지 자리의 색이 되기를 기다리는 시간(tests/e2e/offline.spec.ts 와 같다)
const PAINT_WAIT_MS = 5_000;
// 두 창이 다 보이는 채로 발표자 연결이 끊기지 않는지 보는 시간. 연결은 운반 방식과 상관없어 고른 꼴 하나에서만 본다.
const HOLD_MS = 30_000;

type Verdict = '통과' | '실패' | '건너뜀';
type Transport = 'file' | 'http';
type ProbeState = { at: number; ready: boolean; link: 'none' | 'connecting' | 'open'; restart: string };
type PresenterState = { link: 'connecting' | 'open'; at: number | null; restart: string | null; rev: number; opens: number };
type PlayResult = { advanced: boolean; frames: number };

let content: FixtureContent | null = null;
let baked: Awaited<ReturnType<typeof bakeProbe>> | null = null;
let server: StaticServer | null = null;
let driver: WebDriver | null = null;
let main = '';

const results = {
	session: '실패' as Verdict,
	// capabilities 의 Safari·macOS 판
	browser: '',
	open: {} as Partial<Record<ProbeVariant, { verdict: Verdict; transport?: Transport; refused?: string }>>,
	product: {} as Partial<Record<ProbeVariant, Verdict>>,
	// 준비됨 뒤 영상 색이 바로 그 자리의 색이 아니었던 때(자리, 걸린 ms)
	late: {} as Partial<Record<ProbeVariant, string[]>>,
	// 발표자 창과 발표 화면 창의 자리, 연결 유지
	presenter: {} as Partial<Record<ProbeVariant, string>>
};

beforeAll(async () => {
	content = await copyFixtureContent();
	baked = await bakeProbe({ outParent: tmpdir(), content: content.dir });
});

afterAll(async () => {
	console.info(summary());
	try {
		await driver?.quit();
	} finally {
		driver = null;
		try {
			await server?.close();
		} finally {
			try {
				await baked?.cleanup();
			} finally {
				await content?.cleanup();
			}
		}
	}
});

function summary(): string {
	const lines = [`세션: ${results.session}${results.browser ? ` (${results.browser})` : ''}`];
	for (const v of VARIANTS) {
		const open = results.open[v];
		const how = open?.transport === 'http' ? ' (127.0.0.1 정적 서버)' : open?.transport === 'file' ? ' (file://)' : '';
		const late = results.late[v]?.length ? ` · 늦게 그린 영상 ${results.late[v]!.join(', ')}` : '';
		lines.push(`${v}: 열기 ${open?.verdict ?? '건너뜀'}${how} · 제품 ${results.product[v] ?? '건너뜀'}${late}`);
		if (open?.refused) lines.push(`  file:// 거절: ${open.refused}`);
		if (results.presenter[v]) lines.push(`  발표자 창: ${results.presenter[v]}`);
	}
	return lines.join('\n');
}

function need(ctx: TestContext): WebDriver {
	if (!driver) return ctx.skip('세션이 열리지 않았다');
	return driver;
}

// ---- 페이지 안을 읽는 도구 ----

const probe = (d: WebDriver) => d.execute<ProbeState | null>('return window.__probe ? window.__probe.state() : null');
const presenter = (d: WebDriver) =>
	d.execute<PresenterState | null>('return window.__presenter ? window.__presenter.state() : null');
const dataLink = (d: WebDriver) =>
	d.execute<string | null>('const e = document.querySelector("[data-link]"); return e ? e.getAttribute("data-link") : null');

// 글이 정확히 같은 요소가 화면에 보이는가
const textVisible = (d: WebDriver, text: string) =>
	d.execute<boolean>(
		`return [...document.querySelectorAll('body *')].some((e) => e.textContent === arguments[0] && e.children.length === 0
			&& e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden')`,
		text
	);

const button = (name: string) => `//button[normalize-space()='${name}']`;

// 지금 창의 화면 자리(바깥 크기)
const windowBox = (d: WebDriver) => d.execute<Box>('return { x: screenX, y: screenY, w: outerWidth, h: outerHeight }');
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const boxText = (b: Box) => `${b.w}×${b.h} @ (${b.x}, ${b.y})`;

// 발표 화면이 가려진(hidden) 횟수를 센다. 다시 불러오면 처음부터 센다.
const WATCH_HIDDEN = `window.__hidden = 0;
	document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') window.__hidden++; });`;
const shown = (d: WebDriver) =>
	d.execute<{ state: string; hidden: number }>('return { state: document.visibilityState, hidden: window.__hidden }');

// 요소의 화면 사각형을 캡처의 픽셀로 바꾼다. 캡처는 기기 배율(devicePixelRatio)대로 찍히고, 색은 화면의 색 공간이다
// (screen-color.ts 가 sRGB 로 옮겨 가른다).
async function rectOf(d: WebDriver, selector: string, png: Buffer): Promise<Rect> {
	const r = await d.execute<{ x: number; y: number; w: number; h: number; vw: number } | null>(
		`const e = document.querySelector(arguments[0]); if (!e) return null; const r = e.getBoundingClientRect();
		return { x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth }`,
		selector
	);
	if (!r) throw new Error(`${selector} 가 화면에 없다`);
	const scale = PNG.sync.read(png).width / r.vw;
	return { x: r.x * scale, y: r.y * scale, w: r.w * scale, h: r.h * scale };
}

async function videoColor(d: WebDriver): Promise<ColorName> {
	const png = await d.screenshot();
	return sampleScreenColor(png, await rectOf(d, 'video', png));
}

// 영상 색이 그 정지 자리의 색이 되기를 기다린다. 처음 잰 색이 다르면 늦게 그린 것으로 적는다(Chrome 은 문서를 연 직후의 첫
// 탐색에서 그런 때가 있다, docs/checks/inline-video.md). 틀린 프레임이나 탐색하지 않은 영상은 그대로 실패한다.
async function expectVideo(d: WebDriver, v: ProbeVariant, color: ColorName, step: string): Promise<void> {
	const from = Date.now();
	let seen = await videoColor(d);
	if (seen === color) return;
	while (Date.now() - from < PAINT_WAIT_MS) {
		await new Promise((r) => setTimeout(r, 100));
		seen = await videoColor(d);
		if (seen === color) {
			(results.late[v] ??= []).push(`${step} ${Date.now() - from}ms`);
			return;
		}
	}
	expect(seen, step).toBe(color);
}

// 텍스처는 왼쪽 반이 자홍, 오른쪽 반이 청록이다. 캔버스의 왼쪽 4분의 1과 오른쪽 4분의 1을 본다.
async function textureColors(d: WebDriver) {
	const png = await d.screenshot();
	const r = await rectOf(d, 'canvas', png);
	return {
		left: sampleScreenColor(png, { x: r.x, y: r.y, w: r.w / 4, h: r.h }),
		right: sampleScreenColor(png, { x: r.x + (r.w * 3) / 4, y: r.y, w: r.w / 4, h: r.h })
	};
}

// ---- 여는 길 ----

function fileUrl(v: ProbeVariant): string {
	return pathToFileURL(baked!.variants[v]).href;
}

async function httpUrl(v: ProbeVariant): Promise<string> {
	const root = dirname(dirname(baked!.variants.folder));
	server ??= await serveStatic(root);
	return `${server.origin}/${relative(root, baked!.variants[v]).split(sep).join('/')}`;
}

// 2 에서 정한 길로 해시 없이 새로 연다(발표 화면, 새 세션 토큰)
async function openFresh(d: WebDriver, v: ProbeVariant): Promise<void> {
	const how = results.open[v]?.transport;
	await d.navigate(how === 'file' ? fileUrl(v) : await httpUrl(v));
	await expect.poll(async () => (await probe(d))?.ready, OPEN_WAIT).toBe(true);
}

// 기기 경로를 지운 오류 글
function scrub(text: string): string {
	let out = text;
	for (const p of [baked ? dirname(dirname(baked.variants.folder)) : null, tmpdir(), homedir()])
		if (p) out = out.split(p).join('<경로>');
	return out.replace(/\s+/g, ' ').trim();
}

// ---- 판정 ----

describe('실제 Safari', () => {
	test('1. 세션: safaridriver 가 W3C 세션을 연다', async ({ annotate }) => {
		driver = await WebDriver.start();
		main = await driver.handle();
		const caps = driver.capabilities();
		results.browser = `Safari ${String(caps.browserVersion)}, ${String(caps.platformName)} ${String(caps['safari:platformVersion'])}`;
		await annotate(results.browser);
		expect(caps.browserName).toBe('Safari');
		// 확인이 모두 통과한 뒤에만 통과로 적는다. 끝의 요약이 실패한 실행을 통과로 찍지 않게 한다.
		results.session = '통과';
	});

	for (const v of VARIANTS) {
		test(`2. 열기 — ${v}: 구운 파일을 연다`, { tags: tagsOf(v) }, async (ctx) => {
			const d = need(ctx);
			results.open[v] = { verdict: '실패' };
			await d.navigate(fileUrl(v));
			await expect
				.poll(
					() => d.execute<string>('return location.protocol === "file:" && window.__probe ? "open" : location.protocol'),
					OPEN_WAIT
				)
				.toMatch(/^(open|safari-resource:)$/);
			const page = await d.execute<{ protocol: string; text: string }>(
				'return { protocol: location.protocol, text: document.body ? document.body.innerText : "" }'
			);
			if (page.protocol === 'file:') {
				results.open[v] = { verdict: '통과', transport: 'file' };
				return;
			}
			// Safari 의 오류 화면이다. 샌드박스 거절이 아니면 그대로 실패한다.
			const refused = scrub(page.text);
			expect(refused, 'Safari 가 file:// 을 연 결과').toContain('outside the sandbox');
			results.open[v] = { verdict: '실패', transport: 'http', refused };
			await openFresh(d, v);
			results.open[v].verdict = '통과';
			await ctx.annotate(`file:// 거절(${refused}) — 127.0.0.1 정적 서버로 열었다`);
		});
	}

	for (const v of VARIANTS) {
		const opened = (ctx: TestContext): WebDriver => {
			const d = need(ctx);
			if (results.open[v]?.verdict !== '통과') return ctx.skip('2 의 열기가 통과하지 않았다');
			return d;
		};
		const fail = () => {
			results.product[v] = '실패';
		};
		const pass = () => {
			results.product[v] ??= '통과';
		};

		test(`3. 제품 — ${v}: 키, 영상 탐색, 재생, 텍스처, 넣은 글`, { tags: tagsOf(v) }, async (ctx) => {
			const d = opened(ctx);
			ctx.onTestFailed(fail);
			await openFresh(d, v);
			// Review Focus 4: JSON(ph-data)·JS·CSS 에 넣은 글이 HTML 을 깨지 않고 그대로 보인다
			expect(await textVisible(d, TRICKY_TITLE)).toBe(true);
			expect(await textVisible(d, PROBE_JS_TEXT)).toBe(true);
			expect(
				await d.execute<string>('return getComputedStyle(document.querySelector(".probe-css"), "::after").content')
			).toBe('"</style><!--"');

			await expectVideo(d, v, 'red', '처음');
			for (const [key, at, color] of [
				['ArrowRight', 1, 'green'],
				['ArrowRight', 2, 'blue'],
				['ArrowLeft', 1, 'green'],
				['Home', 0, 'red'],
				['End', 2, 'blue']
			] as const) {
				await d.keys(key);
				await expect.poll(() => probe(d), STATE_WAIT).toMatchObject({ at, ready: true });
				await expectVideo(d, v, color, `${key} → ${at}`);
			}
			expect(await textureColors(d)).toEqual({ left: 'magenta', right: 'cyan' });

			// 탐침 셸의 버튼이 playCheck 를 부른다. 영상이 2.5 초 남는 첫 정지 자리에서 한다(마지막 자리는 0.5 초만 남는다).
			await d.keys('Home');
			await expect.poll(() => probe(d), STATE_WAIT).toMatchObject({ at: 0, ready: true });
			await expectVideo(d, v, 'red', '재생 앞');
			await d.click(button('재생 확인'));
			await expect.poll(() => d.execute<PlayResult | null>('return window.__probe.lastPlay()'), STATE_WAIT).not.toBeNull();
			const play = (await d.execute<PlayResult | null>('return window.__probe.lastPlay()'))!;
			expect(play.advanced).toBe(true);
			expect(play.frames).toBeGreaterThanOrEqual(2);
			// 재생한 뒤 그 자리의 기준 시각으로 돌아와 있다
			await expect.poll(() => probe(d), STATE_WAIT).toMatchObject({ at: 0, ready: true });
			await expectVideo(d, v, 'red', '재생 뒤');

			// 앞 이동의 탐색이 도는 동안 다음 이동이 오면 새 탐색이 앞 탐색을 대신하고 다음 이동의 자리에서 끝난다.
			// 첫 정지 자리(빨강)에서 시작한다.
			await d.execute(`const video = document.querySelector('video');
				video.addEventListener('seeking', () => {
					window.__seekOverlap = { seeking: video.seeking, readyState: video.readyState };
					window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight' }));
				}, { once: true });`);
			await d.keys('ArrowRight');
			await expect.poll(() => probe(d), STATE_WAIT).toMatchObject({ at: 2, ready: true });
			expect(await d.execute('return window.__seekOverlap')).toMatchObject({ seeking: true });
			await expectVideo(d, v, 'blue', '겹친 이동');
			expect(await d.execute<number>('return document.querySelectorAll("[role=alert]").length')).toBe(0);
			pass();
		});

		test(`3. 제품 — ${v}: P 로 발표자 보기를 열고 잇고, 두 창을 다시 불러와도 다시 잇는다`, { tags: tagsOf(v) }, async (ctx) => {
			const d = opened(ctx);
			ctx.onTestFailed(fail);
			await openFresh(d, v);
			await d.execute(WATCH_HIDDEN);
			const before = await d.handles();
			await d.keys('KeyP');
			let view = await newHandle(d, before);
			if (!view) {
				// 팝업이 막혔다. '발표자 보기 열기' 버튼을 누르는 것도 실제 사용 경로다.
				await ctx.annotate('P 의 팝업이 막혀 발표자 보기 열기 버튼으로 열었다');
				await d.switchTo(main);
				await d.click(button('발표자 보기 열기'));
				view = await newHandle(d, before);
			}
			expect(view, '발표자 창').not.toBeNull();
			const presenterWin = view!;
			try {
				await d.switchTo(presenterWin);
				await expect.poll(() => dataLink(d), LINK_WAIT).toBe('open');
				await expect.poll(() => textVisible(d, '지금 1 / 3'), STATE_WAIT).toBe(true);

				// 발표자 보기는 탭이 아니라 따로 된 창이다(팝업 창에는 도구 막대가 없다). 발표 화면 창과 겹치지 않고, 발표 화면은
				// 한 번도 가려지지 않았다.
				expect(await d.execute<boolean>('return window.toolbar.visible'), '발표자 창의 도구 막대').toBe(false);
				const viewBox = await windowBox(d);
				await d.switchTo(main);
				const mainBox = await windowBox(d);
				const where = `발표자 창 ${boxText(viewBox)} · 발표 화면 창 ${boxText(mainBox)}`;
				expect(overlaps(viewBox, mainBox), where).toBe(false);
				expect(await shown(d)).toEqual({ state: 'visible', hidden: 0 });
				results.presenter[v] = `따로 된 창, 겹치지 않음 (${where})`;
				await ctx.annotate(where);

				// 두 창이 다 보이는 채로 HOLD_MS 동안 1 초마다 본다. 연결이 끊기거나 다시 이어지면(opens 가 늘면) 실패다.
				if (v === PICKED) {
					await d.switchTo(presenterWin);
					const { opens: first } = (await presenter(d))!;
					let samples = 0;
					for (const until = Date.now() + HOLD_MS; Date.now() < until; samples++) {
						await new Promise((r) => setTimeout(r, 1000));
						const s = await d.execute<{ link: string; opens: number; state: string }>(
							'const s = window.__presenter.state(); return { link: s.link, opens: s.opens, state: document.visibilityState }'
						);
						expect(s, `연결 유지 ${samples + 1} 번째`).toEqual({ link: 'open', opens: first, state: 'visible' });
					}
					await d.switchTo(main);
					expect(await shown(d)).toEqual({ state: 'visible', hidden: 0 });
					expect((await probe(d))!.link).toBe('open');
					results.presenter[v] += `, ${HOLD_MS / 1000} 초 동안 ${samples} 번 보아 연결 유지(opens ${first})`;
					await ctx.annotate(`${HOLD_MS / 1000} 초 동안 ${samples} 번 보아 연결이 끊기지 않았다`);
				}
				await d.switchTo(presenterWin);

				// 발표자 보기의 명령으로 발표 화면이 움직이고, 그 상태가 발표자 보기로 돌아온다
				await d.click(button('다음'));
				await d.switchTo(main);
				await expect.poll(() => probe(d), STATE_WAIT).toMatchObject({ at: 1 });
				await d.switchTo(presenterWin);
				await expect.poll(() => textVisible(d, '지금 2 / 3'), STATE_WAIT).toBe(true);
				// 발표 화면에서 넘겨도 발표자 보기가 따라온다
				await d.switchTo(main);
				await d.keys('ArrowRight');
				await d.switchTo(presenterWin);
				await expect.poll(() => textVisible(d, '지금 3 / 3'), STATE_WAIT).toBe(true);

				// 다시 'p' 를 눌러도 새 창이 뜨지 않는다(같은 이름의 창을 다시 쓴다)
				const two = await d.handles();
				await d.switchTo(main);
				await d.keys('KeyP');
				await new Promise((r) => setTimeout(r, 1000));
				expect((await d.handles()).toSorted()).toEqual(two.toSorted());

				// 발표자 보기를 다시 불러오면 다시 이어진다
				await d.switchTo(presenterWin);
				await d.refresh();
				await expect.poll(() => dataLink(d), LINK_WAIT).toBe('open');
				await expect.poll(() => textVisible(d, '지금 3 / 3'), STATE_WAIT).toBe(true);

				// 발표 화면을 다시 불러오면 해시의 자리에서 다시 서고, 발표자 보기는 새 재시작 번호의 상태를 받는다
				const old = (await presenter(d))!;
				await d.switchTo(main);
				await d.refresh();
				await expect.poll(() => probe(d), OPEN_WAIT).toMatchObject({ at: 2, ready: true });
				const restart = (await probe(d))!.restart;
				expect(restart).not.toBe(old.restart);
				await d.switchTo(presenterWin);
				await expect.poll(() => presenter(d), LINK_WAIT).toMatchObject({ link: 'open', restart, at: 2 });
				await d.click(button('이전'));
				await d.switchTo(main);
				await expect.poll(() => probe(d), STATE_WAIT).toMatchObject({ at: 1 });
				await d.switchTo(presenterWin);
				await expect.poll(() => textVisible(d, '지금 2 / 3'), STATE_WAIT).toBe(true);

				// 발표 화면이 연결을 끊으면 발표자 보기는 조용함 시간 뒤 끊긴 것으로 본다. 그동안 누른 것은 버린다.
				await d.switchTo(main);
				await d.execute('window.__probe.dropLink()');
				await d.switchTo(presenterWin);
				await expect.poll(() => dataLink(d), LINK_WAIT).toBe('connecting');
				const { opens } = (await presenter(d))!;
				await d.click(button('다음'));
				expect(await dataLink(d)).toBe('connecting');
				await d.switchTo(main);
				await d.execute('window.__probe.allowLink()');
				await d.switchTo(presenterWin);
				await expect.poll(async () => (await presenter(d))!.opens, LINK_WAIT).toBe(opens + 1);
				expect(await dataLink(d)).toBe('open');
				await expect.poll(() => textVisible(d, '지금 2 / 3'), STATE_WAIT).toBe(true);
				await d.switchTo(main);
				expect((await probe(d))!.at).toBe(1);
			} finally {
				await closePresenter(d, presenterWin);
			}
			pass();
		});

		test(`3. 제품 — ${v}: 막힌 팝업이면 발표자 보기 열기 버튼이 보이고, 누르면 열고 잇는다`, { tags: tagsOf(v) }, async (ctx) => {
			const d = opened(ctx);
			ctx.onTestFailed(fail);
			await openFresh(d, v);
			// 첫 window.open 만 막힌 것처럼 null 을 돌려준다
			await d.execute(`const open = window.open.bind(window); let blocked = false;
				window.open = (...args) => { if (!blocked) { blocked = true; return null; } return open(...args); };`);
			const before = await d.handles();
			await d.keys('KeyP');
			await expect.poll(() => textVisible(d, '발표자 보기 열기'), STATE_WAIT).toBe(true);
			expect(await newHandle(d, before)).toBeNull();
			await d.click(button('발표자 보기 열기'));
			const view = await newHandle(d, before);
			expect(view, '발표자 창').not.toBeNull();
			try {
				await d.switchTo(view!);
				await expect.poll(() => dataLink(d), LINK_WAIT).toBe('open');
				await d.switchTo(main);
				await expect.poll(() => textVisible(d, '발표자 보기 열기'), STATE_WAIT).toBe(false);
			} finally {
				await closePresenter(d, view!);
			}
			pass();
		});
	}
});

// 새로 생긴 창(탭)을 3 초까지 기다린다. 없으면 null
async function newHandle(d: WebDriver, before: string[]): Promise<string | null> {
	const until = Date.now() + 3_000;
	while (Date.now() < until) {
		const fresh = (await d.handles()).filter((h) => !before.includes(h));
		if (fresh.length > 0) return fresh[0]!;
		await new Promise((r) => setTimeout(r, 100));
	}
	return null;
}

async function closePresenter(d: WebDriver, handle: string): Promise<void> {
	if ((await d.handles()).includes(handle)) {
		await d.switchTo(handle);
		await d.closeWindow();
	}
	await d.switchTo(main);
}

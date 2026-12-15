import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { DeckWindow } from '../../src/slices/stage/index.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { overflowsOf } from '../helpers/overflow.ts';
import { differingPixels, differingPixelsIn, pixelsUnlikeCorner, type Rect } from '../helpers/png.ts';

// 발표 주소(/decks/<id>/present). 플레이어 문서가 허브 화면 없이 혼자 서서 부트 값의 덱을 편다. 문서의 키로 넘기고, 주소의 해시
// (#s=<토큰>&at=<자리>)에서 열고 정지 자리에 닿을 때마다 해시에 자리를 적는다.
// 예제 덱(demo)은 정지 자리가 아홉이다(시험 이름의 1~9 는 at 0~8 이다): 패닝 보드 앞부분의 넷(진행도 0·0.2·0.4·0.6), 제목 낱장,
// 두 단 낱장, 이어 가기로 돌아온 패닝 보드의 셋(0.6·0.8·1). 그래서 넷째와 일곱째 자리는 같은 화면이다.
// 도착 신호는 캡처 창구(window.__deck)의 ready() 다. 닿아 준비되면 끝나고, 준비되지 못하면 까닭과 함께 거절한다. 해시는 그보다 먼저
// 적히므로 ready() 뒤에 읽으면 닿은 자리다. 고정 시간을 기다리지 않는다.
// 화면은 두 가지로 견준다. 같은 실행 안에서 길이 다른 두 화면(건너뛰기 대 이전, 해시 대 seek)은 한 픽셀도 다르지 않아야 한다. 저장해
// 둔 기준 이미지와는 그 이미지를 만든 플랫폼에서만 견준다(chrome 은 Linux, webkit 은 macOS). 다른 플랫폼에서는 글꼴과 래스터가 달라
// 그 단언만 건너뛴다.

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

const TOKEN = '0123456789abcdef0123456789abcdef';
const LAST = 8;
const BOARD = '작은 규칙이 무늬가 되기까지';
const TITLE = '규칙은 전체를 모른다';
const COLUMNS = '한 줄짜리 규칙, 끝없는 변화';

/** 자리마다 보이는 구간의 제목과, 패닝 보드면 보드가 옮겨 간 칸 수(진행도 × 5) */
const STOPS: readonly { heading: string; pan: number | null }[] = [
	{ heading: BOARD, pan: 0 },
	{ heading: BOARD, pan: 1 },
	{ heading: BOARD, pan: 2 },
	{ heading: BOARD, pan: 3 },
	{ heading: TITLE, pan: null },
	{ heading: COLUMNS, pan: null },
	{ heading: BOARD, pan: 3 },
	{ heading: BOARD, pan: 4 },
	{ heading: BOARD, pan: 5 }
];

const presentUrl = (base: string, deck: string, at?: number): string =>
	`${base}/decks/${deck}/present${at === undefined ? '' : `#s=${TOKEN}&at=${at}`}`;

/** 닿아 준비될 때까지 기다린다. 준비되지 못했으면 그 까닭으로 던진다 */
const ready = (page: Page): Promise<void> => page.evaluate(() => window.__deck.ready());

/**
 * 발표 주소를 새 문서로 연다. 해시만 다른 주소로 가면 브라우저가 문서를 다시 불러오지 않으므로 빈 문서를 거친다.
 * at 이 없으면 해시 없는 주소다
 */
async function open(page: Page, at?: number, base = '', deck = 'demo'): Promise<void> {
	await page.goto('about:blank');
	await page.goto(presentUrl(base, deck, at));
	await ready(page);
}

/** 해시에 적힌 자리. 없으면 null */
const placeOf = (page: Page): Promise<number | null> =>
	page.evaluate(() => {
		const found = /[#&]at=(\d+)(?:&|$)/.exec(location.hash);
		return found === null ? null : Number(found[1]);
	});

/** 키 하나를 누르고, 닿아 준비되면 해시의 자리를 본다 */
async function press(page: Page, key: string, at: number): Promise<void> {
	await page.keyboard.press(key);
	await ready(page);
	expect(await placeOf(page), `${key} 뒤의 자리`).toBe(at);
}

type Seen = { shown: number; heading: string; pan: number | null; box: { x: number; y: number; w: number; h: number } | null };

/** 지금 보이는(입력을 받는) 구간의 모습 */
const seen = (page: Page): Promise<Seen> =>
	page.evaluate(() => {
		const shown = [...document.querySelectorAll<HTMLElement>('.ph-stage')].filter((s) => !s.hasAttribute('inert'));
		const stage = shown[0];
		const section = stage?.querySelector('section');
		const pan = section instanceof HTMLElement ? section.style.getPropertyValue('--scene-pan') : '';
		const r = stage?.getBoundingClientRect();
		return {
			shown: shown.length,
			heading: stage?.querySelector('h1, h2')?.textContent ?? '',
			pan: pan === '' ? null : Number(pan),
			box: r === undefined ? null : { x: r.x, y: r.y, w: r.width, h: r.height }
		};
	});

/** 그 자리의 구간이 보이는지 */
async function expectStop(page: Page, at: number): Promise<void> {
	const look = await seen(page);
	const want = STOPS[at];
	const where = `자리 ${at}: ${JSON.stringify(look)}`;
	expect(look.shown, where).toBe(1);
	expect(look.heading, where).toBe(want?.heading);
	if (want?.pan === null || want === undefined) expect(look.pan, where).toBeNull();
	else expect(look.pan, where).toBeCloseTo(want.pan, 6);
}

/**
 * 화면을 통째로 다시 그리게 한 뒤 찍는다. 한 픽셀도 다르지 않은지 견줄 화면은 이것으로 찍는다.
 * Chrome 은 불투명도가 1 보다 작던 요소가 1 이 되어도 그 요소를 따로 그려 둔 면을 다시 그릴 때까지 쓰고, 멈춘 CSS 움직임도 합성 쪽이
 * 그리던 프레임을 그대로 둔다. 그 면을 거쳐 합성한 글의 가장자리는 바로 그린 것과 밝기 한두 단계가 다르다. 그래서 DOM 과 계산된 값이
 * 똑같은 두 화면(새로 연 문서와 옆 자리에서 넘어온 문서)의 픽셀이 수십 개 달라진다. 문서를 한 프레임 감췄다 다시 보이면 모두 새로
 * 그려 그 차이가 없어진다. 플레이어의 상태는 건드리지 않는다(문서의 가시성 사건이 아니라 body 의 visibility 스타일이다)
 */
async function shot(page: Page): Promise<Buffer> {
	await page.evaluate(async () => {
		const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
		document.body.style.setProperty('visibility', 'hidden');
		await frame();
		await frame();
		document.body.style.removeProperty('visibility');
		await frame();
		await frame();
	});
	return page.screenshot();
}

/** 저장해 둔 기준 이미지를 만든 플랫폼. 프로젝트마다 하나다 */
const BASELINE_PLATFORM: Record<string, string> = { chrome: 'linux', webkit: 'darwin' };

/** 자리 at 의 기준 이미지와 견준다. 그 이미지를 만든 플랫폼이 아니면 건너뛴다 */
async function expectBaseline(page: Page, info: TestInfo, at: number): Promise<void> {
	if (BASELINE_PLATFORM[info.project.name] !== process.platform) return;
	await expect(page).toHaveScreenshot(`stop-${at + 1}.png`, { animations: 'allow', maxDiffPixelRatio: 0.001 });
}

type Part = { part: string; x: number; y: number; w: number; h: number; opacity: string; classes: string };

/** 보이는 구간에서 진행도만으로 정해지는 부분(data-progress-part)의 자리와 모습 */
const partsOf = (page: Page): Promise<Part[]> =>
	page.evaluate(() => {
		const shown = [...document.querySelectorAll('.ph-stage')].find((s) => !s.hasAttribute('inert'));
		const round = (n: number): number => Math.round(n * 100) / 100;
		return [...(shown?.querySelectorAll('[data-progress-part]') ?? [])].map((el) => {
			const r = el.getBoundingClientRect();
			return {
				part: el.getAttribute('data-progress-part') ?? '',
				x: round(r.x),
				y: round(r.y),
				w: round(r.width),
				h: round(r.height),
				opacity: getComputedStyle(el).opacity,
				classes: [...el.classList].filter((c) => !c.startsWith('svelte-')).sort().join(' ')
			};
		});
	});

/** 화면 안에 다 들어온 단계 칸의 사각형(화면 픽셀). 칸 안은 진행도만으로 정해진다 */
const stationRects = (parts: readonly Part[], view: { width: number; height: number }): Rect[] =>
	parts
		.filter((p) => p.part.startsWith('station-'))
		.map((p) => ({ x: Math.ceil(p.x), y: Math.ceil(p.y), w: Math.floor(p.x + p.w) - Math.ceil(p.x), h: Math.floor(p.y + p.h) - Math.ceil(p.y) }))
		.filter((r) => r.w > 0 && r.h > 0 && r.x >= 0 && r.y >= 0 && r.x + r.w <= view.width && r.y + r.h <= view.height);

/** 문서의 콘솔 오류와 잡히지 않은 예외를 모은다 */
function watchErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on('console', (message) => {
		if (message.type() === 'error') errors.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
	return errors;
}

/** 문서가 숨었거나 다시 보인다고 알린다(탭을 뒤로 보냈다가 돌아온 것을 흉내 낸다) */
const setHidden = (page: Page, hidden: boolean): Promise<void> =>
	page.evaluate((value) => {
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (value ? 'hidden' : 'visible') });
		Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
		document.dispatchEvent(new Event('visibilitychange'));
	}, hidden);

const isFullscreen = (page: Page): Promise<boolean> =>
	page.evaluate(() => {
		const prefixed: unknown = Reflect.get(document, 'webkitFullscreenElement');
		return (document.fullscreenElement ?? null) !== null || (prefixed !== undefined && prefixed !== null);
	});

test.describe('예제 덱의 발표', () => {
	test('키로 1에서 9까지 갔다가 1로 돌아온다', async ({ page }) => {
		const errors = watchErrors(page);
		await open(page);
		expect(await placeOf(page)).toBe(0);
		await expectStop(page, 0);
		for (let at = 1; at <= LAST; at++) {
			await press(page, 'ArrowRight', at);
			await expectStop(page, at);
		}
		// 끝 자리에서 다음은 그대로다
		await press(page, 'ArrowRight', LAST);
		for (let at = LAST - 1; at >= 0; at--) {
			await press(page, 'ArrowLeft', at);
			await expectStop(page, at);
		}
		// 첫 자리에서 이전은 그대로다
		await press(page, 'ArrowLeft', 0);
		await expectStop(page, 0);
		expect(errors).toEqual([]);
	});

	test('해시로 아무 자리나 바로 연다(앞뒤 양쪽으로 멀리)', async ({ page }) => {
		for (const at of [LAST, 0, 6, 1, 7, 4, 5]) {
			await open(page, at);
			expect(await placeOf(page), `자리 ${at}`).toBe(at);
			await expectStop(page, at);
			expect(await page.evaluate(() => window.__deck.stops())).toBe(LAST + 1);
		}
		// 덱 밖의 자리는 첫 자리에서 열고, 토큰은 지킨 채 해시를 그 자리로 고쳐 적는다
		await open(page, 99);
		await expectStop(page, 0);
		expect(await page.evaluate(() => location.hash)).toBe(`#s=${TOKEN}&at=0`);
	});

	test('Home·End 가 처음과 끝으로 간다', async ({ page }) => {
		await open(page, 4);
		await press(page, 'End', LAST);
		await expectStop(page, LAST);
		await press(page, 'Home', 0);
		await expectStop(page, 0);
		// 가는 도중에 눌러도 그 자리에 선다
		await page.keyboard.press('ArrowRight');
		await press(page, 'End', LAST);
		await expectStop(page, LAST);
	});

	test('건너뛰기·이전으로 선 화면이 기준 이미지와 같다', async ({ page }, info) => {
		// 건너뛰기: 자리마다 해시로 바로 연다
		const skipped: Buffer[] = [];
		for (let at = 0; at <= LAST; at++) {
			await open(page, at);
			await expectBaseline(page, info, at);
			skipped.push(await shot(page));
		}
		// 이전: 끝 자리에서 한 자리씩 돌아온다. 건너뛰어 선 화면과 한 픽셀도 다르지 않다
		await open(page, LAST);
		for (let at = LAST - 1; at >= 0; at--) {
			await press(page, 'ArrowLeft', at);
			await expectBaseline(page, info, at);
			const reference = skipped[at];
			if (reference === undefined) throw new Error(`자리 ${at} 의 화면이 없다`);
			expect(differingPixels(await shot(page), reference), `자리 ${at}`).toBe(0);
		}
		// 자리마다 화면이 다르다(같은 화면인 넷째와 일곱째만 뺀다). 빈 화면끼리 같아서 통과한 것이 아니다
		for (let at = 1; at <= LAST; at++) {
			const one = skipped[at - 1];
			const two = skipped[at];
			if (one === undefined || two === undefined) throw new Error(`자리 ${at} 의 화면이 없다`);
			expect(differingPixels(one, two), `자리 ${at - 1} 과 ${at}`).toBeGreaterThan(1000);
		}
	});

	test('앞으로 재생해 도착한 화면의 data-progress-part 영역이 기준 화면과 같다', async ({ page }) => {
		const view = page.viewportSize() ?? { width: 0, height: 0 };
		// 기준 화면: 자리마다 건너뛰어 선다
		await open(page);
		const reference: { parts: Part[]; shot: Buffer }[] = [];
		for (let at = 0; at <= LAST; at++) {
			await page.evaluate((n) => window.__deck.seek(n), at);
			await ready(page);
			reference.push({ parts: await partsOf(page), shot: await shot(page) });
		}
		// 패닝 보드의 자리마다 진행도로 정해지는 부분이 있고, 낱장에는 없다
		expect(reference.map((r) => r.parts.length > 0)).toEqual(STOPS.map((s) => s.pan !== null));

		// 첫 자리에서 다음 키로 끝까지 재생한다. 닿은 화면은 머무는 동안 시각이 흐르지만, 진행도로 정해지는 부분은 기준 화면과 같다
		await open(page, 0);
		let compared = 0;
		for (let at = 1; at <= LAST; at++) {
			await press(page, 'ArrowRight', at);
			const parts = await partsOf(page);
			const arrived = await shot(page);
			const want = reference[at];
			if (want === undefined) throw new Error(`자리 ${at} 의 기준 화면이 없다`);
			expect(parts, `자리 ${at}`).toEqual(want.parts);
			for (const rect of stationRects(parts, view)) {
				expect(differingPixelsIn(arrived, want.shot, rect), `자리 ${at}, ${JSON.stringify(rect)}`).toBe(0);
				compared += 1;
			}
		}
		// 보드의 자리 여섯에서 화면 안에 다 들어온 단계 칸을 실제로 견주었다
		expect(compared).toBeGreaterThanOrEqual(6);
	});

	test('4와 7이 같은 화면이다', async ({ page }, info) => {
		await open(page, 3);
		await expectStop(page, 3);
		const fourth = await shot(page);
		await open(page, 6);
		await expectStop(page, 6);
		await expectBaseline(page, info, 6);
		expect(differingPixels(await shot(page), fourth)).toBe(0);
		// 한 문서 안에서 앞으로 가서 일곱째 자리에 닿은 뒤 이전으로 넷째 자리까지 돌아와도 같다
		await open(page, 5);
		await press(page, 'ArrowRight', 6);
		await press(page, 'ArrowLeft', 5);
		await press(page, 'ArrowLeft', 4);
		await press(page, 'ArrowLeft', 3);
		expect(differingPixels(await shot(page), fourth)).toBe(0);
	});

	test('빈 화면·콘솔 오류·캔버스 밖 넘침이 없다', async ({ page }) => {
		const errors = watchErrors(page);
		const view = page.viewportSize() ?? { width: 0, height: 0 };
		await open(page);
		for (let at = 0; at <= LAST; at++) {
			if (at > 0) await press(page, 'ArrowRight', at);
			const look = await seen(page);
			const where = `자리 ${at}: ${JSON.stringify(look)}`;
			// 무대가 창을 채우고(예제 덱의 캔버스와 창의 비가 같다) 글이 있다
			expect(look.shown, where).toBe(1);
			expect(look.heading, where).not.toBe('');
			expect(look.box, where).toEqual({ x: 0, y: 0, w: view.width, h: view.height });
			expect(await overflowsOf(page.mainFrame(), 720), where).toEqual([]);
			// 화면이 한 가지 색이 아니다
			expect(pixelsUnlikeCorner(await page.screenshot()), where).toBeGreaterThan(1000);
			await expect(page.locator('.ph-error')).toHaveCount(0);
		}
		expect(errors).toEqual([]);
	});

	test('정지 자리에 닿을 때마다 해시의 at 이 바뀌고, 다시 읽으면 그 자리로 연다', async ({ page }) => {
		// 해시 없는 주소로 열면 토큰과 첫 자리가 달린다
		await open(page);
		const first = await page.evaluate(() => location.hash);
		expect(first).toMatch(/^#s=[0-9a-f]{32}&at=0$/);
		const token = first.slice(3, 35);
		const hashes: string[] = [];
		for (let at = 1; at <= 5; at++) {
			await press(page, 'ArrowRight', at);
			hashes.push(await page.evaluate(() => location.hash));
		}
		// 토큰은 그대로이고 자리만 바뀐다
		expect(hashes).toEqual([1, 2, 3, 4, 5].map((at) => `#s=${token}&at=${at}`));
		await press(page, 'ArrowLeft', 4);
		expect(await page.evaluate(() => location.hash)).toBe(`#s=${token}&at=4`);

		// 다시 읽으면 그 자리로 연다. 해시도 그대로다
		await page.reload();
		await ready(page);
		expect(await page.evaluate(() => location.hash)).toBe(`#s=${token}&at=4`);
		await expectStop(page, 4);
		await press(page, 'End', LAST);
		await page.reload();
		await ready(page);
		await expectStop(page, LAST);
	});

	test('정지 자리를 옮긴 뒤에도 location.pathname 이 /decks/<id>/present 다', async ({ page }) => {
		await open(page);
		// 문서의 기준 주소는 <base> 로 세대 폴더다. 해시를 조각만으로 쓰면 그쪽으로 풀린다
		expect(await page.evaluate(() => new URL(document.baseURI).pathname)).toMatch(/^\/g\/[0-9a-f]{16}\/$/);
		expect(await page.evaluate(() => location.pathname)).toBe('/decks/demo/present');
		for (const [key, at] of [['ArrowRight', 1], ['End', LAST], ['ArrowLeft', LAST - 1], ['Home', 0]] as const) {
			await press(page, key, at);
			expect(await page.evaluate(() => location.pathname), key).toBe('/decks/demo/present');
		}
		expect(new URL(page.url()).pathname).toBe('/decks/demo/present');
	});

	test('클리커를 누른 채로 두어도 한 칸만 간다', async ({ page }) => {
		await open(page, 0);
		// 클리커의 다음 단추는 PageDown 이다. 누른 채로 두면 되풀이되는 keydown 이 이어진다
		await page.keyboard.down('PageDown');
		for (let i = 0; i < 8; i++) await page.keyboard.down('PageDown');
		await ready(page);
		expect(await placeOf(page)).toBe(1);
		// 닿은 뒤에도 누르고 있으면 그대로다
		for (let i = 0; i < 4; i++) await page.keyboard.down('PageDown');
		await ready(page);
		expect(await placeOf(page)).toBe(1);
		await page.keyboard.up('PageDown');
		await ready(page);
		expect(await placeOf(page)).toBe(1);
		await expectStop(page, 1);
		// 놓았다가 다시 누르면 다음 칸이다
		await press(page, 'PageDown', 2);
	});

	test('한글 입력 상태의 방향키도 한 칸만 간다', async ({ page }) => {
		await open(page, 0);
		// 한글 입력 상태에서 방향키 하나를 누르면 엔진에 따라 조합 중 표시가 붙은 keydown 이 오고, 이어 보통의 keydown 이 한 번 더 온다
		await page.evaluate(() => {
			const fire = (type: string, init: KeyboardEventInit, keyCode: number): void => {
				const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
				Object.defineProperty(event, 'keyCode', { value: keyCode });
				document.body.dispatchEvent(event);
			};
			fire('keydown', { key: 'Process', code: 'ArrowRight', isComposing: true }, 229);
			fire('keydown', { key: 'ArrowRight', code: 'ArrowRight' }, 39);
			fire('keyup', { key: 'ArrowRight', code: 'ArrowRight' }, 39);
		});
		await ready(page);
		expect(await placeOf(page)).toBe(1);
		await expectStop(page, 1);
		// 조합 중 표시만 붙어 한 번 오는 엔진에서도 한 칸이다
		await page.evaluate(() => {
			const fire = (type: string): void => {
				const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, key: 'Process', code: 'ArrowRight', isComposing: type === 'keydown' });
				Object.defineProperty(event, 'keyCode', { value: 229 });
				document.body.dispatchEvent(event);
			};
			fire('keydown');
			fire('keyup');
		});
		await ready(page);
		expect(await placeOf(page)).toBe(2);
	});

	test('탭을 숨겼다 다시 보이면 지금 자리의 기준 화면이다', async ({ page }) => {
		// 여덟째 자리(at 7)는 영상 칸이 보인다. 기준 화면은 건너뛰어 선 화면이다
		await open(page, 7);
		const reference = await shot(page);
		// 앞으로 가서 닿으면 머무는 동안 시각이 흘러(영상이 돈다) 화면이 기준 화면에서 멀어진다
		await open(page, 6);
		await press(page, 'ArrowRight', 7);
		await expect.poll(async () => differingPixels(await page.screenshot(), reference)).toBeGreaterThan(0);
		await setHidden(page, true);
		await setHidden(page, false);
		await ready(page);
		expect(await placeOf(page)).toBe(7);
		await expectStop(page, 7);
		expect(differingPixels(await shot(page), reference)).toBe(0);
		// 그 뒤에도 키를 받는다
		await press(page, 'ArrowRight', LAST);
	});

	test('준비되기 전에 누른 End 도 마지막 자리의 기준 화면에 선다', async ({ page }) => {
		await open(page, LAST);
		const reference = await shot(page);

		// 장면 청크를 붙잡아 두어 첫 자리가 준비되지 못하게 한다
		let release = (): void => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let held = 0;
		await page.route(/\/g\/[0-9a-f]+\/scenes\//, async (route) => {
			held += 1;
			await gate;
			await route.continue();
		});
		await page.goto('about:blank');
		await page.goto(presentUrl('', 'demo'));
		await expect.poll(() => held).toBeGreaterThan(0);
		await page.evaluate(() => {
			Reflect.set(window, '__settled', false);
			void window.__deck.ready().then(
				() => Reflect.set(window, '__settled', true),
				() => Reflect.set(window, '__settled', true)
			);
		});
		await page.keyboard.press('End');
		expect(await page.evaluate(() => Reflect.get(window, '__settled'))).toBe(false);
		release();
		await ready(page);
		expect(await placeOf(page)).toBe(LAST);
		await expectStop(page, LAST);
		expect(differingPixels(await shot(page), reference)).toBe(0);
	});

	test('__deck.seek 와 __deck.ready 로 아홉 자리를 차례로 찍는다', async ({ page }, info) => {
		const errors = watchErrors(page);
		// 해시로 바로 연 화면이 기준이다
		const opened: Buffer[] = [];
		for (let at = 0; at <= LAST; at++) {
			await open(page, at);
			opened.push(await shot(page));
		}
		await open(page);
		expect(await page.evaluate(() => window.__deck.stops())).toBe(LAST + 1);
		for (let at = 0; at <= LAST; at++) {
			// seek 는 그 자리의 화면을 처음 둔 때에, ready 는 준비된 때에 끝난다
			await page.evaluate((n) => window.__deck.seek(n).then(() => window.__deck.ready()), at);
			expect(await placeOf(page), `자리 ${at}`).toBe(at);
			await expectStop(page, at);
			await expectBaseline(page, info, at);
			const reference = opened[at];
			if (reference === undefined) throw new Error(`자리 ${at} 의 화면이 없다`);
			expect(differingPixels(await shot(page), reference), `자리 ${at}`).toBe(0);
		}
		// 덱 밖의 자리는 까닭을 이름으로 단 오류로 거절하고, 화면은 그대로다
		const rejected = await page.evaluate(() =>
			window.__deck.seek(99).then(
				() => 'sought',
				(reason: unknown) => (reason instanceof Error ? reason.name : 'unknown')
			)
		);
		expect(rejected).toBe('seek-out-of-range');
		await ready(page);
		await expectStop(page, LAST);
		expect(errors).toEqual([]);
	});

	test('전체화면에 들어가고 나온다', async ({ page }, info) => {
		const errors = watchErrors(page);
		// WebKit 에서는 표준 길을 지워 webkit 접두사가 붙은 길로 가게 한다(표준 길이 없는 옛 Safari 의 길)
		const prefixed = info.project.name === 'webkit';
		await open(page, 0);
		if (prefixed) {
			await page.evaluate(() => {
				Object.defineProperty(document.documentElement, 'requestFullscreen', { value: undefined, configurable: true });
				Object.defineProperty(document, 'exitFullscreen', { value: undefined, configurable: true });
			});
		}
		expect(await page.evaluate(() => typeof Reflect.get(document.documentElement, 'requestFullscreen'))).toBe(prefixed ? 'undefined' : 'function');
		const button = page.locator('button.ph-fullscreen');
		// 단추는 무대 밖에 있고, 포인터가 움직이기 전에는 보이지 않는다
		await expect(button).toHaveCount(1);
		expect(await button.evaluate((el) => el.closest('.ph-stage') === null)).toBe(true);
		await expect(button).toHaveCSS('opacity', '0');
		await expect(button).toHaveCSS('pointer-events', 'none');
		expect(await isFullscreen(page)).toBe(false);

		// F 키로 들어가고 나온다
		await page.keyboard.press('KeyF');
		await expect.poll(() => isFullscreen(page)).toBe(true);
		await expect(button).toHaveAttribute('aria-label', '전체화면 끝내기');
		// 전체화면에서도 무대 바깥은 같은 색이고 무대가 그대로 보인다
		expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe('rgb(17, 17, 17)');
		await expectStop(page, 0);
		await page.keyboard.press('KeyF');
		await expect.poll(() => isFullscreen(page)).toBe(false);
		await expect(button).toHaveAttribute('aria-label', '전체화면');

		// 포인터를 움직이면 단추가 보이고, 단추로도 들어가고 나온다
		await page.mouse.move(400, 300);
		await page.mouse.move(420, 320);
		await expect(button).toHaveAttribute('data-shown', '');
		await expect(button).toHaveCSS('opacity', '1');
		await button.click();
		await expect.poll(() => isFullscreen(page)).toBe(true);
		// 단추를 누른 뒤에도 문서의 키가 덱을 넘긴다(초점이 단추에 남지 않는다)
		await press(page, 'ArrowRight', 1);
		await page.mouse.move(440, 340);
		await button.click();
		await expect.poll(() => isFullscreen(page)).toBe(false);
		// 포인터가 단추 밖에 멈추면 다시 숨는다
		await page.mouse.move(200, 200);
		await expect(button).not.toHaveAttribute('data-shown', '');
		await expect(button).toHaveCSS('opacity', '0');
		expect(errors).toEqual([]);
	});
});

test.describe('덱 파일의 가장자리', () => {
	let hub: Hub;
	let root = '';
	let cleanup: () => Promise<void>;

	/** 덱 파일을 적힌 글 그대로 써 넣는다 */
	async function writeDeck(id: string, text: string): Promise<string> {
		const file = join(root, 'decks', id, 'deck.json');
		await mkdir(join(root, 'decks', id), { recursive: true });
		await writeFile(file, text);
		return file;
	}

	// 없는 장면을 가리키는 구간, 이 허브가 모르는 전환 종류, 앞에 원본이 없는 이어 가기가 든 덱. 들여쓰기가 섞이고 끝에 줄바꿈이 없다
	const EDGES = [
		'{ "v": 1, "id": "edges", "title": "가장자리",',
		'\t"canvas": { "w": 1280, "h": 720 }, "theme": "default",',
		'  "segments": [',
		'    { "id": "first", "scene": "title", "sceneVersion": 1, "seed": 1, "props": { "title": "첫 낱장" }, "beats": [] },',
		'    { "id": "gone", "scene": "no-such-scene", "sceneVersion": 1, "seed": 2, "props": { "kept": [1, 2.50, "셋"] }, "beats": [{ "at": 0.5 }],',
		'      "enter": { "kind": "wipe", "from": "left" } },',
		'    { "id": "orphan", "scene": "title", "sceneVersion": 1, "seed": 3, "props": { "title": "끝 낱장" }, "beats": [],',
		'      "enter": { "kind": "continue" }, "part": "z" }',
		'  ] }'
	].join('\n');

	test.beforeAll(async () => {
		const content = await copyExampleContent();
		root = content.root;
		cleanup = content.cleanup;
		await writeDeck('empty', `${JSON.stringify({ v: 1, id: 'empty', title: '빈 덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [] })}\n`);
		await writeDeck('newer', `${JSON.stringify({ v: 2, id: 'newer', title: '새 판', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [], extra: true })}\n`);
		await writeDeck('edges', EDGES);
		hub = await startHub({ content: root });
	});

	test.afterAll(async () => {
		await hub?.close();
		await cleanup?.();
	});

	test('구간이 없는 덱과 허브보다 새 판의 덱은 빈 화면이 아니라 오류 화면을 그린다', async ({ page }) => {
		const view = page.viewportSize() ?? { width: 0, height: 0 };
		for (const deck of ['empty', 'newer']) {
			const pageErrors: string[] = [];
			const onError = (error: Error): void => void pageErrors.push(error.message);
			page.on('pageerror', onError);
			await page.goto('about:blank');
			await page.goto(presentUrl(hub.url, deck));
			const screen = page.locator('.ph-error');
			await expect(screen, deck).toBeVisible();
			await expect(screen.getByRole('heading'), deck).toHaveText('덱을 열지 못했습니다');
			// 문제마다 까닭을 적는다
			const messages = await screen.locator('.ph-error-message').allTextContents();
			expect(messages.length, deck).toBeGreaterThan(0);
			for (const message of messages) expect(message.trim(), deck).not.toBe('');
			// 화면을 다 덮고 바탕이 있다. 무대는 없다
			expect(await screen.boundingBox(), deck).toEqual({ x: 0, y: 0, width: view.width, height: view.height });
			expect(await screen.evaluate((el) => getComputedStyle(el).backgroundColor), deck).not.toBe('rgba(0, 0, 0, 0)');
			await expect(page.locator('.ph-stage'), deck).toHaveCount(0);
			await expect(page.locator('.ph-fullscreen'), deck).toHaveCount(0);
			// 캡처 창구는 그 까닭으로 거절한다
			const rejected = await page.evaluate(() =>
				window.__deck.ready().then(
					() => ({ name: 'ready', message: '' }),
					(reason: unknown) => (reason instanceof Error ? { name: reason.name, message: reason.message } : { name: 'unknown', message: '' })
				)
			);
			expect(rejected.name, deck).toBe('deck-rejected');
			expect(rejected.message, deck).not.toBe('');
			// 키를 눌러도 죽지 않는다
			await page.keyboard.press('ArrowRight');
			await page.keyboard.press('End');
			await expect(screen, deck).toBeVisible();
			expect(pageErrors, deck).toEqual([]);
			page.off('pageerror', onError);
		}
		// 새 판의 덱은 규칙 이름과 덱 파일 안의 자리를 함께 적는다
		await expect(page.locator('.ph-error-where code').first()).toHaveText('deck-version-newer');
		await expect(page.locator('.ph-error-message').first()).toContainText('새것');
	});

	test('없는 장면을 가리키는 구간이 자리 표시로 그려지고 덱 파일의 바이트가 그대로다', async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (error) => errors.push(error.message));
		const file = join(root, 'decks', 'edges', 'deck.json');
		const before = await readFile(file);
		expect(before.equals(Buffer.from(EDGES))).toBe(true);

		await open(page, undefined, hub.url, 'edges');
		const stops = await page.evaluate(() => window.__deck.stops());
		// 낱장 둘에 정지 자리가 하나씩, 없는 장면의 구간에 멈춤점까지 둘이다
		expect(stops).toBe(4);
		const shown = page.locator('.ph-stage:not([inert])');
		await expect(shown.locator('h1')).toHaveText('첫 낱장');
		// 모르는 전환으로 들어가는 없는 장면의 구간: 그 자리만 장면 id 를 적은 상자로 알린다
		await press(page, 'ArrowRight', 1);
		await expect(shown.locator('[data-missing-scene]')).toBeVisible();
		await expect(shown.locator('[data-missing-scene]')).toContainText('장면 no-such-scene 가 없습니다');
		await press(page, 'ArrowRight', 2);
		await expect(shown.locator('[data-missing-scene]')).toBeVisible();
		// 앞에 원본이 없는 이어 가기도 그려진다
		await press(page, 'ArrowRight', 3);
		await expect(shown.locator('h1')).toHaveText('끝 낱장');
		// 되돌아가고, 건너뛰고, 다시 읽어도 죽지 않는다
		await press(page, 'ArrowLeft', 2);
		await press(page, 'Home', 0);
		await press(page, 'End', 3);
		await page.reload();
		await ready(page);
		await expect(shown.locator('h1')).toHaveText('끝 낱장');
		await expect(page.locator('.ph-error')).toHaveCount(0);
		expect(errors).toEqual([]);

		// 발표하는 동안 덱 파일은 한 바이트도 바뀌지 않았다
		expect((await readFile(file)).equals(before)).toBe(true);
	});
});

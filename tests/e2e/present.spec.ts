import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { DeckWindow } from '../../src/slices/stage/index.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { clipboard } from '../helpers/library-e2e.ts';
import { overflowsOf } from '../helpers/overflow.ts';
import { differingPixels, differingPixelsIn, pixelChange, pixelsUnlikeCorner, type Rect } from '../helpers/png.ts';
import { recordWakes, wakes } from '../helpers/wakes.ts';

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
		/** 기록기가 모은 무대 틀의 모습. 바뀔 때마다 그때의 무대 틀 전부다 */
		__stageRecord?: { heading: string; opacity: string; order: string; inert: boolean; pan: number | null }[][];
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

/** 무대 틀 하나의 모습: 그 구간의 제목, 건 불투명도와 쌓는 차례(style), 입력을 받지 않는지, 패닝 보드면 옮겨 간 칸 수 */
type StageLook = { heading: string; opacity: string; order: string; inert: boolean; pan: number | null };

/** 지금 무대 틀 전부의 모습(놓인 차례) */
const stagesOf = (page: Page): Promise<StageLook[]> =>
	page.evaluate(() =>
		[...document.querySelectorAll<HTMLElement>('.ph-stage')].map((el) => {
			const section = el.querySelector('section');
			const pan = section instanceof HTMLElement ? section.style.getPropertyValue('--scene-pan') : '';
			return {
				heading: el.querySelector('h1, h2')?.textContent ?? '',
				opacity: el.style.opacity,
				order: el.style.zIndex,
				inert: el.hasAttribute('inert'),
				pan: pan === '' ? null : Number(pan)
			};
		})
	);

/**
 * 문서에 기록기를 심는다. 지금 모습을 먼저 적고, 그 뒤 무대 틀이 바뀔 때마다(틀이 늘거나 줄거나, style·inert 가 바뀌면) 무대 틀 전부를
 * 적는다. 전환의 첫 프레임(t = 0)은 늘 그려지므로 그 모습이 남는다
 */
const recordStages = (page: Page): Promise<void> =>
	page.evaluate(() => {
		const root = document.querySelector('.ph-stage')?.parentElement;
		if (root === null || root === undefined) throw new Error('무대 뿌리를 찾지 못했다');
		const looks: StageLook[][] = [];
		const read = (): void => {
			looks.push(
				[...root.querySelectorAll<HTMLElement>(':scope > .ph-stage')].map((el) => {
					const section = el.querySelector('section');
					const pan = section instanceof HTMLElement ? section.style.getPropertyValue('--scene-pan') : '';
					return {
						heading: el.querySelector('h1, h2')?.textContent ?? '',
						opacity: el.style.opacity,
						order: el.style.zIndex,
						inert: el.hasAttribute('inert'),
						pan: pan === '' ? null : Number(pan)
					};
				})
			);
		};
		read();
		new MutationObserver(read).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'inert'] });
		window.__stageRecord = looks;
	});

/** 들어오는 구간(입력을 받는 구간)이 위에 놓여 있을 때 그 불투명도. 그렇게 놓인 구간이 없으면 -1 이다 */
const enteringOnTop = async (page: Page): Promise<number> => {
	const entering = (await stagesOf(page)).find((s) => !s.inert);
	return entering !== undefined && entering.order === '2' ? Number(entering.opacity === '' ? '1' : entering.opacity) : -1;
};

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
 * 화면을 통째로 다시 그리게 한 뒤 찍는다.
 * Chrome 은 불투명도가 1 보다 작던 요소가 1 이 되어도 그 요소를 따로 그려 둔 면을 다시 그릴 때까지 쓰고, 멈춘 CSS 움직임도 합성 쪽이
 * 그리던 프레임을 그대로 둔다. 그 면을 거쳐 합성한 글의 가장자리는 바로 그린 것과 밝기 한두 단계가 다르다. 그래서 DOM 과 계산된 값이
 * 똑같은 두 화면(새로 연 문서와 옆 자리에서 넘어온 문서)의 픽셀이 수십 개 달라진다. 문서를 한 프레임 감췄다 다시 보이면 모두 새로
 * 그려 그 차이가 없어진다. 플레이어의 상태는 건드리지 않는다(문서의 가시성 사건이 아니라 body 의 visibility 스타일이다)
 */
async function repainted(page: Page): Promise<Buffer> {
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

/**
 * 다시 그리기가 걷어도 되는 차이의 상한. 다시 그리기는 위의 래스터 차이를 걷지만, DOM 은 맞는데 합성기가 낡은 면을 계속 보이는
 * 결함(청중이 보는 화면이 틀린 것)도 함께 걷는다. 그래서 다시 그리기 전후의 차이가 래스터 차이의 크기(밝기 몇 단계, 픽셀 몇십 개)를
 * 넘으면 실패한다
 */
const REPAINT_LIMIT = { pixels: 128, channel: 4 };

/** 전후 두 캡처의 차이가 다시 그리기의 상한 안인지 본다 */
function expectRepaintWithin(before: Buffer, after: Buffer, rect?: Rect): void {
	const change = pixelChange(before, after, rect);
	const where = `다시 그리기 전후${rect === undefined ? '' : ` ${JSON.stringify(rect)}`}: ${JSON.stringify(change)}`;
	expect(change.pixels, where).toBeLessThanOrEqual(REPAINT_LIMIT.pixels);
	expect(change.channel, where).toBeLessThanOrEqual(REPAINT_LIMIT.channel);
}

/**
 * 선 화면(시각이 흐르지 않는 화면)을 다시 그린 뒤 찍는다. 한 픽셀도 다르지 않은지 견줄 화면은 이것으로 찍는다. 다시 그리기 전에도
 * 찍어 그 차이가 상한 안인지 본다
 */
async function shot(page: Page): Promise<Buffer> {
	const before = await page.screenshot();
	const after = await repainted(page);
	expectRepaintWithin(before, after);
	return after;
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

/**
 * 문서가 숨었거나 다시 보인다고 알린다(탭을 뒤로 보냈다가 돌아온 것을 흉내 낸다). untouched 면 사용자가 방금 누른 것이 없는 때에 알린다.
 * 누른 효력은 몇 초 이어지고, WebKit 은 evaluate 도 누른 것으로 친다. 그래서 효력이 다할 때까지 문서 안에서 기다린다
 */
const setHidden = (page: Page, hidden: boolean, untouched = false): Promise<void> =>
	page.evaluate(async (o) => {
		while (o.untouched && navigator.userActivation.isActive) await new Promise((done) => setTimeout(done, 100));
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (o.hidden ? 'hidden' : 'visible') });
		Object.defineProperty(document, 'hidden', { configurable: true, get: () => o.hidden });
		document.dispatchEvent(new Event('visibilitychange'));
	}, { hidden, untouched });

const isFullscreen = (page: Page): Promise<boolean> =>
	page.evaluate(() => {
		const prefixed: unknown = Reflect.get(document, 'webkitFullscreenElement');
		return (document.fullscreenElement ?? null) !== null || (prefixed !== undefined && prefixed !== null);
	});

test.describe('휴대폰 발표', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

	test('오른쪽과 왼쪽을 탭하면 한 자리씩 왕복하고 단추는 따로 동작한다', async ({ page }) => {
		await open(page);
		await page.touchscreen.tap(310, 420);
		await ready(page);
		expect(await placeOf(page)).toBe(1);
		await page.evaluate(() => {
			const button = document.createElement('button');
			button.style.cssText = 'position:fixed;top:10px;right:10px;z-index:10';
			button.textContent = '열기';
			button.onclick = () => { button.textContent = '열림'; };
			document.body.append(button);
		});
		await page.getByRole('button', { name: '열기', exact: true }).tap();
		await expect(page.getByRole('button', { name: '열림' })).toBeVisible();
		await ready(page);
		expect(await placeOf(page)).toBe(1);
		await page.touchscreen.tap(80, 420);
		await ready(page);
		expect(await placeOf(page)).toBe(0);
	});

	for (const [name, width, height] of [['휴대폰', 390, 844], ['태블릿', 820, 1180]] as const) {
		test(`${name}에서 가운데를 탭하면 단추만 보이고, 가장자리를 탭하면 단추 없이 넘어간다`, async ({ page }) => {
			await page.setViewportSize({ width, height });
			await open(page);
			const button = page.getByRole('button', { name: /발표자 보기/ });
			await page.touchscreen.tap(width / 2, height / 2);
			await expect(button).toHaveCSS('opacity', '1');
			expect(await placeOf(page)).toBe(0);
			await page.touchscreen.tap(width / 2, height / 2);
			await expect(button).toHaveCSS('opacity', '0');
			await page.touchscreen.tap(width - 30, height / 2);
			await ready(page);
			expect(await placeOf(page)).toBe(1);
			await expect(button).toHaveCSS('opacity', '0');
			await page.touchscreen.tap(30, height / 2);
			await ready(page);
			expect(await placeOf(page)).toBe(0);
		});
	}

	for (const [name, width, height] of [['세로로', 390, 844], ['가로로', 844, 390], ['작은 화면을 가로로', 568, 320]] as const) {
		test(`${name} 든 휴대폰에서 요청을 적는 칸은 단추와 누른 결과를 가리지 않고, 같은 단추로 여닫는다`, async ({ page }) => {
			await page.setViewportSize({ width, height });
			await open(page);
			const request = page.getByRole('button', { name: '요청 남기기' });
			const field = page.getByRole('textbox', { name: '요청 내용' });
			await page.touchscreen.tap(width / 2, height / 2);
			await request.tap();
			const form = page.locator('form.ph-request');
			const toggle = form.locator('[data-request-act="toggle"]');
			const move = form.locator('[data-request-act="move"]');
			await expect(form).toHaveAttribute('data-collapsed', '');
			await expect(field).toBeHidden();
			await expect(toggle).toHaveText('글 쓰기');
			const cancel = form.locator('[data-request-act="cancel"]');
			for (const part of [form, form.locator('.ph-request-name'), move, toggle, cancel]) {
				await expect(part).toBeInViewport({ ratio: 1 });
			}
			/** 칸에 가려진 단추와 안내, 그리고 화면 밖으로 나간 것 */
			const hidden = () => page.evaluate(() => {
				const box = document.querySelector('.ph-request')?.getBoundingClientRect();
				if (box === undefined) throw new Error('요청을 적는 칸이 없다');
				const parts = [...document.querySelectorAll('.ph-control, .ph-control-note:not(:empty)')].map((part) => ({
					name: part.getAttribute('aria-label') ?? part.className, rect: part.getBoundingClientRect()
				}));
				return {
					covered: parts.filter(({ rect: r }) => r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top).map(({ name }) => name),
					outside: [{ name: 'ph-request', rect: box }, ...parts]
						.filter(({ rect: r }) => r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight).map(({ name }) => name)
				};
			});
			expect(await hidden()).toEqual({ covered: [], outside: [] });
			const start = await form.boundingBox();
			if (!start) throw new Error('접힌 요청 칸이 없다');
			await move.tap();
			const moved = await form.boundingBox();
			if (!moved) throw new Error('옮긴 요청 칸이 없다');
			if (width > height) expect(moved.x).toBeGreaterThan(start.x);
			else expect(moved.y + moved.height).toBeLessThan(start.y);
			expect(await hidden()).toEqual({ covered: [], outside: [] });
			await toggle.tap();
			await expect(field).toBeFocused();
			await expect(toggle).toHaveText('접기');
			expect(await hidden()).toEqual({ covered: [], outside: [] });
			// 복사한 결과는 잠깐 뜬다. 클립보드를 막은 브라우저에서도 못 했다는 글이 뜬다
			await page.getByRole('button', { name: '에이전트용 주소 복사' }).tap();
			await expect(page.locator('.ph-control-note')).not.toBeEmpty();
			expect(await hidden()).toEqual({ covered: [], outside: [] });
			await request.tap();
			await expect(field).toBeHidden();
			await expect(form).toBeHidden();
			await request.tap();
			await expect(form).toHaveAttribute('data-collapsed', '');
			const layer = page.locator('.ph-pointing');
			const picture = await layer.boundingBox();
			if (!picture) throw new Error('가리킬 그림이 없다');
			await layer.tap({ position: { x: 20, y: 20 } });
			await expect(form).toHaveAttribute('data-summary', '');
			expect(await hidden()).toEqual({ covered: [], outside: [] });
			await toggle.tap();
			await form.locator('[data-mark-act="reselect"]').tap();
			await expect(form).toHaveAttribute('data-collapsed', '');
			await expect(form.locator('.ph-request-reselect')).toBeVisible();
			expect(await hidden()).toEqual({ covered: [], outside: [] });
			await move.tap();
			await layer.tap({ position: { x: picture.width - 20, y: 20 } });
			await expect(form.locator('.ph-request-reselect')).toBeHidden();
			await toggle.tap();
			await expect(field).toHaveValue('①');
			await expect(layer.locator('.ph-mark')).toHaveCount(1);
			await toggle.tap();
			await cancel.tap();
			await expect(form).toBeHidden();
			expect(await placeOf(page)).toBe(0);
		});
	}

	test('가로로 쓸면 방향에 따라 넘기고 세로 움직임은 무시한다', async ({ page }) => {
		await open(page);
		/** 양쪽 엔진에서 같은 시작점과 끝점으로 한 손가락의 이동을 보낸다. */
		const swipe = async (x: number, y: number): Promise<void> => {
			await page.evaluate(([endX, endY]) => {
				for (const name of ['touchstart', 'touchmove', 'touchend']) {
					const point = { identifier: 1, clientX: name === 'touchstart' ? 195 : endX, clientY: name === 'touchstart' ? 420 : endY };
					const event = new Event(name, { bubbles: true, cancelable: true });
					Object.assign(event, { touches: name === 'touchend' ? [] : [point], changedTouches: [point] });
					document.body.dispatchEvent(event);
				}
			}, [x, y]);
			await ready(page);
		};
		await swipe(65, 430);
		expect(await placeOf(page)).toBe(1);
		await swipe(210, 250);
		expect(await placeOf(page)).toBe(1);
		await swipe(325, 410);
		expect(await placeOf(page)).toBe(0);
	});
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

	test('첫 자리에 서 있는 동안 남은 구간을 미리 받아, 허브와 끊긴 뒤에도 끝까지 넘긴다', async ({ page, context, browserName }) => {
		test.skip(browserName === 'webkit', 'WebKit은 fetch로 받아 둔 스타일을 끊긴 뒤에 쓰지 않는다');
		await open(page);
		await page.waitForFunction(() => {
			const boot = JSON.parse(document.getElementById('ph-boot')?.textContent ?? '{}');
			const loaded = new Set(performance.getEntriesByType('resource').map((entry) => new URL(entry.name).pathname));
			const text = JSON.stringify(boot.deck);
			const used = Object.entries<{ js: string; css: string[] }>(boot.scenes).filter(([id]) => text.includes(`"scene":"${id}"`));
			const image = /"image":"media:([0-9a-f]{64})"/.exec(text)?.[1];
			return used.length > 2 && loaded.has(`/media/${image}`) && used.every(([, scene]) => [scene.js, ...scene.css].every((url) => loaded.has(url)));
		});
		await context.setOffline(true);
		for (let at = 1; at <= LAST; at++) await press(page, 'ArrowRight', at);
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
			// 머무는 화면은 시각이 흘러 화면 전체로는 다시 그리기 전후를 견줄 수 없다. 진행도로만 정해지는 단계 칸 안에서 견준다
			const before = await page.screenshot();
			const arrived = await repainted(page);
			const want = reference[at];
			if (want === undefined) throw new Error(`자리 ${at} 의 기준 화면이 없다`);
			expect(parts, `자리 ${at}`).toEqual(want.parts);
			for (const rect of stationRects(parts, view)) {
				expectRepaintWithin(before, arrived, rect);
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
		// 앞으로 가서 닿으면 머무는 동안 시각이 흘러(영상이 돈다) 화면이 기준 화면에서 멀어진다. 기준 화면과 같은 방식(다시 그린 뒤)으로
		// 찍어, 래스터 차이가 아니라 화면이 정말 흐른 것만 센다. 흐르는 화면이라 다시 그리기 전후는 견주지 않는다
		await open(page, 6);
		await press(page, 'ArrowRight', 7);
		await expect.poll(async () => differingPixels(await repainted(page), reference)).toBeGreaterThan(0);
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

	test('영상이 있는 자리로 잇달아 두 번 건너뛰어도 ready 는 영상 탐색이 끝난 뒤에 끝난다', async ({ page }) => {
		const errors = watchErrors(page);
		await open(page, 6);
		const result = await page.evaluate(async (at) => {
			const outcome = (sought: Promise<void>): Promise<string> =>
				sought.then(
					() => 'resolved',
					(reason: unknown) => (reason instanceof Error ? reason.name : 'unknown')
				);
			// 앞 seek 의 영상 탐색이 끝나기 전에 같은 자리로 다시 간다
			const first = outcome(window.__deck.seek(at));
			const second = outcome(window.__deck.seek(at));
			await window.__deck.ready();
			const el = document.querySelector('.ph-stage:not([inert]) video');
			const video = el instanceof HTMLVideoElement ? { seeking: el.seeking, time: el.currentTime } : null;
			return { first: await first, second: await second, video };
		}, LAST);
		expect(result).toMatchObject({ first: 'resolved', second: 'resolved', video: { seeking: false } });
		expect(result.video?.time).toBeCloseTo(0.5, 1);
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

	test('단추로 청중이 보는 슬라이드의 에이전트용 주소를 복사하고, 그 주소는 편집기의 같은 자리를 연다', async ({ page, baseURL }) => {
		const copied = await clipboard(page);
		// 넷째 구간(board-life)의 첫 멈춤점
		await open(page, 7);
		// 클립보드 대신은 open 이 거치는 빈 문서에서 오류를 낸다(빈 문서에는 클립보드가 없다). 발표 문서를 연 뒤부터 모은다
		const errors = watchErrors(page);
		const button = page.getByRole('button', { name: '에이전트용 주소 복사' });
		await expect(button).toHaveCSS('opacity', '0');
		await page.mouse.move(400, 300);
		await button.click();
		await expect(page.getByText('4번 슬라이드의 주소를 복사했습니다', { exact: true })).toBeVisible();
		const edit = `${baseURL}/decks/demo/edit?segment=board-life&beat=1`;
		expect(copied).toEqual([
			`덱 「작은 규칙이 만드는 무늬」 (decks/demo/deck.json)\n- 4번 「${BOARD}」 · 컴포넌트 pan-board · segments[3] · id board-life\n  ${edit}\n`
		]);
		// 단추를 누른 뒤에도 문서의 키가 덱을 넘기고, 넘기면 마우스가 단추 위에 있어도 단추와 글이 사라진다
		await press(page, 'ArrowRight', 8);
		await expect(button).toHaveCSS('opacity', '0');
		await expect(page.locator('.ph-control-note')).toBeEmpty();
		expect(errors).toEqual([]);
		await page.goto('about:blank');
		await page.goto(edit);
		await expect(page.locator('[data-segment-id="board-life"]')).toHaveAttribute('aria-current', 'true');
		await expect(page.locator('[data-stop-grid="board-life"] [data-stop="7"]')).toHaveAttribute('aria-pressed', 'true');
		await expect(page).toHaveURL(edit);
	});

	test('단추에 마우스를 올려 두면 이름이 옅게 뜨고, 벗어나거나 눌러 결과가 나오면 걷힌다', async ({ page }) => {
		const errors = watchErrors(page);
		await open(page, 0);
		await clipboard(page);
		const tip = (name: string): Promise<string[]> => page.locator(`button.${name}`).evaluate((button) => {
			const { content, opacity } = getComputedStyle(button, '::after');
			return [content, opacity];
		});
		await page.mouse.move(400, 300);
		expect(await tip('ph-presenter-open')).toEqual(['"발표자 보기 (P)"', '0']);
		await page.locator('button.ph-presenter-open').hover();
		await expect.poll(() => tip('ph-presenter-open')).toEqual(['"발표자 보기 (P)"', '1']);
		await page.locator('button.ph-slide-reference').hover();
		await expect.poll(() => tip('ph-slide-reference')).toEqual(['"에이전트용 주소 복사"', '1']);
		await expect.poll(() => tip('ph-presenter-open')).toEqual(['"발표자 보기 (P)"', '0']);
		await page.locator('button.ph-slide-reference').click();
		await expect(page.getByText('1번 슬라이드의 주소를 복사했습니다', { exact: true })).toBeVisible();
		expect((await tip('ph-slide-reference'))[0]).toBe('none');
		expect(errors).toEqual([]);
	});

	test('마우스가 단추 위에 있어도 H 키로 숨기고, 다시 누를 때까지 마우스를 움직여도 나오지 않는다', async ({ page }) => {
		const errors = watchErrors(page);
		await open(page, 0);
		const button = page.locator('button.ph-fullscreen');
		await page.mouse.move(400, 300);
		await button.hover();
		await expect(button).toHaveCSS('opacity', '1');
		await page.keyboard.press('KeyH');
		await expect(button).toHaveCSS('opacity', '0');
		await page.mouse.move(420, 320);
		await page.mouse.move(440, 340);
		// 숨긴 채로도 덱을 넘기고, 넘긴 뒤에도 숨어 있다
		await press(page, 'ArrowRight', 1);
		await page.mouse.move(460, 360);
		await expect(button).not.toHaveAttribute('data-shown', '');
		await expect(button).toHaveCSS('opacity', '0');
		await page.keyboard.press('KeyH');
		await expect(button).toHaveCSS('opacity', '1');
		// 키보드 초점이 있어 보이던 단추도 숨는다
		await button.focus();
		await page.keyboard.press('Shift');
		await page.keyboard.press('KeyH');
		await expect(button).not.toBeFocused();
		await expect(button).toHaveCSS('opacity', '0');
		expect(errors).toEqual([]);
	});

	test('발표하는 동안 기기의 화면을 켜 두고, 가렸다 다시 보이면 또 켜 둔다. 찍는 문서와 발표자 보기는 켜 두지 않는다', async ({ page, browserName }) => {
		const errors = watchErrors(page);
		await recordWakes(page);
		await open(page, 0);
		// Safari(WebKit)는 사용자가 이 문서에서 무엇을 누른 뒤에만 받아 준다
		if (browserName !== 'webkit') await expect.poll(() => wakes(page)).toEqual([true]);
		// 덱을 넘기지 않는 클릭에서도 청한다
		await page.mouse.click(400, 300);
		await expect.poll(() => wakes(page)).toEqual([true]);
		expect(await placeOf(page)).toBe(0);
		// 문서가 가려지면 브라우저가 거둔다
		await page.evaluate(() => window.__wakes?.[0]?.release());
		await setHidden(page, true);
		expect(await wakes(page)).toEqual([false]);
		// 다시 보이면, 누른 것이 없어도 또 켜 둔다
		await setHidden(page, false, true);
		await expect.poll(() => wakes(page)).toEqual([false, true]);
		for (const mode of ['capture', 'card']) {
			await page.goto(`/decks/demo/${mode}`);
			await ready(page);
			expect(await wakes(page), mode).toEqual([]);
		}
		await page.goto('/decks/demo/presenter');
		await expect(page.locator('main.ph-presenter')).toBeVisible();
		expect(await wakes(page), 'presenter').toEqual([]);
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

	// 예제 덱의 패닝 보드와 같은 칸
	const BOARD_PROPS = JSON.stringify({
		title: BOARD,
		steps: [
			'칸마다 켜짐과 꺼짐, 두 상태만 있다',
			'다음 상태는 바로 옆 이웃만 보고 정한다',
			'모든 칸이 같은 규칙을 동시에 따른다',
			'한 번의 계산을 수백 번 되풀이한다',
			'누구도 그리지 않은 무늬가 나타난다'
		],
		clip: 'media:bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449',
		caption: '살아남는 조건은 이웃 둘이나 셋, 태어나는 조건은 이웃 셋'
	});
	const BETWEEN = '사이 낱장';

	// 없는 장면을 가리키는 구간, 이 허브가 모르는 전환 종류, 앞에 원본이 없는 이어 가기, 원본 후보가 둘인 이어 가기가 든 덱. 들여쓰기가
	// 섞이고 끝에 줄바꿈이 없다. 정지 자리는 열둘이다:
	// 0 첫 낱장, 1·2 없는 장면의 구간, 3 끝 낱장,
	// 4·5 패닝 보드 loop-far(0 에서 0.6 까지, 씨앗 7), 6·7·8 패닝 보드 loop-near(0 에서 0.4 까지, 씨앗 1. 0.2 로 가는 멈춤점은 60초),
	// 9 사이 낱장(60초짜리 교차로 들어온다), 10·11 loop 를 이어 가는 loop-back(0.4 에서 1 까지, 씨앗 1).
	// loop-back 의 원본 후보는 앞의 같은 part 둘이고, 가장 가까운 loop-near 와만 짝이 맞는다(끝 진행도 0.4, 같은 씨앗). 더 앞의
	// loop-far 는 끝 진행도도 씨앗도 달라, 그것을 원본으로 골랐다면 짝이 맞지 않아 교차로 그린다.
	// 60초는 시험 하나의 한도보다 길다. 그 멈춤점 이동과 교차는 시험 안에서 스스로 닿지 않아, 「도중」에 누른 키를 볼 수 있다
	const EDGES = [
		'{ "v": 1, "id": "edges", "title": "가장자리",',
		'\t"canvas": { "w": 1280, "h": 720 }, "theme": "default",',
		'  "segments": [',
		'    { "id": "first", "scene": "title", "sceneVersion": 1, "seed": 1, "props": { "title": "첫 낱장" }, "beats": [] },',
		'    { "id": "gone", "scene": "no-such-scene", "sceneVersion": 1, "seed": 2, "props": { "kept": [1, 2.50, "셋"] }, "beats": [{ "at": 0.5 }],',
		'      "enter": { "kind": "wipe", "from": "left" } },',
		'    { "id": "orphan", "scene": "title", "sceneVersion": 1, "seed": 3, "props": { "title": "끝 낱장" }, "beats": [],',
		'      "enter": { "kind": "continue" }, "part": "z" },',
		`\t\t{ "id": "loop-far", "scene": "pan-board", "sceneVersion": 1, "seed": 7, "props": ${BOARD_PROPS},`,
		'\t\t  "range": [0, 0.6], "beats": [{ "at": 0.6 }], "part": "loop" },',
		`    { "id": "loop-near", "scene": "pan-board", "sceneVersion": 1, "seed": 1, "props": ${BOARD_PROPS},`,
		'      "range": [0, 0.4], "beats": [{ "at": 0.2, "dur": 60000, "ease": "linear" }, { "at": 0.4 }], "part": "loop" },',
		`    { "id": "between", "scene": "title", "sceneVersion": 1, "seed": 4, "props": { "title": "${BETWEEN}" }, "beats": [],`,
		'      "enter": { "kind": "crossfade", "dur": 60000, "ease": "linear" } },',
		`    { "id": "loop-back", "scene": "pan-board", "sceneVersion": 1, "seed": 1, "props": ${BOARD_PROPS},`,
		'      "range": [0.4, 1], "beats": [{ "at": 1 }], "enter": { "kind": "continue" }, "part": "loop" }',
		'  ] }'
	].join('\n');

	test.beforeAll(async () => {
		const content = await copyExampleContent();
		root = content.root;
		cleanup = content.cleanup;
		await writeDeck('empty', `${JSON.stringify({ v: 1, id: 'empty', title: '빈 덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [] })}\n`);
		await writeDeck('newer', `${JSON.stringify({ v: 2, id: 'newer', title: '새 판', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [], extra: true })}\n`);
		await writeDeck('edges', EDGES);
		// 같은 id 의 구간 마흔: 뒤의 서른아홉이 저마다 거절이라 오류 화면의 목록이 화면보다 길다
		const twins = Array.from({ length: 40 }, () => ({ id: 'twin', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '같은 id' }, beats: [] }));
		await writeDeck('many', `${JSON.stringify({ v: 1, id: 'many', title: '문제가 많은 덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments: twins })}\n`);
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

	test('누락 알림의 닫기에 초점이 있어도 클리커와 화면 가리기가 작동하고 Enter와 Space는 알림만 닫는다', async ({ page }) => {
		const warning = page.locator('[data-component-warning]');
		const close = warning.getByRole('button', { name: '닫기' });
		await open(page, 0, hub.url, 'edges');
		await close.focus();
		await page.keyboard.press('b');
		await expect(page.locator('.ph-cover')).toHaveAttribute('data-color', 'black');
		await page.keyboard.press('b');
		await expect(page.locator('.ph-cover')).toHaveCount(0);
		await expect(close).toBeFocused();
		await press(page, 'PageDown', 1);
		await expect(warning).toHaveCount(0);
		for (const [key, at] of [['ArrowLeft', 0], ['ArrowRight', 2], ['Enter', 1], ['Space', 1]] as const) {
			await open(page, 1, hub.url, 'edges');
			await close.focus();
			await press(page, key, at);
			await expect(warning).toHaveCount(0);
		}
	});

	test('없는 장면을 가리키는 구간이 자리 표시로 그려지고 덱 파일의 바이트가 그대로다', async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (error) => errors.push(error.message));
		const file = join(root, 'decks', 'edges', 'deck.json');
		const before = await readFile(file);
		expect(before.equals(Buffer.from(EDGES))).toBe(true);

		await open(page, undefined, hub.url, 'edges');
		const warning = page.locator('[data-component-warning]');
		await expect(warning).toContainText('2번 · no-such-scene');
		const stops = await page.evaluate(() => window.__deck.stops());
		// 낱장 셋에 정지 자리가 하나씩, 없는 장면의 구간에 멈춤점까지 둘, 패닝 보드 셋에 둘·셋·둘이다
		expect(stops).toBe(12);
		const shown = page.locator('.ph-stage:not([inert])');
		await expect(shown.locator('h1')).toHaveText('첫 낱장');
		// 모르는 전환으로 들어가는 없는 장면의 구간: 그 자리만 장면 id 를 적은 상자로 알린다
		await press(page, 'ArrowRight', 1);
		await expect(warning).toHaveCount(0);
		await expect(shown.locator('[data-missing-scene]')).toBeVisible();
		await expect(shown.locator('[data-missing-scene]')).toContainText('컴포넌트가 없습니다: no-such-scene');
		await press(page, 'ArrowRight', 2);
		await expect(shown.locator('[data-missing-scene]')).toBeVisible();
		// 앞에 원본이 없는 이어 가기도 그려진다
		await press(page, 'ArrowRight', 3);
		await expect(shown.locator('h1')).toHaveText('끝 낱장');
		// 되돌아가고, 건너뛰고, 다시 읽어도 죽지 않는다
		await press(page, 'ArrowLeft', 2);
		await press(page, 'Home', 0);
		await press(page, 'End', 11);
		await page.reload();
		await ready(page);
		await expect(shown.locator('h2')).toHaveText(BOARD);
		// 앞에 원본이 없는 이어 가기의 자리에서 다시 읽어도 그 낱장에 선다
		await open(page, 3, hub.url, 'edges');
		await page.reload();
		await ready(page);
		expect(await placeOf(page)).toBe(3);
		await expect(shown.locator('h1')).toHaveText('끝 낱장');
		await expect(page.locator('.ph-error')).toHaveCount(0);
		expect(errors).toEqual([]);

		// 발표하는 동안 덱 파일은 한 바이트도 바뀌지 않았다
		expect((await readFile(file)).equals(before)).toBe(true);
	});

	test('원본 후보가 여럿인 이어 가기는 가장 가까운 원본이 멈췄던 자리를 아래에 드러낸다', async ({ page }) => {
		const errors = watchErrors(page);
		// 사이 낱장(at 9)에서 loop-back 의 도착 화면(at 10)으로 간다
		await open(page, 9, hub.url, 'edges');
		await recordStages(page);
		await press(page, 'ArrowRight', 10);
		const looks = await page.evaluate(() => window.__stageRecord ?? []);
		// 전환의 첫 프레임(t = 0): 두 구간이 겹쳐 놓인 첫 모습
		const first = looks.find((stages) => stages.some((s) => s.order !== ''));
		const where = JSON.stringify(first);
		const entering = first?.find((s) => !s.inert);
		const leaving = first?.find((s) => s.inert && s.order !== '');
		// 짝이 맞는 이어 가기다: 들어오는 패닝 보드가 아래에 다 보이게 놓이고, 나가는 사이 낱장이 그 위를 덮는다. 원본을 loop-far 로
		// 골랐다면 짝이 맞지 않아 들어오는 구간이 위에서 짙어지는 교차가 된다
		expect(entering, where).toEqual({ heading: BOARD, opacity: '', order: '1', inert: false, pan: 2 });
		expect(leaving, where).toMatchObject({ heading: BETWEEN, order: '2', inert: true });
		// 드러난 화면은 loop-near 가 멈췄던 자리(끝 진행도 0.4, 보드가 두 칸 옮겨 간 화면)이고, 패닝 보드는 그 하나뿐이다
		expect(first?.filter((s) => s.heading === BOARD && s.opacity !== '0'), where).toHaveLength(1);
		const look = await seen(page);
		expect(look, JSON.stringify(look)).toMatchObject({ shown: 1, heading: BOARD, pan: 2 });
		expect(errors).toEqual([]);
	});

	test('교차 전환 도중의 다음은 한 칸만 더 가서 마지막 키의 자리에 선다', async ({ page }) => {
		const errors = watchErrors(page);
		// loop-near 의 끝 자리(at 8)에서 60초짜리 교차로 사이 낱장(at 9)으로 가기 시작한다
		await open(page, 8, hub.url, 'edges');
		await page.keyboard.press('ArrowRight');
		// 전환이 돌고 있다: 들어오는 낱장이 위에서 짙어지는 중이고, 아직 닿지 않았다
		await expect.poll(() => enteringOnTop(page)).toBeGreaterThan(0);
		expect(await enteringOnTop(page)).toBeLessThan(1);
		// 들어오는 낱장이 나오기 시작했으므로 해시는 가는 자리를 가리킨다
		await expect.poll(() => placeOf(page)).toBe(9);
		// 전환 도중의 다음: 전환을 끝내고 한 칸만 더 가서(at 10) 선다
		await press(page, 'ArrowRight', 10);
		const look = await seen(page);
		expect(look, JSON.stringify(look)).toMatchObject({ shown: 1, heading: BOARD, pan: 2 });
		// 겹침은 걷혔다. 사이 낱장은 숨었다
		const stages = await stagesOf(page);
		expect(stages.filter((s) => s.order !== ''), JSON.stringify(stages)).toEqual([]);
		expect(stages.find((s) => s.heading === BETWEEN), JSON.stringify(stages)).toMatchObject({ opacity: '0', inert: true });
		// 그 뒤에 기다려도 그 자리다
		await ready(page);
		expect(await placeOf(page)).toBe(10);
		expect(errors).toEqual([]);
	});

	test('멈춤점으로 가는 도중의 이전은 떠난 자리로 돌아와 그 자리의 기준 화면에 선다', async ({ page }) => {
		const errors = watchErrors(page);
		// loop-near 의 도착 화면(at 6). 해시로 바로 연 화면이 기준이다
		await open(page, 6, hub.url, 'edges');
		const warning = page.locator('[data-component-warning]');
		await expect(warning).toContainText('2번 · no-such-scene');
		await warning.getByRole('button', { name: '닫기' }).press('Enter');
		await expect(warning).toHaveCount(0);
		const reference = await shot(page);
		// 60초 걸리는 멈춤점(at 7)으로 가기 시작한다: 보드가 옮겨 가기 시작했다
		await page.keyboard.press('ArrowRight');
		await expect.poll(async () => (await seen(page)).pan ?? 0).toBeGreaterThan(0);
		await expect.poll(() => placeOf(page)).toBe(7);
		// 가는 도중의 이전: 떠난 자리(at 6)로 돌아와 선다
		await press(page, 'ArrowLeft', 6);
		const look = await seen(page);
		expect(look, JSON.stringify(look)).toMatchObject({ shown: 1, heading: BOARD, pan: 0 });
		expect(differingPixels(await shot(page), reference)).toBe(0);
		expect(errors).toEqual([]);
	});

	test('문제가 화면보다 긴 오류 화면은 초점을 받아 방향키와 PageDown 으로 목록을 굴린다', async ({ page }) => {
		await page.goto('about:blank');
		await page.goto(presentUrl(hub.url, 'many'));
		const screen = page.locator('.ph-error');
		await expect(screen).toBeVisible();
		// 화면은 본문이고 그 안의 알림은 제목과 안내뿐이다
		await expect(page.getByRole('main')).toHaveCount(1);
		await expect(page.getByRole('alert')).toHaveText('덱을 열지 못했습니다덱 파일을 고친 뒤 이 화면을 다시 불러오세요.');
		expect(await screen.locator('li').count()).toBeGreaterThan(20);
		// 목록이 화면보다 길고, 화면이 초점을 받았다
		expect(await screen.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(500);
		await expect(screen).toBeFocused();
		const top = (): Promise<number> => screen.evaluate((el) => el.scrollTop);
		expect(await top()).toBe(0);
		// WebKit은 키를 누르고 있는 동안 굴린다. 첫 프레임보다 먼저 떼면 굴리지 않으므로 사람이 누르는 만큼 누른다.
		const held = { delay: 100 };
		const scrolled = await screen.evaluateHandle((el) => ({
			end: new Promise<void>((done) => el.addEventListener('scrollend', () => done(), { once: true }))
		}));
		await page.keyboard.press('ArrowDown', held);
		await expect.poll(top).toBeGreaterThan(0);
		// Chrome은 앞의 굴리기가 끝날 무렵에 누른 키를 버리기도 한다. 다 굴린 뒤에 다음 키를 누른다.
		await scrolled.evaluate((o) => o.end);
		const down = await top();
		await page.keyboard.press('PageDown', held);
		await expect.poll(top).toBeGreaterThan(down);
	});
});

test('발표 글꼴이 한도를 넘으면 응답을 기다리지 않고 첫 화면과 입력을 준비한다', async ({ page, browserName }) => {
	const errors = watchErrors(page);
	const timeout = 1000;
	// 실제 발표 부트에서 글꼴 한도만 줄인다. Chrome은 진행 중인 글꼴 요청이 끝나야 창의 load를 보낸다.
	await page.route('**/decks/demo/present', async (route) => {
		const response = await route.fetch();
		const body = (await response.text()).replace('id="ph-boot">{', `id="ph-boot">{"fontTimeoutMs":${timeout},`);
		await route.fulfill({ response, body });
	});
	const release = Promise.withResolvers<void>();
	const requested = page.waitForRequest('**/*.woff2');
	await page.route('**/*.woff2', async (route) => {
		await release.promise;
		await route.continue();
	});
	const chunks: string[] = [];
	page.on('request', (request) => {
		if (request.url().includes('/scenes/') && request.resourceType() === 'script') chunks.push(request.url());
	});
	// Chrome에서는 목록에서 빠진 글꼴도 document.fonts.ready를 막는다. 그 약속을 기다리는 Playwright 대신 같은 뷰포트를 직접 찍는다.
	const capture = async () => {
		if (browserName !== 'chromium') return page.screenshot();
		const session = await page.context().newCDPSession(page);
		try {
			const { data } = await session.send('Page.captureScreenshot', { format: 'png' });
			return Buffer.from(data, 'base64');
		} finally {
			await session.detach();
		}
	};
	try {
		await page.goto(presentUrl('', 'demo'), { waitUntil: 'domcontentloaded' });
		await requested;
		await expect(page.locator('.ph-stage:not([inert])').getByText(BOARD)).toBeVisible({ timeout: timeout + 2000 });
		await ready(page);
		await expectStop(page, 0);
		expect(await placeOf(page)).toBe(0);
		const initial = [...chunks];
		expect(initial.filter((url) => url.includes('/pan-board-'))).toHaveLength(1);
		expect(initial.filter((url) => url.includes('/title-'))).toHaveLength(1);
		await press(page, 'ArrowRight', 1);
		await press(page, 'ArrowLeft', 0);
		const first = await capture();
		const response = page.waitForResponse('**/*.woff2');
		release.resolve();
		await (await response).finished();
		await page.waitForLoadState('load');
		await ready(page);
		expect(differingPixels(await capture(), first)).toBe(0);
		expect(chunks).toEqual(initial);
		expect(errors).toEqual([]);
	} finally {
		release.resolve();
	}
});

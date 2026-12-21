/** 실제 무대에서 모핑과 이어 가기의 기준 화면·중간 합성·취소 및 허브로 돌아오는 진단을 함께 본다. */
import { expect, test, type Frame, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { ready } from '../helpers/baked-deck.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { morphContent } from '../helpers/morph.ts';
import { compareTransitionStops } from '../helpers/transition-stops.ts';

let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;
test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	await morphContent(content.root);
	hub = await startHub({ content: content.root, env: { HUB_TEST_PAGES: '1' } });
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

declare global {
	interface Window {
		__orbitTime: number;
		__transitions: unknown[];
		__landings: number[];
	}
}

test.use({ viewport: { width: 1280, height: 720 } });
test.beforeEach(async ({ page }) => {
	// 실제 CSS 애니메이션과 글꼴, 화면 갱신은 브라우저에 맡긴다. 재생 틱의 시각만 고정한다.
	await page.addInitScript(() => {
		window.__orbitTime = 1000;
		performance.now = () => window.__orbitTime;
		window.__transitions = [];
		window.__landings = [];
		window.addEventListener('message', (event) => {
			if (event.source !== document.querySelector('iframe')?.contentWindow || event.origin !== location.origin) return;
			if (event.data?.type === 'transition') window.__transitions.push(event.data);
			if (event.data?.type === 'stop') window.__landings.push(event.data.at);
		});
	});
});

/** 첫 틱은 시작 시각만 잡는다. 같은 시각에도 실제 재생 프레임을 두 번 이상 그린다. */
async function advance(view: Page | Frame, ms: number) {
	await view.evaluate(async (delta) => {
		const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
		await frame();
		await frame();
		window.__orbitTime += delta;
		await frame();
		await frame();
	}, ms);
}

/** 발표 창의 첫 기준 화면에서 움직여 머문다. 그 시각이 다음 전환에 섞이면 띠가 달라진다. */
async function dwell(page: Page, id: string) {
	await page.goto(hub.url + '/decks/' + id + '/present');
	await ready(page);
	await page.keyboard.press('ArrowRight');
	await advance(page, 1000);
	await ready(page);
	await advance(page, 750);
	await expect(page.locator('[data-phase="active"]')).toHaveAttribute('data-time', '1.75');
}

/** PNG 메타데이터와 무관하게 같은 엔진이 그린 모든 RGBA 바이트를 견준다. */
const pixels = async (page: Page) => PNG.sync.read(await page.screenshot()).data;

/** 1280×720 발표 창에서 그림의 안쪽을 읽어 복제본과 원래 자리의 잔상을 구별한다. */
function color(data: Buffer, x: number, y: number) {
	const offset = 4 * (1280 * y + x);
	return [...data.subarray(offset, offset + 3)];
}

/** 전환의 양쪽 그림이 같은 중간 사각형에 겹치며 반대 방향으로 옅어진다. */
async function pair(page: Page, name: string, box: number[]) {
	for (const side of ['entering', 'leaving']) {
		const layer = page.locator(`.ph-morph [data-morph-anchor="${name}"][data-morph-side="${side}"]`);
		await expect(layer).toHaveCSS('opacity', side === 'entering' ? '0.25' : '0.75');
		const bounds = await layer.evaluate((el) => {
			const { x, y, width, height } = el.getBoundingClientRect();
			return [x, y, width, height];
		});
		for (const [i, value] of box.entries()) expect(bounds[i]).toBeCloseTo(value, 1);
	}
}

/** 고정된 t에서 그리기가 거듭되어도, 이동을 취소하고 다시 시작해도 같은 그림이어야 한다. */
async function repeat(page: Page, kind: 'morph' | 'continue', expected: Buffer) {
	await advance(page, 0);
	expect((await pixels(page)).equals(expected)).toBe(true);
	await page.keyboard.press('ArrowLeft');
	await ready(page);
	await expect(page.locator('.ph-morph')).toHaveCount(0);
	const original = await pixels(page);
	expect(original.equals(expected)).toBe(false);
	await page.keyboard.press('ArrowRight');
	if (kind === 'morph') await expect(page.locator('.ph-morph')).toHaveCount(1);
	await advance(page, kind === 'morph' ? 250 : 500);
	expect((await pixels(page)).equals(expected)).toBe(true);
	return original;
}

for (const kind of ['dom', 'canvas']) {
	test(kind + ' 두 짝이 기준 화면에서 함께 움직이고 취소·다시 시작·도착 때 원본을 복구한다', async ({ page }) => {
		await dwell(page, kind + '-move');
		const originals = page.locator('.ph-stage [data-anchor], .ph-stage canvas');
		const nodes = await originals.elementHandles();
		expect(nodes).toHaveLength(kind === 'dom' ? 4 : 2);
		await page.keyboard.press('ArrowRight');
		await expect(page.locator('.ph-morph')).toHaveCSS('pointer-events', 'none');
		await advance(page, 250);
		await pair(page, 'heading', [280, 140, 180, 90]);
		await pair(page, 'mark', [840, 480, 90, 80]);
		await expect(page.locator('[data-phase="leaving"]')).toHaveAttribute('data-time', '1');
		await expect(page.locator('[data-phase="entering"]')).toHaveAttribute('data-time', '0');
		if (kind === 'dom') {
			expect(await page.locator('.orbit').evaluate((el) => el.getAnimations().map((a) => [a.playState, a.currentTime])))
				.toEqual([['paused', 1000]]);
		}
		const mid = await pixels(page);
		const background = color(mid, 10, 400);
		for (const [x, y] of [[160, 150], [1000, 320], [1080, 540], [300, 460]]) {
			expect(color(mid, x, y)).toEqual(background);
		}
		expect(color(mid, 400, 200)[0]).toBeGreaterThan(150);
		expect(color(mid, 890, 520)[1]).toBeGreaterThan(150);
		expect(color(mid, 200, 660)[0]).toBeGreaterThan(150);
		const restored = await repeat(page, 'morph', mid);
		expect(color(restored, 160, 150)).toEqual([240, 32, 48]);
		expect(color(restored, 1080, 540)).toEqual([32, 240, 48]);
		await advance(page, 750);
		await ready(page);
		await expect(page.locator('.ph-morph')).toHaveCount(0);
		for (const node of nodes) expect(await node.evaluate((el) => el instanceof Element && el.isConnected && !!el.closest('.ph-stage'))).toBe(true);
		const end = await pixels(page);
		expect(color(end, 1000, 320)).toEqual([240, 32, 48]);
		expect(color(end, 300, 460)).toEqual([32, 240, 48]);
	});

	test(kind + ' 이어 가기는 앞부분에 머문 시간과 무관하게 같은 시각·씨앗에서 다시 시작한다', async ({ page }) => {
		await dwell(page, kind + '-continue');
		await page.keyboard.press('ArrowRight');
		await ready(page);
		await page.keyboard.press('ArrowRight');
		await advance(page, 0);
		const entering = page.locator('[data-phase="entering"]');
		await expect(entering).toHaveAttribute('data-progress', '0.5');
		await expect(entering).toHaveAttribute('data-seed', '40');
		await expect(entering).toHaveAttribute('data-time', '1');
		await advance(page, 500);
		await expect(page.locator('.ph-stage[inert]:has([data-phase="leaving"])')).toHaveCSS('opacity', '0.5');
		const mid = await pixels(page);
		await repeat(page, 'continue', mid);
		await advance(page, 500);
		await ready(page);
		await expect(page.locator('[data-phase="active"]')).toHaveAttribute('data-progress', '0.5');
		await page.evaluate(() => window.__deck.seek(3));
		await ready(page);
		const end = await pixels(page);
		await page.evaluate(() => window.__deck.seek(1));
		await ready(page);
		expect((await pixels(page)).equals(end)).toBe(true);
	});
}

/** 실제 허브의 덮개에 키를 보낸다. 도착 답과 전환 판정을 별도로 모은다. */
async function embed(page: Page, id: string, at = 1) {
	await page.goto(`${hub.url}/test-pages/embed?deck=${id}&at=${at}`);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', String(at));
	const frame = await (await page.locator('iframe').elementHandle())?.contentFrame();
	if (!frame) throw new Error('무대 문서가 없다');
	await page.locator('[data-slot="covered-frame-cover"]').focus();
	await page.evaluate(() => { window.__landings = []; });
	await page.keyboard.press('ArrowRight');
	return frame;
}

/** 전환이 확정되면 한 번만 온다. 도착·취소 이전에 정지 답이 새지 않아야 한다. */
async function decision(page: Page, actual: 'morph' | 'continue' | 'crossfade', requested = 'morph') {
	await expect.poll(() => page.evaluate(() => window.__transitions)).toEqual([expect.objectContaining({
		type: 'transition', seq: expect.any(Number), move: expect.any(Number), segment: requested === 'morph' ? 'board' : 'back',
		requested, actual, reason: actual === 'crossfade' ? expect.stringMatching(/\S/) : null
	})]);
	expect(await page.evaluate(() => window.__landings)).toEqual([]);
}

/** 합성이 없어도 두 무대가 그대로 있어야 한다. 이어 가기와 교차는 위에 놓이는 쪽이 반대다. */
async function cross(frame: Frame) {
	await advance(frame, 500);
	await expect(frame.locator('.ph-morph')).toHaveCount(0);
	const upper = frame.locator('.ph-stage:not([inert])');
	await expect(upper).toHaveCSS('opacity', '0.5');
	await expect(upper).toHaveCSS('z-index', '2');
	await expect(frame.locator('.ph-stage[inert][style*="z-index: 1"]')).toHaveCSS('opacity', '1');
}

for (const kind of ['dom', 'canvas']) {
	test(kind + ' 도착 화면에서 빠진 한 짝만 제외하고 그 원본은 배경과 함께 사라진다', async ({ page }) => {
		const frame = await embed(page, kind + '-partial');
		await decision(page, 'morph');
		await advance(frame, 500);
		expect(await page.evaluate(() => window.__transitions)).toMatchObject([{
			matched: ['heading'], excluded: [{ name: 'mark', reason: expect.stringMatching(/\S/) }]
		}]);
		await expect(frame.locator('[data-morph-anchor="heading"]')).toHaveCount(2);
		await expect(frame.locator('[data-morph-anchor="mark"]')).toHaveCount(0);
		const shot = PNG.sync.read(await page.locator('iframe').screenshot());
		// 축소된 무대에서 원래 초록 면의 가운데를 읽는다. 그 면까지 가리면 배경색만 남는다.
		const offset = (Math.round(shot.height * 540 / 720) * shot.width + Math.round(shot.width * 1080 / 1280)) * 4;
		expect(shot.data[offset + 1]).toBeGreaterThan(120);
		await advance(frame, 500);
		await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '2');
		expect(await page.evaluate(() => window.__transitions)).toHaveLength(1);
	});
}

test('두 짝이 모두 없거나 준비가 거절돼도 그린 두 화면을 교차한다', async ({ page }) => {
	for (const id of ['none', 'reject']) {
		const frame = await embed(page, id);
		await decision(page, 'crossfade');
		await cross(frame);
		await expect(frame.locator('.ph-stage canvas')).toHaveCount(2);
		if (id === 'none') {
			expect(await page.evaluate(() => window.__transitions)).toMatchObject([{
				matched: [], excluded: ['heading', 'mark'].map((name) => ({ name, reason: expect.stringMatching(/\S/) }))
			}]);
		}
	}
});

test('순서가 바뀌면 교차하고 같은 구간을 제자리에 놓으면 두 짝이 살아난다', async ({ page }) => {
	await crossAfterMove(page);
	const frame = await embed(page, 'restored', 2);
	await decision(page, 'morph');
	await advance(frame, 500);
	await expect(frame.locator('.ph-morph [data-morph-anchor]')).toHaveCount(4);
	expect(await page.evaluate(() => window.__transitions)).toMatchObject([{ matched: ['heading', 'mark'], excluded: [] }]);
});

/** 사이 장면을 끼워도 원래 모핑을 요청한다. 선언 단계의 불일치에는 수집 실패가 없다. */
async function crossAfterMove(page: Page) {
	const frame = await embed(page, 'moved', 2);
	await decision(page, 'crossfade');
	await cross(frame);
	expect(await page.evaluate(() => window.__transitions)).toMatchObject([{ matched: [], excluded: [] }]);
}

test('같은 부분을 이어 갈 때 씨앗이 다른 경우에만 교차로 바꿔 알린다', async ({ page }) => {
	const mismatch = await embed(page, 'seed', 2);
	await decision(page, 'crossfade', 'continue');
	await cross(mismatch);
	const match = await embed(page, 'canvas-continue', 2);
	await decision(page, 'continue', 'continue');
	await advance(match, 500);
	await expect(match.locator('.ph-stage:not([inert])')).toHaveCSS('z-index', '1');
});

test('준비 지연은 전환 시간을 깎지 않고 마지막 자리로 연타해도 한 번만 도착한다', async ({ page }) => {
	const frame = await embed(page, 'delay');
	const waiting = frame.locator('canvas[data-waiting]');
	await expect(waiting).toHaveCount(1);
	await advance(frame, 2000);
	expect(await page.evaluate(() => [window.__transitions, window.__landings])).toEqual([[], []]);
	await expect(frame.locator('.ph-morph')).toHaveCount(0);
	await waiting.dispatchEvent('release');
	await decision(page, 'morph');
	await advance(frame, 500);
	await expect(frame.locator('[data-morph-anchor="mark"][data-morph-side="entering"]')).toHaveCSS('opacity', '0.5');
	await page.keyboard.press('ArrowRight');
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '2');
	await expect(frame.locator('.ph-morph')).toHaveCount(0);
	await advance(frame, 1000);
	expect(await page.evaluate(() => window.__landings)).toEqual([2]);
	expect(await page.evaluate(() => window.__transitions)).toHaveLength(1);
});

test('준비 중 이전과 다음 연타가 취소한 이동은 늦게 끝나도 합성과 답을 남기지 않는다', async ({ page }) => {
	const frame = await embed(page, 'delay');
	const waiting = frame.locator('canvas[data-waiting]');
	await expect(waiting).toHaveCount(1);
	await page.keyboard.press('ArrowLeft');
	await expect.poll(() => page.evaluate(() => window.__landings)).toEqual([1]);
	await waiting.dispatchEvent('release');
	await advance(frame, 1000);
	await expect(frame.locator('[data-phase="active"]')).toHaveAttribute('data-progress', '0.5');
	await page.keyboard.press('ArrowRight');
	await expect(waiting).toHaveCount(1);
	await page.keyboard.press('ArrowRight');
	await expect(frame.locator('[data-phase="active"]')).toHaveAttribute('data-progress', '0');
	await waiting.dispatchEvent('release');
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '2');
	await advance(frame, 1000);
	await expect(frame.locator('.ph-morph')).toHaveCount(0);
	expect(await page.evaluate(() => window.__landings)).toEqual([1, 2]);
	expect(await page.evaluate(() => window.__transitions)).toEqual([]);
});

for (const kind of ['dom', 'canvas']) {
	for (const transition of ['move', 'continue']) {
		const id = kind + '-' + transition;
		test(id + ' 덱의 모든 정지 자리에서 두 완성본의 RGBA가 허브와 같다', async ({ browserName }, info) => {
			const stops = ['front', 'front', 'board'];
			if (transition === 'continue') stops.push('back', 'back');
			await compareTransitionStops(info, browserName, hub.url, content.root, id, 720, stops);
		});
	}
}

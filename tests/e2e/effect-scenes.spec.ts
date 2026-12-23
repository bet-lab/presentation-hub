import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { repaintInPage } from '../../src/platform/capture-browser.server.ts';
import { CANVASES, FOUR, LAST, LONG_QUESTION, SEVEN, SHORT_QUESTION, THEMES, writeEffectDecks } from '../fixtures/effect-scenes.ts';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { overflowsOf } from '../helpers/overflow.ts';
import { pageText, readPdf } from '../helpers/pdf.ts';
import { differingPixels } from '../helpers/png.ts';

// 효과 장면 셋(key-question, comparison, timeline)을 두 캔버스와 두 엔진에서 본다. 예제 내용의 사본에 덱을 써 넣고 그 사본으로 허브
// 하나를 띄워 파일 전체가 함께 쓴다. 창을 캔버스 크기로 두므로 화면의 px 이 논리 캔버스 px 다. 도착 신호는 캡처 창구의 ready() 다.
// 되감기 불변식의 기준 화면은 캡처 문서가 그 자리로 건너뛰어 그린 화면이다. 앞으로 재생해 닿은 화면은 머무는 동안 장면 시각이 흐르므로,
// 시각으로 도는 두 가지(질문 뒤의 점, 지금 표시의 고리)만 양쪽에서 감추고 나머지 화면 전부를 비교한다.
// 화소까지 비교하는 덱의 그림은 절반보다 작게 줄지 않게 둔다. Chrome 은 절반 아래로 줄인 그림을 문서를 열 때마다 두 가지 가운데
// 하나로 다시 뽑아, 같은 화면도 그림의 화소가 달라진다(two-column 의 1280px 그림도 같다).

const MOVING = '.ph-stage .field, .ph-stage .rings { visibility: hidden !important; }';
const TOKEN = '0123456789abcdef0123456789abcdef';

let hub: Hub;
let cleanup: () => Promise<void>;
/** 덱을 써 넣은 내용 폴더 */
let root: string;

test.beforeAll(async () => {
	const content = await copyExampleContent();
	cleanup = content.cleanup;
	root = content.root;
	await writeEffectDecks(root);
	hub = await startHub({ content: root });
});

test.afterAll(async () => {
	await hub?.close();
	await cleanup?.();
});

const ready = (page: Page): Promise<void> => page.evaluate(() => window.__deck.ready());

async function openCapture(page: Page, deck: string): Promise<void> {
	await page.goto('about:blank');
	await page.goto(`${hub.url}/decks/${deck}/capture`);
	await page.waitForFunction(() => typeof window.__deck === 'object');
	await ready(page);
}

async function openPresent(page: Page, deck: string, at = 0): Promise<void> {
	await page.goto('about:blank');
	await page.goto(`${hub.url}/decks/${deck}/present#s=${TOKEN}&at=${at}`);
	await ready(page);
}

const seek = (page: Page, at: number): Promise<void> =>
	page.evaluate(async (stop) => {
		await window.__deck.seek(stop);
		await window.__deck.ready();
	}, at);

async function press(page: Page, key: 'ArrowRight' | 'ArrowLeft' | 'Home' | 'End', at: number): Promise<void> {
	await page.keyboard.press(key);
	await ready(page);
	expect(page.url(), `${key} 뒤의 자리`).toMatch(new RegExp(`&at=${at}$`));
}

/** 다시 그리게 한 뒤 찍는다. 합성기가 앞 화면의 면을 다시 써 가장자리 화소가 달라지는 것을 걷는다 */
async function shot(page: Page): Promise<Buffer> {
	await page.evaluate(repaintInPage);
	return page.screenshot();
}

/** 보이는 구간에서 진행도로 정해지는 부분의 이름, 자리, 불투명도 */
const partsOf = (page: Page): Promise<string[]> =>
	page.evaluate(() =>
		[...document.querySelectorAll('.ph-stage:not([inert]) [data-progress-part]')].map((el) => {
			const r = el.getBoundingClientRect();
			const box = [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 100) / 100);
			return `${el.getAttribute('data-progress-part')} ${box.join(' ')} ${getComputedStyle(el).opacity}`;
		})
	);

type Box = { left: number; top: number; right: number; bottom: number };

/** 같은 높이에서 시작하는 상자들을 한 줄로 합친다 */
const linesOf = (boxes: Box[]): Box[] =>
	[...new Set(boxes.map((box) => Math.round(box.top)))].map((top) => {
		const line = boxes.filter((box) => Math.round(box.top) === top);
		return {
			left: Math.min(...line.map((box) => box.left)),
			top: Math.min(...line.map((box) => box.top)),
			right: Math.max(...line.map((box) => box.right)),
			bottom: Math.max(...line.map((box) => box.bottom))
		};
	});

/** 보이는 구간에서 셀렉터에 맞는 요소의 자리. lines 면 인라인 상자의 줄마다의 자리다 */
const boxesOf = (page: Page, selector: string, lines = false): Promise<Box[]> =>
	page.evaluate(
		({ selector, lines }) =>
			[...document.querySelectorAll(`.ph-stage:not([inert]) ${selector}`)]
				.flatMap((el) => (lines ? [...el.getClientRects()] : [el.getBoundingClientRect()]))
				.map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })),
		{ selector, lines }
	);

/** 요소마다 계산된 스타일 속성의 값 */
const valuesOf = (page: Page, selector: string, property: string): Promise<string[]> =>
	page.evaluate(
		({ selector, property }) =>
			[...document.querySelectorAll(`.ph-stage:not([inert]) ${selector}`)].map((el) => getComputedStyle(el).getPropertyValue(property).trim()),
		{ selector, property }
	);

/** 요소마다 글이 놓인 줄의 수 */
const textLinesOf = (page: Page, selector: string): Promise<number[]> =>
	page.evaluate(
		(selector) =>
			[...document.querySelectorAll(`.ph-stage:not([inert]) ${selector}`)].map((el) => {
				const range = document.createRange();
				range.selectNodeContents(el);
				return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
			}),
		selector
	);

for (const height of CANVASES) {
	test(`1280×${height} 에서 이전·건너뛰기·캡처·재생으로 닿은 화면이 기준 화면과 같다`, async ({ page }) => {
		test.setTimeout(120_000);
		await page.setViewportSize({ width: 1280, height });
		const deck = `rewind-${height}`;

		// 기준 화면과, 도는 것을 감춘 기준 화면
		await openCapture(page, deck);
		expect(await page.evaluate(() => window.__deck.stops())).toBe(LAST + 1);
		const reference: Buffer[] = [];
		for (let at = 0; at <= LAST; at++) {
			await seek(page, at);
			reference.push(await shot(page));
		}
		for (let at = 1; at <= LAST; at++) {
			expect(differingPixels(reference[at - 1]!, reference[at]!), `자리 ${at - 1} 과 ${at} 은 다른 화면이다`).toBeGreaterThan(100);
		}
		await page.addStyleTag({ content: MOVING });
		const still: { shot: Buffer; parts: string[] }[] = [];
		for (let at = 0; at <= LAST; at++) {
			await seek(page, at);
			still.push({ shot: await shot(page), parts: await partsOf(page) });
		}
		const same = async (route: string, at: number): Promise<void> => {
			expect(differingPixels(await shot(page), reference[at]!), `${route}, 자리 ${at}`).toBe(0);
		};

		// 캡처: 새 문서가 뒤섞인 차례로 건너뛰며 그린다
		await openCapture(page, deck);
		for (const at of [LAST, 4, 0, 2, 6, 1, 7, 3, 5, 0]) {
			await seek(page, at);
			await same('캡처', at);
		}

		// 건너뛰기: 그 자리의 주소로 바로 열고, Home·End 로 끝과 처음을 오간다
		for (let at = 0; at <= LAST; at++) {
			await openPresent(page, deck, at);
			await same('건너뛰기', at);
		}
		await openPresent(page, deck, 2);
		await press(page, 'End', LAST);
		await same('End', LAST);
		await press(page, 'Home', 0);
		await same('Home', 0);

		// 이전: 끝 자리에서 한 자리씩 돌아온다
		await openPresent(page, deck, LAST);
		for (let at = LAST - 1; at >= 0; at--) {
			await press(page, 'ArrowLeft', at);
			await same('이전', at);
		}

		// 앞으로 재생: 진행도로 정해지는 부분의 자리와 불투명도가 같고, 도는 것을 감추면 화면 전부가 같다
		await openPresent(page, deck, 0);
		await page.addStyleTag({ content: MOVING });
		for (let at = 1; at <= LAST; at++) {
			await press(page, 'ArrowRight', at);
			const want = still[at]!;
			expect(await partsOf(page), `재생, 자리 ${at}`).toEqual(want.parts);
			expect(differingPixels(await shot(page), want.shot), `재생, 자리 ${at}`).toBe(0);
		}
		// 감춘 것이 실제로 있는 장면이다
		await seek(page, LAST);
		expect(await valuesOf(page, '.rings', 'visibility')).toEqual(['hidden']);
		await seek(page, 0);
		expect(await valuesOf(page, '.field', 'visibility')).toEqual(['hidden']);
	});
}

test('key-question 은 글자가 나타나는 동안 줄이 움직이지 않고, 긴 질문도 넘치지 않는다', async ({ page }) => {
	for (const height of CANVASES) {
		await page.setViewportSize({ width: 1280, height });
		await openPresent(page, `rewind-${height}`);
		const seen: { letters: Box[]; label: Box[]; lit: number[] }[] = [];
		// 정지 자리 0~3 은 진행도 0, 0.3, 0.7, 1 이다
		for (let at = 0; at <= 3; at++) {
			await seek(page, at);
			expect(await overflowsOf(page.mainFrame(), height), `${height}, 자리 ${at}`).toEqual([]);
			const lit = (await valuesOf(page, '.letter', '--scene-lit')).map(Number);
			seen.push({ letters: await boxesOf(page, '.letter'), label: await boxesOf(page, '.label'), lit });
		}
		const [first, ...later] = seen;
		expect(first!.letters).toHaveLength([...LONG_QUESTION].length);
		for (const one of later) expect({ letters: one.letters, label: one.label }).toEqual({ letters: first!.letters, label: first!.label });
		expect(seen.map(({ lit }) => lit.filter((value) => value === 1).length)).toEqual([0, expect.any(Number), expect.any(Number), first!.lit.length]);
		expect(Math.max(...first!.lit)).toBe(0);
		expect(seen[1]!.lit.filter((value) => value === 1).length).toBeGreaterThan(0);
		expect(seen[1]!.lit.filter((value) => value === 1).length).toBeLessThan(seen[2]!.lit.filter((value) => value === 1).length);

		// 여러 줄이고, 뒤를 비우는 바탕의 줄이 문장의 줄과 같은 자리다
		const lines = linesOf(await boxesOf(page, '.letter', true));
		const veil = linesOf(await boxesOf(page, '.veil > span', true));
		expect(lines.length).toBeGreaterThan(1);
		expect(veil).toHaveLength(lines.length);
		for (const [i, line] of lines.entries()) {
			for (const side of ['left', 'top', 'right', 'bottom'] as const) {
				// 글자마다 나눈 글과 통째로 놓은 글은 WebKit 에서 줄의 끝이 1px 남짓 다르다. 바탕은 36px 를 번지게 깔아 덮는다
				expect(Math.abs(line[side] - veil[i]![side]), `줄 ${i + 1} ${side}`).toBeLessThanOrEqual(2);
			}
		}
	}
});

test('key-question 의 질문은 접근성 트리에 제목 하나로 한 번만 나온다', async ({ page }) => {
	await openPresent(page, 'plain-default');
	await expect(page.getByRole('heading', { name: SHORT_QUESTION, exact: true })).toHaveCount(1);
	const tree = await page.locator('.ph-stage:not([inert])').ariaSnapshot();
	expect(tree.split(SHORT_QUESTION), tree).toHaveLength(2);
	// 글자 조각으로 나뉘어 읽히는 글이 없다
	expect(tree).not.toMatch(/text: 규/);
});

test('key-question 의 질문은 Chromium PDF 의 글에 쪽마다 한 번만 담긴다', async ({ browserName }) => {
	// WebKit 의 PDF 는 쪽마다 그림 한 장이라 글이 없다
	test.skip(browserName !== 'chromium', 'Chromium PDF 만 글을 담는다');
	test.setTimeout(90_000);
	const out = join(dirname(root), 'plain.pdf');
	const printed = await run(process.execPath, ['build/pdf.js', 'plain-default', '--content', root, '--out', out, '--engine', 'chromium'], HUB);
	expect(printed.code, printed.output).toBe(0);
	const { pages } = await readPdf(new Uint8Array(await readFile(out)));
	// 처음 두 쪽이 질문의 도착 화면과 진행도 1 이다. 줄바꿈 자리가 갈리지 않게 빈칸을 빼고 센다
	for (const page of pages.slice(0, 2)) {
		const text = pageText(page).replaceAll(' ', '');
		expect(text.split(SHORT_QUESTION.replaceAll(' ', '')), text).toHaveLength(2);
	}
});

test('comparison 은 한쪽 글이 길어도 두 쪽의 이름·설명·결론이 같은 높이에서 시작한다', async ({ page }) => {
	for (const height of CANVASES) {
		await page.setViewportSize({ width: 1280, height });
		await openPresent(page, `pictures-${height}`);
		for (const [at, pictures] of [0, 1, 2].entries()) {
			await seek(page, at);
			const where = `1280×${height}, 그림 ${pictures}장`;
			expect(await overflowsOf(page.mainFrame(), height), where).toEqual([]);
			await expect(page.locator('.ph-stage:not([inert]) img'), where).toHaveCount(pictures);
			for (const selector of ['.side h3', '.side .text', '.side .conclusion']) {
				const [left, right] = await boxesOf(page, selector);
				expect(right!.top, `${where} ${selector}`).toBeCloseTo(left!.top, 1);
			}
			// 왼쪽 글이 실제로 더 여러 줄이고, 제목은 두 줄이다
			const [long, short] = await textLinesOf(page, '.side .text');
			expect(long, where).toBeGreaterThan(short!);
			const [title] = await boxesOf(page, 'h2');
			const [line] = await valuesOf(page, 'h2', 'line-height');
			expect(title!.bottom - title!.top, where).toBeGreaterThan(1.5 * Number.parseFloat(line!));
		}
	}
});

test('comparison 의 읽지 못한 그림은 캡처에서 실패하고, 발표에서는 빈 자리를 그린 뒤 준비된다', async ({ page }) => {
	await expect(openCapture(page, 'unread-comparison')).rejects.toThrow('매체를 읽지 못했다');
	await openPresent(page, 'unread-comparison');
	const stage = page.locator('.ph-stage:not([inert])');
	const unread = stage.locator('[data-media-unread]');
	await expect(unread).toHaveAttribute('aria-label', '없는 그림');
	await expect(stage.locator('img')).toHaveCount(1);
	const box = await unread.boundingBox();
	expect(box?.width).toBeGreaterThan(0);
	expect(box?.height).toBeGreaterThan(0);
});

/** 보이는 타임라인의 글이 놓인 자리. 항목마다 한 묶음이고 지금 표시의 글이 한 묶음이다 */
const textsOf = (page: Page): Promise<Box[][]> =>
	page.evaluate(() =>
		[...document.querySelectorAll('.ph-stage:not([inert]) :is(.entry, .now .label)')].map((group) => {
			const walker = document.createTreeWalker(group, NodeFilter.SHOW_TEXT);
			const rects: DOMRect[] = [];
			for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
				const range = document.createRange();
				range.selectNodeContents(node);
				rects.push(...range.getClientRects());
			}
			return rects.filter((r) => r.width > 0).map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }));
		})
	);

const overlap = (a: Box, b: Box): boolean =>
	Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

test('timeline 은 지난 일만 선명해지고 선이 지금에 닿으며, 항목 넷과 일곱의 글이 겹치지 않는다', async ({ page }) => {
	for (const height of CANVASES) {
		await page.setViewportSize({ width: 1280, height });
		await openPresent(page, `lines-${height}`);
		for (const [deckAt, items] of [FOUR, SEVEN].entries()) {
			const done = items.filter((item) => item.kind === 'done').length;
			const where = `1280×${height}, 항목 ${items.length}`;
			// 도착 화면: 모든 항목이 앞으로 할 일의 모습이고 선은 아직 자라지 않았다
			await seek(page, deckAt * 3);
			const dim = await valuesOf(page, '.entry .name', 'color');
			expect(new Set(dim).size, where).toBe(1);

			await seek(page, deckAt * 3 + 2);
			expect(await overflowsOf(page.mainFrame(), height), where).toEqual([]);
			expect((await valuesOf(page, '.item', '--scene-lit')).map(Number), where).toEqual(items.map((item) => (item.kind === 'done' ? 1 : 0)));
			const names = await valuesOf(page, '.entry .name', 'color');
			expect(names.slice(done), where).toEqual(dim.slice(done));
			expect(new Set(names.slice(0, done)).size, where).toBe(1);
			expect(names[0], where).not.toBe(dim[0]);

			// 선의 끝이 지금 표시의 가운데이고, 지금은 마지막 지난 일과 다음 할 일의 한가운데다
			const [line] = await boxesOf(page, '.past');
			const [core] = await boxesOf(page, '.core');
			const center = (core!.left + core!.right) / 2;
			expect(Math.abs(line!.right - center), where).toBeLessThanOrEqual(0.5);
			const dots = (await boxesOf(page, '.dot')).map((dot) => (dot.left + dot.right) / 2);
			// 점은 2px 줄기에 가운데를 맞춰 그 자리보다 1px 오른쪽이 가운데다
			expect(Math.abs(center - (dots[done - 1]! + dots[done]!) / 2), where).toBeLessThanOrEqual(1.5);

			const groups = await textsOf(page);
			expect(groups, where).toHaveLength(items.length + 1);
			for (const [i, group] of groups.entries()) {
				expect(group.length, where).toBeGreaterThan(0);
				for (const box of group) {
					expect(box.left >= -0.5 && box.top >= -0.5 && box.right <= 1280.5 && box.bottom <= height + 0.5, `${where} ${JSON.stringify(box)}`).toBe(true);
					const hit = groups.slice(i + 1).flat().find((other) => overlap(box, other));
					expect(hit, `${where}, 글 ${i + 1} ${JSON.stringify(box)}`).toBeUndefined();
				}
			}
		}
	}
});

test('세 장면이 세 테마의 첫 화면과 끝 화면에서 axe 의 심각한 위반이 없다', async ({ page }) => {
	test.setTimeout(90_000);
	for (const theme of THEMES) {
		await openPresent(page, `plain-${theme}`);
		// 정지 자리 다섯: 질문 0·1, 두 안, 타임라인 0·1
		for (let at = 0; at < 5; at++) {
			await seek(page, at);
			const result = await new AxeBuilder({ page }).analyze();
			const serious = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
			expect(serious.flatMap((v) => v.nodes.map((n) => [v.id, n.target, n.failureSummary])), `${theme}, 자리 ${at}`).toEqual([]);
		}
	}
});

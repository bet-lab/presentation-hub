import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { CANVASES, FOUR, LABEL, LAST, LONG_QUESTION, SEVEN, SHORT_QUESTION, SQUARE_COLOR, THEMES, WIDE_COLOR, writeEffectDecks } from '../fixtures/effect-scenes.ts';
import { overflowsInPage } from '../../src/slices/scene-check/index.server.ts';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import {
	axTextsOf, boxesOf, colorChanges, linesOf, lowestContrast, overlap, paintedBox, partsOf, press, ready, seek, shot, textLinesOf, textsOf,
	valuesOf, type Box
} from '../helpers/effect-scenes.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { overflowsOf } from '../helpers/overflow.ts';
import { pageText, readPdf } from '../helpers/pdf.ts';
import { differingPixels } from '../helpers/png.ts';

// 효과 장면 셋(key-question, comparison, timeline)을 두 캔버스와 두 엔진에서 본다. 예제 내용의 사본에 덱을 써 넣고 그 사본으로 허브
// 하나를 띄워 파일 전체가 함께 쓴다. 창을 캔버스 크기로 두므로 화면의 px 이 논리 캔버스 px 다. 도착 신호는 캡처 창구의 ready() 다.
// 되감기 불변식의 기준 화면은 캡처 문서가 그 자리로 건너뛰어 그린 화면이다. 앞으로 재생해 닿은 화면은 머무는 동안 장면 시각이 흐르므로,
// 시각으로 도는 두 가지(질문 뒤의 점, 지금 표시의 고리)만 양쪽에서 감추고 나머지 화면 전부를 비교한다.
// 화소까지 비교하는 덱의 그림은 절반보다 작게 줄지 않게 둔다. 발표 화면은 첫 프레임을 기다리지 않고 장면을 올리므로, 절반 아래로 줄인
// 그림은 문서를 열 때마다 화소가 두 가지 가운데 하나로 달라진다(two-column 의 1280px 그림도 같다). 캡처 화면은 프레임 둘을 지난 뒤에
// 올려 늘 같다.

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

/**
 * 아직 흐린 글자의 색과 글자 뒤에 실제로 칠해진 화소의 가장 낮은 대비. 글자를 한 자씩 나눠 axe 는 대비를 판정하지 못한다.
 * 뒤를 비우는 바탕이 글자와 어긋나면 점이 글자 뒤로 비쳐 낮아진다
 */
async function dimContrast(page: Page, where: string): Promise<number> {
	expect(new Set(await valuesOf(page, '.letter', '--scene-lit')), where).toEqual(new Set(['0']));
	const colors = await valuesOf(page, '.letter', 'color');
	const boxes = await boxesOf(page, '.letter');
	const hidden = await page.addStyleTag({ content: '.ph-stage .letter { visibility: hidden !important; }' });
	const png = await shot(page);
	await hidden.evaluate((style) => { style.parentNode?.removeChild(style); });
	return lowestContrast(png, colors, boxes);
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

		// 여러 줄에 놓인 글도 뒤가 비어 있다
		expect(linesOf(await boxesOf(page, '.letter', true)).length).toBeGreaterThan(1);
		await seek(page, 0);
		expect(await dimContrast(page, `1280×${height}, 긴 질문`)).toBeGreaterThanOrEqual(3);
	}
});

test('key-question 의 질문은 접근성 트리에 제목 하나로 한 번만 나온다', async ({ page, browserName }) => {
	await openPresent(page, 'plain-default');
	await expect(page.getByRole('heading', { name: SHORT_QUESTION, exact: true })).toHaveCount(1);
	const tree = await page.locator('.ph-stage:not([inert])').ariaSnapshot();
	expect(tree.split(SHORT_QUESTION), tree).toHaveLength(2);
	// 글자 조각으로 나뉘어 읽히는 글이 없다
	expect(tree).not.toMatch(/text: 규/);
	// ariaSnapshot 은 제목 이름과 같은 자식 글을 줄여서 보이지 않으므로, Chromium 에서는 접근성 트리의 글 조각을 모두 본다
	if (browserName !== 'chromium') return;
	const texts = await axTextsOf(page);
	expect(texts).toContain(LABEL);
	expect(texts.filter((text) => [...text.trim()].length === 1 && SHORT_QUESTION.includes(text.trim()))).toEqual([]);
});

test('key-question 의 아직 흐린 글자는 세 테마에서 배경과의 대비가 3:1 이상이다', async ({ page }) => {
	for (const theme of THEMES) {
		await openPresent(page, `plain-${theme}`);
		await expect(page.locator('.ph-stage:not([inert]) .letter'), theme).toHaveCount([...SHORT_QUESTION].length);
		expect(await dimContrast(page, theme), theme).toBeGreaterThanOrEqual(3);
	}
});

test('key-question 은 머무는 동안 뒤의 점이 돈다', async ({ page }) => {
	await openPresent(page, 'plain-default');
	// 건너뛰어 선 자리에서는 장면 시각이 멈춰 있다. 재생해 닿은 자리에 머문다
	await press(page, 'ArrowRight', 1);
	const first = await page.screenshot();
	await expect.poll(async () => differingPixels(first, await page.screenshot())).toBeGreaterThan(100);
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

test('comparison 은 가로세로 비가 아주 다른 두 그림의 보이는 위 끝이 같은 높이다', async ({ page }) => {
	for (const height of CANVASES) {
		await page.setViewportSize({ width: 1280, height });
		await openPresent(page, `uneven-${height}`);
		// 정지 자리 0 은 넓은 그림이 왼쪽, 1 은 오른쪽이다
		for (const at of [0, 1]) {
			await seek(page, at);
			const where = `1280×${height}, 자리 ${at}`;
			const frames = await boxesOf(page, '.picture img');
			const [wideFrame, squareFrame] = at === 0 ? frames : frames.reverse();
			const png = await shot(page);
			const wide = paintedBox(png, WIDE_COLOR);
			const square = paintedBox(png, SQUARE_COLOR);
			// 넓은 그림은 상자보다 낮게, 정사각 그림은 상자보다 좁게 그려진다
			expect(wide.bottom - wide.top, where).toBeLessThan(wideFrame!.bottom - wideFrame!.top - 20);
			expect(square.right - square.left, where).toBeLessThan(squareFrame!.right - squareFrame!.left - 20);
			expect(Math.abs(wide.top - square.top), where).toBeLessThanOrEqual(1);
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
			// 앞으로의 선은 점선이다. 둘째 점과 셋째 점 사이를 화소로 따라가면 색이 되풀이해 바뀐다
			const [ahead] = await boxesOf(page, '.ahead');
			const [, from, to] = await boxesOf(page, '.dot');
			const gap = Math.floor(to!.left) - Math.ceil(from!.right) - 4;
			const changes = colorChanges(await shot(page), Math.floor((ahead!.top + ahead!.bottom) / 2), Math.ceil(from!.right) + 2, Math.floor(to!.left) - 2);
			expect(changes, where).toBeGreaterThanOrEqual(Math.floor(gap / 14));

			await seek(page, deckAt * 3 + 2);
			expect(await overflowsOf(page.mainFrame(), height), where).toEqual([]);
			expect((await valuesOf(page, '.item', '--scene-lit')).map(Number), where).toEqual(items.map((item) => (item.kind === 'done' ? 1 : 0)));
			const names = await valuesOf(page, '.entry .name', 'color');
			expect(names.slice(done), where).toEqual(dim.slice(done));
			expect(new Set(names.slice(0, done)).size, where).toBe(1);
			expect(names[0], where).not.toBe(dim[0]);
			// 선이 자라는 중(진행도 0.5)에는 선의 끝이 지나간 항목만 선명하고, 아직 닿지 않은 지난 일은 흐리다
			await seek(page, deckAt * 3 + 1);
			const [growing] = await boxesOf(page, '.past');
			const passed = (await boxesOf(page, '.dot')).slice(0, done).map((dot) => (dot.left + dot.right) / 2 < growing!.right);
			expect(new Set(passed), where).toEqual(new Set([true, false]));
			const halfway = await valuesOf(page, '.entry .name', 'color');
			expect(halfway.slice(0, done), where).toEqual(passed.map((lit, i) => (lit ? names[i] : dim[i])));
			await seek(page, deckAt * 3 + 2);

			// 선의 끝이 지금 표시의 가운데이고, 지금은 마지막 지난 일과 다음 할 일의 한가운데다
			const [line] = await boxesOf(page, '.past');
			const [core] = await boxesOf(page, '.core');
			const center = (core!.left + core!.right) / 2;
			expect(Math.abs(line!.right - center), where).toBeLessThanOrEqual(0.5);
			const dots = (await boxesOf(page, '.dot')).map((dot) => (dot.left + dot.right) / 2);
			// 점은 2px 줄기에 가운데를 맞춰 그 자리보다 1px 오른쪽이 가운데다
			expect(Math.abs(center - (dots[done - 1]! + dots[done]!) / 2), where).toBeLessThanOrEqual(1.5);
			// 짧은 지금 표시 글은 지금 점의 가운데에 놓인다
			const [label] = await boxesOf(page, '.now .label');
			expect(Math.abs((label!.left + label!.right) / 2 - center), where).toBeLessThanOrEqual(1);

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

test('comparison 과 timeline 은 글이 담기지 않을 만큼 길어도 제목을 덮지 않고, 넘침으로 드러난다', async ({ page }) => {
	for (const theme of THEMES) {
		for (const height of CANVASES) {
			await page.setViewportSize({ width: 1280, height });
			await openPresent(page, `spill-${theme}-${height}`);
			for (const [at, body] of ['.side > *', '.side > *', '.entry > p'].entries()) {
				await seek(page, at);
				const where = `${theme}, 1280×${height}, 자리 ${at}`;
				expect(await page.evaluate(overflowsInPage, { w: 1280, h: height }), where).not.toEqual([]);
				const [title] = await boxesOf(page, 'h2');
				const tops = (await boxesOf(page, body)).map((box) => box.top);
				expect(Math.min(...tops), where).toBeGreaterThanOrEqual(title!.bottom - 0.5);
			}
			// 글에 밀려도 그림은 알아볼 크기로 남는다
			await seek(page, 1);
			const [frame] = await boxesOf(page, '.picture img');
			expect(frame!.bottom - frame!.top, `${theme}, 1280×${height}`).toBeGreaterThanOrEqual(119.5);
		}
	}
});

test('timeline 의 설명은 제목 바로 아래까지 쓰고, 거기에 담기면 넘침이 아니다', async ({ page }) => {
	for (const theme of THEMES) {
		for (const height of CANVASES) {
			await page.setViewportSize({ width: 1280, height });
			await openPresent(page, `snug-${theme}-${height}`);
			for (const at of [0, 1]) {
				await seek(page, at);
				const where = `${theme}, 1280×${height}, 자리 ${at}`;
				expect(await page.evaluate(overflowsInPage, { w: 1280, h: height }), where).toEqual([]);
				const [title] = await boxesOf(page, 'h2');
				expect(Math.min(...(await boxesOf(page, '.entry > p')).map((box) => box.top)), where).toBeGreaterThanOrEqual(title!.bottom - 0.5);
			}
		}
	}
});

test('timeline 의 긴 지금 표시 글은 앞으로 할 일만 있어도 좌우 여백 안에 놓인다', async ({ page }) => {
	for (const height of CANVASES) {
		await page.setViewportSize({ width: 1280, height });
		await openPresent(page, `ahead-${height}`);
		// 진행도 0 과 1
		for (const at of [0, 1]) {
			await seek(page, at);
			const where = `1280×${height}, 자리 ${at}`;
			const [left] = await valuesOf(page, '.timeline', 'padding-left');
			const [right] = await valuesOf(page, '.timeline', 'padding-right');
			const [label] = await boxesOf(page, '.now .label');
			expect(label!.left, where).toBeGreaterThanOrEqual(Number.parseFloat(left!) - 0.5);
			expect(label!.right, where).toBeLessThanOrEqual(1280 - Number.parseFloat(right!) + 0.5);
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

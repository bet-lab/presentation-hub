import { expect, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { repaintInPage } from '../../src/platform/capture-browser.server.ts';

// 효과 장면의 브라우저 시험(tests/e2e/effect-scenes.spec.ts)이 발표 화면과 캡처 문서를 움직이고 재는 도움 함수.

export const ready = (page: Page): Promise<void> => page.evaluate(() => window.__deck.ready());

export const seek = (page: Page, at: number): Promise<void> =>
	page.evaluate(async (stop) => {
		await window.__deck.seek(stop);
		await window.__deck.ready();
	}, at);

export async function press(page: Page, key: 'ArrowRight' | 'ArrowLeft' | 'Home' | 'End', at: number): Promise<void> {
	await page.keyboard.press(key);
	await ready(page);
	expect(page.url(), `${key} 뒤의 자리`).toMatch(new RegExp(`&at=${at}$`));
}

/** 다시 그리게 한 뒤 찍는다. 합성기가 앞 화면의 면을 다시 써 가장자리 화소가 달라지는 것을 걷는다 */
export async function shot(page: Page): Promise<Buffer> {
	await page.evaluate(repaintInPage);
	return page.screenshot();
}

/** 보이는 구간에서 진행도로 정해지는 부분의 이름, 자리, 불투명도 */
export const partsOf = (page: Page): Promise<string[]> =>
	page.evaluate(() =>
		[...document.querySelectorAll('.ph-stage:not([inert]) [data-progress-part]')].map((el) => {
			const r = el.getBoundingClientRect();
			const box = [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 100) / 100);
			return `${el.getAttribute('data-progress-part')} ${box.join(' ')} ${getComputedStyle(el).opacity}`;
		})
	);

export type Box = { left: number; top: number; right: number; bottom: number };

/** 같은 높이에서 시작하는 상자들을 한 줄로 합친다 */
export const linesOf = (boxes: Box[]): Box[] =>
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
export const boxesOf = (page: Page, selector: string, lines = false): Promise<Box[]> =>
	page.evaluate(
		({ selector, lines }) =>
			[...document.querySelectorAll(`.ph-stage:not([inert]) ${selector}`)]
				.flatMap((el) => (lines ? [...el.getClientRects()] : [el.getBoundingClientRect()]))
				.map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })),
		{ selector, lines }
	);

/** 요소마다 계산된 스타일 속성의 값 */
export const valuesOf = (page: Page, selector: string, property: string): Promise<string[]> =>
	page.evaluate(
		({ selector, property }) =>
			[...document.querySelectorAll(`.ph-stage:not([inert]) ${selector}`)].map((el) => getComputedStyle(el).getPropertyValue(property).trim()),
		{ selector, property }
	);

/** 요소마다 글이 놓인 줄의 수 */
export const textLinesOf = (page: Page, selector: string): Promise<number[]> =>
	page.evaluate(
		(selector) =>
			[...document.querySelectorAll(`.ph-stage:not([inert]) ${selector}`)].map((el) => {
				const range = document.createRange();
				range.selectNodeContents(el);
				return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
			}),
		selector
	);

/** 보이는 타임라인의 글이 놓인 자리. 항목마다 한 묶음이고 지금 표시의 글이 한 묶음이다 */
export const textsOf = (page: Page): Promise<Box[][]> =>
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

export const overlap = (a: Box, b: Box): boolean =>
	Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

export type Rgb = [number, number, number];

/** 화면의 한 화소 */
const pixelAt = (img: PNG, x: number, y: number): Rgb => {
	const at = (y * img.width + x) * 4;
	return [img.data[at] ?? 0, img.data[at + 1] ?? 0, img.data[at + 2] ?? 0];
};

/** 채널 사이의 가장 큰 차이 */
const distance = (a: Rgb, b: Rgb): number => Math.max(...a.map((value, i) => Math.abs(value - b[i]!)));

/** 화면에서 color 로 칠한 화소를 모두 담는 상자. 그런 화소가 없으면 던진다 */
export function paintedBox(png: Buffer, color: Rgb): Box {
	const img = PNG.sync.read(png);
	const box = { left: img.width, top: img.height, right: 0, bottom: 0 };
	for (let y = 0; y < img.height; y++)
		for (let x = 0; x < img.width; x++) {
			if (distance(pixelAt(img, x, y), color) > 40) continue;
			box.left = Math.min(box.left, x);
			box.top = Math.min(box.top, y);
			box.right = Math.max(box.right, x + 1);
			box.bottom = Math.max(box.bottom, y + 1);
		}
	if (box.right === 0) throw new Error(`${color.join(' ')} 색의 화소가 없다`);
	return box;
}

/** 가로줄 y 를 from 에서 to 까지 따라갈 때 이웃한 화소의 색이 크게 바뀌는 횟수 */
export function colorChanges(png: Buffer, y: number, from: number, to: number): number {
	const img = PNG.sync.read(png);
	let count = 0;
	for (let x = from + 1; x < to; x++) if (distance(pixelAt(img, x - 1, y), pixelAt(img, x, y)) > 40) count += 1;
	return count;
}

/** 계산된 색(rgb(…) 또는 color(srgb …))의 0~255 값. 비치는 색과 다른 꼴은 던진다 */
function rgbOf(css: string): Rgb {
	const scale = css.startsWith('color(srgb ') ? 255 : /^rgba?\(/.test(css) ? 1 : 0;
	const [r, g, b, alpha = 1] = (css.slice(css.indexOf('(')).match(/[\d.]+(e-?\d+)?/g) ?? []).map(Number);
	if (scale === 0 || r === undefined || g === undefined || b === undefined || alpha !== 1) throw new Error(`읽을 수 없는 색: ${css}`);
	return [r * scale, g * scale, b * scale];
}

/** WCAG 의 상대 휘도 */
function luminanceOf(color: Rgb): number {
	const [r, g, b] = color.map((value) => value / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** 상자마다의 글자색을 그 상자에 깔린 모든 화소와 견준 대비 가운데 가장 낮은 값. png 는 글자를 감추고 찍은 화면이다 */
export function lowestContrast(png: Buffer, colors: string[], boxes: Box[]): number {
	const img = PNG.sync.read(png);
	let lowest = 21;
	for (const [i, box] of boxes.entries()) {
		const text = luminanceOf(rgbOf(colors[i]!));
		for (let y = Math.ceil(box.top); y < Math.floor(box.bottom); y++)
			for (let x = Math.ceil(box.left); x < Math.floor(box.right); x++) {
				const behind = luminanceOf(pixelAt(img, x, y));
				lowest = Math.min(lowest, (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05));
			}
	}
	return lowest;
}

/** Chromium 접근성 트리에서 무시되지 않은 글 조각의 이름 */
export async function axTextsOf(page: Page): Promise<string[]> {
	const session = await page.context().newCDPSession(page);
	const { nodes } = await session.send('Accessibility.getFullAXTree');
	await session.detach();
	return nodes
		.filter((node) => !node.ignored && ['StaticText', 'InlineTextBox'].includes(String(node.role?.value)))
		.map((node) => String(node.name?.value ?? ''));
}

import { describe, expect, it } from 'vitest';
import { reachesEdge } from './picture-edge.client.ts';

type Rgb = readonly [number, number, number];
type Box = readonly [x: number, y: number, w: number, h: number];
const WHITE: Rgb = [252, 252, 253];
const DARK: Rgb = [17, 24, 39];
const BLUE: Rgb = [40, 90, 200];

/** 바탕 위에 상자를 칠한 그림. 작은 그림과 같은 비율이다 */
function picture(base: Rgb, boxes: readonly (readonly [Box, Rgb])[] = [], height = 180) {
	const width = 320;
	const data = new Uint8ClampedArray(width * height * 4);
	for (const [[left, top, w, h], color] of [[[0, 0, width, height], base] as const, ...boxes]) {
		for (let y = top; y < top + h; y++) for (let x = left; x < left + w; x++) data.set([...color, 255], (y * width + x) * 4);
	}
	return { width, height, data };
}

describe('위나 아래 끝까지 찬 그림', () => {
	it.each([
		['바탕만 있다', picture(WHITE), false],
		['위가 찼다', picture(WHITE, [[[200, 0, 120, 100], BLUE]]), true],
		['아래가 찼다', picture(WHITE, [[[0, 140, 60, 40], BLUE]]), true],
		['좌우만 찼다', picture(WHITE, [[[0, 40, 320, 80], BLUE]]), false],
		['끝에 닿지 않는 그림이다', picture(WHITE, [[[40, 20, 200, 130], BLUE]]), false],
		['아래쪽에 쪽 번호만 있다', picture(WHITE, [[[300, 168, 4, 6], DARK]]), false],
		['바탕이 어둡다', picture(DARK), false],
		['어두운 바탕에서 위가 찼다', picture(DARK, [[[0, 0, 20, 60], BLUE]]), true],
		['바탕과 거의 같은 색이 끝까지 찼다', picture(WHITE, [[[0, 0, 320, 60], [244, 244, 245]]]), false],
		['끝에 닿은 선이 폭의 3%를 넘지 않는다', picture(WHITE, [[[100, 0, 9, 90], BLUE]]), false],
		['끝에 닿은 선이 폭의 3%를 넘는다', picture(WHITE, [[[100, 0, 10, 90], BLUE]]), true]
	])('%s', (_, image, expected) => {
		expect(reachesEdge(image)).toBe(expected);
	});
});

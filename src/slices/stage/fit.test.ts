import { describe, expect, it } from 'vitest';
import { InvalidCanvas, InvalidViewSize, LogicalCanvas, ViewSize } from './canvas.values.ts';
import { fitCanvas } from './fit.decide.ts';

const canvas = (width: number, height: number): LogicalCanvas => {
	const parsed = LogicalCanvas.parse(width, height);
	if (parsed instanceof InvalidCanvas) throw new Error(`논리 캔버스가 아니다: ${width}×${height}`);
	return parsed;
};

const view = (width: number, height: number): ViewSize => {
	const parsed = ViewSize.parse(width, height);
	if (parsed instanceof InvalidViewSize) throw new Error(`화면 크기가 아니다: ${width}×${height}`);
	return parsed;
};

describe('fitCanvas', () => {
	it('1280×720 캔버스를 1920×1080 화면에 맞추면 배율이 1.5 다', () => {
		const fit = fitCanvas(canvas(1280, 720), view(1920, 1080));
		expect(fit.scale.value).toBe(1.5);
		expect(fit.offset.x).toBe(0);
		expect(fit.offset.y).toBe(0);
	});

	it('1280×800 캔버스를 1920×1080 화면에 맞추면 배율이 1.35 이고 가로 가운데에 놓인다', () => {
		const fit = fitCanvas(canvas(1280, 800), view(1920, 1080));
		expect(fit.scale.value).toBeCloseTo(1.35, 10);
		// 1280 × 1.35 = 1728 이고, 남는 192 를 양쪽에 나눈다
		expect(fit.offset.x).toBeCloseTo(96, 10);
		expect(fit.offset.y).toBe(0);
	});

	it('세로로 긴 화면에서는 세로 가운데에 놓인다', () => {
		const fit = fitCanvas(canvas(1280, 720), view(640, 720));
		expect(fit.scale.value).toBe(0.5);
		expect(fit.offset.x).toBe(0);
		expect(fit.offset.y).toBe(180);
	});

	it('창 크기가 정수로 반올림돼 두 축이 1px 안쪽으로만 어긋나면 빈 띠를 남기지 않고 넘치는 쪽을 1px 안에서 자른다', () => {
		// 16:9 상자 1036.67×583.13 의 iframe 은 창이 1037×583 이다. 세로에 맞추면 좌우에 0.28px 띠가 남는다
		const fit = fitCanvas(canvas(1280, 720), view(1037, 583));
		expect(fit.scale.value).toBeCloseTo(1037 / 1280, 10);
		expect(fit.offset.x).toBe(0);
		expect(fit.offset.y).toBeLessThanOrEqual(0);
		expect(fit.offset.y).toBeGreaterThan(-0.5);
	});

	it('1px 넘게 어긋나면 잘리지 않게 맞춘다', () => {
		const fit = fitCanvas(canvas(1280, 720), view(1040, 583));
		expect(fit.scale.value).toBeCloseTo(583 / 720, 10);
		expect(fit.offset.y).toBe(0);
		expect(fit.offset.x).toBeGreaterThan(0.5);
	});

	it('논리 캔버스는 1280×720 과 1280×800 뿐이고, 화면 크기는 양의 유한수다', () => {
		expect(LogicalCanvas.parse(1280, 600)).toBeInstanceOf(InvalidCanvas);
		expect(LogicalCanvas.parse(1920, 1080)).toBeInstanceOf(InvalidCanvas);
		expect(LogicalCanvas.parse('1280', 720)).toBeInstanceOf(InvalidCanvas);
		expect(ViewSize.parse(0, 720)).toBeInstanceOf(InvalidViewSize);
		expect(ViewSize.parse(Number.NaN, 720)).toBeInstanceOf(InvalidViewSize);
	});
});

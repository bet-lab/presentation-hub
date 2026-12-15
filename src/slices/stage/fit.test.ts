import { describe, expect, it } from 'vitest';
import { InvalidCanvas, InvalidPixelRatio, InvalidViewSize, LogicalCanvas, PixelRatio, ViewSize } from './canvas.values.ts';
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

const ratio = (value: number): PixelRatio => {
	const parsed = PixelRatio.parse(value);
	if (parsed instanceof InvalidPixelRatio) throw new Error(`기기 픽셀 비율이 아니다: ${value}`);
	return parsed;
};

const one = ratio(1);

describe('fitCanvas', () => {
	it('1280×720 캔버스를 1920×1080 화면에 맞추면 배율이 1.5 다', () => {
		const fit = fitCanvas(canvas(1280, 720), view(1920, 1080), one);
		expect(fit.scale.value).toBe(1.5);
		expect(fit.offset.x).toBe(0);
		expect(fit.offset.y).toBe(0);
	});

	it('1280×800 캔버스를 1920×1080 화면에 맞추면 배율이 1.35 이고 가로 가운데에 놓인다', () => {
		const fit = fitCanvas(canvas(1280, 800), view(1920, 1080), one);
		expect(fit.scale.value).toBeCloseTo(1.35, 10);
		// 1280 × 1.35 = 1728 이고, 남는 192 를 양쪽에 나눈다
		expect(fit.offset.x).toBeCloseTo(96, 10);
		expect(fit.offset.y).toBe(0);
	});

	it('세로로 긴 화면에서는 세로 가운데에 놓인다', () => {
		const fit = fitCanvas(canvas(1280, 720), view(640, 720), one);
		expect(fit.scale.value).toBe(0.5);
		expect(fit.offset.x).toBe(0);
		expect(fit.offset.y).toBe(180);
	});

	it('창 크기가 정수로 반올림돼 두 축이 1px 안쪽으로만 어긋나면 빈 띠를 남기지 않고 넘치는 쪽을 1px 안에서 자른다', () => {
		// 16:9 상자 1036.67×583.13 의 iframe 은 창이 1037×583 이다. 세로에 맞추면 좌우에 0.28px 띠가 남는다
		const fit = fitCanvas(canvas(1280, 720), view(1037, 583), one);
		expect(fit.scale.value).toBeCloseTo(1037 / 1280, 10);
		expect(fit.offset.x).toBe(0);
		expect(fit.offset.y).toBeLessThanOrEqual(0);
		expect(fit.offset.y).toBeGreaterThan(-0.5);
	});

	it('1px 넘게 어긋나면 잘리지 않게 맞춘다', () => {
		const fit = fitCanvas(canvas(1280, 720), view(1040, 583), one);
		expect(fit.scale.value).toBeCloseTo(583 / 720, 10);
		expect(fit.offset.y).toBe(0);
		expect(fit.offset.x).toBeGreaterThan(0.5);
	});

	it('남는 쪽을 나눈 자리를 기기 픽셀 격자에 놓는다', () => {
		// 901×360 창에서 남는 261px 을 나누면 130.5px 이다. 비율 1·3 에서는 기기 픽셀에 걸치고, 비율 2 에서는 이미 격자에 놓인다
		for (const [value, x] of [
			[1, 131],
			[2, 130.5],
			[3, 392 / 3]
		]) {
			const fit = fitCanvas(canvas(1280, 720), view(901, 360), ratio(value));
			expect(fit.scale.value).toBe(0.5);
			expect(fit.offset.x).toBe(x);
			expect(fit.offset.y).toBe(0);
		}
		// 세로로 긴 창의 187.5px 도 같다. 소수 비율(1.5)에서도 기기 픽셀의 배수에 놓는다
		expect(fitCanvas(canvas(1280, 720), view(400, 600), one).offset.y).toBe(188);
		expect(fitCanvas(canvas(1280, 720), view(400, 600), ratio(1.5)).offset.y).toBe(281 / 1.5);
	});

	it('넘치는 쪽을 1px 안에서 자르는 축은 격자에 놓지 않고 양쪽을 같게 자른다', () => {
		// 641×361 은 가로에 맞추면 위아래에 0.3px 띠가 남아 세로에 맞춰 좌우를 0.39px 씩 자른다. 격자에 놓아 왼쪽을 0 으로 하면
		// 오른쪽이 0.78px 넘쳐 창이 1px 스크롤된다
		for (const value of [1, 2, 3]) {
			const fit = fitCanvas(canvas(1280, 720), view(641, 361), ratio(value));
			expect(fit.scale.value).toBeCloseTo(361 / 720, 10);
			expect(fit.offset.x).toBeCloseTo((641 - (1280 * 361) / 720) / 2, 10);
			expect(fit.offset.y).toBe(0);
		}
	});

	it('여러 창 크기와 비율에서 무대는 창 밖으로 1px 넘게 나가지 않고, 여백이 남는 축의 자리는 격자에 놓인다', () => {
		for (const height of [720, 800] as const)
			for (const value of [1, 1.25, 1.5, 2, 3])
				for (let w = 300; w <= 1300; w += 37)
					for (let h = 200; h <= 900; h += 29) {
						const fit = fitCanvas(canvas(1280, height), view(w, h), ratio(value));
						const at = `${height} 캔버스, ${w}×${h} 창, 비율 ${value}`;
						const right = fit.offset.x + 1280 * fit.scale.value;
						const bottom = fit.offset.y + height * fit.scale.value;
						expect(fit.offset.x, at).toBeGreaterThanOrEqual(-1);
						expect(fit.offset.y, at).toBeGreaterThanOrEqual(-1);
						expect(right - w, at).toBeLessThanOrEqual(1);
						expect(bottom - h, at).toBeLessThanOrEqual(1);
						// 여백이 남는 축은 반대쪽으로 넘치지 않는다
						if (fit.offset.x > 0) expect(right, at).toBeLessThanOrEqual(w + 1e-9);
						if (fit.offset.y > 0) expect(bottom, at).toBeLessThanOrEqual(h + 1e-9);
						for (const offset of [fit.offset.x, fit.offset.y])
							if (offset > 0) expect(Math.abs(offset * value - Math.round(offset * value)), at).toBeLessThan(1e-9);
					}
	});

	it('기기 픽셀 비율은 양의 유한수다', () => {
		expect(PixelRatio.parse(0)).toBeInstanceOf(InvalidPixelRatio);
		expect(PixelRatio.parse(-1)).toBeInstanceOf(InvalidPixelRatio);
		expect(PixelRatio.parse(Number.NaN)).toBeInstanceOf(InvalidPixelRatio);
		expect(PixelRatio.parse(Number.POSITIVE_INFINITY)).toBeInstanceOf(InvalidPixelRatio);
		expect(ratio(1.25).value).toBe(1.25);
	});

	it('논리 캔버스는 1280×720 과 1280×800 뿐이고, 화면 크기는 양의 유한수다', () => {
		expect(LogicalCanvas.parse(1280, 600)).toBeInstanceOf(InvalidCanvas);
		expect(LogicalCanvas.parse(1920, 1080)).toBeInstanceOf(InvalidCanvas);
		expect(LogicalCanvas.parse('1280', 720)).toBeInstanceOf(InvalidCanvas);
		expect(ViewSize.parse(0, 720)).toBeInstanceOf(InvalidViewSize);
		expect(ViewSize.parse(Number.NaN, 720)).toBeInstanceOf(InvalidViewSize);
	});
});

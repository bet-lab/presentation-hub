import { describe, expect, it } from 'vitest';
import { ease, EASE_NAMES, type EaseName } from './core.ts';

// CSS 가 이름에 준 cubic-bezier 의 조절점(x1, y1, x2, y2). linear 는 곧은 선이다.
const CONTROL: Record<EaseName, [number, number, number, number] | null> = {
	linear: null,
	ease: [0.25, 0.1, 0.25, 1],
	'ease-in': [0.42, 0, 1, 1],
	'ease-out': [0, 0, 0.58, 1],
	'ease-in-out': [0.42, 0, 0.58, 1]
};

// 매개변수 s 에서의 곡선 위 점. 풀이를 거치지 않고 곡선의 정의로 바로 얻으므로 ease 의 풀이와 독립인 기준이다.
const bezier = (a: number, b: number, s: number): number =>
	3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;

describe('ease', () => {
	it('이름은 CSS 의 다섯이다', () => {
		expect(EASE_NAMES).toEqual(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']);
	});

	it('다섯 이름의 곡선이 t=0 에서 0, t=1 에서 1 이고 견본 값이 CSS 곡선과 1e-6 안에서 같다', () => {
		for (const name of EASE_NAMES) {
			expect(ease(name, 0), name).toBe(0);
			expect(ease(name, 1), name).toBe(1);
			const control = CONTROL[name];
			for (let i = 1; i < 400; i += 1) {
				const s = i / 400;
				const [x, y] = control === null ? [s, s] : [bezier(control[0], control[2], s), bezier(control[1], control[3], s)];
				expect(Math.abs(ease(name, x) - y), `${name} t=${x}`).toBeLessThan(1e-6);
			}
		}
		// 이분법 200번으로 따로 푼 값(소수 여섯 자리)
		expect(ease('ease', 0.5)).toBeCloseTo(0.802403, 6);
		expect(ease('ease-in', 0.5)).toBeCloseTo(0.315357, 6);
		expect(ease('ease-out', 0.5)).toBeCloseTo(0.684643, 6);
		expect(ease('ease-in-out', 0.5)).toBeCloseTo(0.5, 6);
		expect(ease('ease-in-out', 0.25)).toBeCloseTo(0.129162, 6);
		expect(ease('linear', 0.3)).toBe(0.3);
	});

	it('곡선은 줄어들지 않는다', () => {
		for (const name of EASE_NAMES) {
			let prev = 0;
			for (let i = 0; i <= 1000; i += 1) {
				const value = ease(name, i / 1000);
				expect(value, `${name} t=${i / 1000}`).toBeGreaterThanOrEqual(prev);
				prev = value;
			}
		}
	});

	it('t 는 0 과 1 사이로 자르고, 모르는 이름은 던진다', () => {
		for (const name of EASE_NAMES) {
			expect(ease(name, -0.5)).toBe(0);
			expect(ease(name, 1.5)).toBe(1);
			expect(ease(name, Number.NaN)).toBeNaN();
		}
		// 타입이 막는 값은 타입을 거치지 않는 호출로 넘긴다(.js 장면이 부르는 경우와 같다)
		expect(() => Reflect.apply(ease, undefined, ['bounce', 0.5])).toThrow('이징');
	});
});

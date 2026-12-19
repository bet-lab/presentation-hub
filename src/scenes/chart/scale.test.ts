import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../scene-kit/random.ts';
import { axisFor, bandCenter, barSlot, fromTop, tickText } from './scale.ts';

// 차트 장면의 자리 계산. 값 축의 눈금, 축 위 값의 세로 자리, 범주 칸과 막대의 가로 자리, 눈금 글을 값으로 본다.

/** 눈금 간격이 1·2·5 에 10 의 거듭제곱을 곱한 수인가 */
const niceStep = (step: number): boolean => {
	const exponent = Math.floor(Math.log10(step) + 1e-9);
	const mantissa = step / 10 ** exponent;
	return [1, 2, 5].some((m) => Math.abs(mantissa - m) < 1e-9);
};

/**
 * 값들의 축이 그릴 수 있는 축인지 본다: 눈금이 둘 이상이고 유한하게 오르며, 눈금 글이 서로 다르고, 축이 값을 모두 담으며, 값과 눈금의
 * 세로 자리가 0~1 이다
 */
function expectSoundAxis(values: readonly number[], zero: boolean): void {
	const axis = axisFor(values, { zero });
	const where = JSON.stringify({ values, zero, axis });
	expect(axis.ticks.length, where).toBeGreaterThanOrEqual(2);
	for (let i = 0; i < axis.ticks.length; i++) {
		expect(Number.isFinite(axis.ticks[i]), where).toBe(true);
		if (i > 0) expect(axis.ticks[i], where).toBeGreaterThan(axis.ticks[i - 1] ?? Number.NaN);
	}
	const labels = axis.ticks.map((t) => tickText(t, axis.step));
	expect(new Set(labels).size, `${where} ${JSON.stringify(labels)}`).toBe(labels.length);
	// 끝 눈금은 간격의 10억분의 1 까지 값 안쪽에 설 수 있다(나눗셈의 떠돌이 오차를 덮는 여유)
	const slack = Number.isFinite(axis.step) ? axis.step * 1e-9 : 0;
	for (const v of values) {
		expect(v, where).toBeGreaterThanOrEqual(axis.min - slack);
		expect(v, where).toBeLessThanOrEqual(axis.max + slack);
	}
	for (const v of [...values, ...axis.ticks]) {
		const top = fromTop(v, axis);
		expect(top, where).toBeGreaterThanOrEqual(-1e-9);
		expect(top, where).toBeLessThanOrEqual(1 + 1e-9);
	}
}

describe('axisFor', () => {
	it('막대의 값 축은 0 에서 시작해 값을 다 담는 1·2·5 간격으로 끊는다', () => {
		expect(axisFor([72, 86, 95], { zero: true })).toEqual({ min: 0, max: 100, step: 20, ticks: [0, 20, 40, 60, 80, 100] });
	});

	it('선의 값 축은 0 을 넣지 않고 값의 범위만 담는다', () => {
		expect(axisFor([42, 47, 55, 61], { zero: false })).toEqual({ min: 40, max: 65, step: 5, ticks: [40, 45, 50, 55, 60, 65] });
	});

	it('음수가 있으면 0 을 사이에 두고 양쪽을 담는다', () => {
		expect(axisFor([-12, 30], { zero: true })).toEqual({ min: -20, max: 30, step: 10, ticks: [-20, -10, 0, 10, 20, 30] });
	});

	it('소수 간격의 눈금은 떠돌이 소수 오차 없이 그 자리에서 끊는다', () => {
		// 3 × 0.2 는 그대로 곱하면 0.6000000000000001 이다
		expect(axisFor([0.3, 0.9], { zero: false })).toEqual({ min: 0.2, max: 1, step: 0.2, ticks: [0.2, 0.4, 0.6, 0.8, 1] });
	});

	it('값이 하나뿐이면 그 값을 가운데 두고 넓힌다', () => {
		const axis = axisFor([50, 50], { zero: false });
		expect(axis.min).toBeLessThan(50);
		expect(axis.max).toBeGreaterThan(50);
	});

	it('값이 없거나 모두 0 이면 막대와 선 모두 0~1 을 고른다', () => {
		expect(axisFor([], { zero: true })).toEqual({ min: 0, max: 1, step: 0.2, ticks: [0, 0.2, 0.4, 0.6, 0.8, 1] });
		expect(axisFor([0, 0], { zero: true })).toEqual(axisFor([], { zero: true }));
		expect(axisFor([], { zero: false })).toEqual(axisFor([], { zero: true }));
		expect(axisFor([0, 0], { zero: false })).toEqual(axisFor([], { zero: true }));
	});

	it('아주 작은 값도 서로 다른 눈금으로 끊는다', () => {
		expect(axisFor([1e-9, 2e-9], { zero: false })).toEqual({
			min: 1e-9,
			max: 2e-9,
			step: 2e-10,
			ticks: [1e-9, 1.2e-9, 1.4e-9, 1.6e-9, 1.8e-9, 2e-9]
		});
		const tiny = axisFor([1e-100, 2e-100], { zero: false });
		expect(new Set(tiny.ticks).size).toBe(tiny.ticks.length);
		expect(tiny.ticks.length).toBeGreaterThanOrEqual(2);
	});

	it('가장 큰 유한한 수 가까이의 값도 유한한 눈금과 자리로 그린다', () => {
		for (const values of [[-1e308, 1e308], [1.7e308], [-1.7e308], [1e-320, 3e-320]]) {
			for (const zero of [true, false]) {
				const axis = axisFor(values, { zero });
				const where = JSON.stringify({ values, zero, axis });
				expect(axis.ticks.length, where).toBeGreaterThanOrEqual(2);
				expect(new Set(axis.ticks).size, where).toBe(axis.ticks.length);
				for (const v of [...axis.ticks, ...values]) {
					expect(Number.isFinite(v), where).toBe(true);
					expect(fromTop(v, axis), where).toBeGreaterThanOrEqual(-1e-9);
					expect(fromTop(v, axis), where).toBeLessThanOrEqual(1 + 1e-9);
				}
			}
		}
	});

	it('수로 나눌 수 없을 만큼 작은 값, 차가 아주 작은 큰 값, 촘촘한 눈금에서도 값을 다 담고 서로 다른 글의 눈금을 낸다', () => {
		const cases = [[-1e-320, 1e-320], [Number.MIN_VALUE], [-Number.MIN_VALUE], [1e14, 1e14 + 0.11], [1, 1.000000000001]];
		for (const values of cases) for (const zero of [true, false]) expectSoundAxis(values, zero);
	});

	it('어떤 크기의 값이든 축이 값을 다 담고, 눈금은 유한하게 오르며 글이 서로 다르고, 세로 자리는 0~1 이다', () => {
		const random = seededRandom(1219);
		/** 10 의 -323 제곱부터 308 제곱 사이의 크기를 고르게 고른 유한한 수 */
		const anyFinite = (): number => {
			const value = (random() < 0.5 ? -1 : 1) * (1 + random() * 8.9) * 10 ** Math.floor(random() * 632 - 323);
			return Number.isFinite(value) ? value : Number.MAX_VALUE;
		};
		for (let run = 0; run < 2000; run++) {
			const base = anyFinite();
			const form = Math.floor(random() * 3);
			// 값 하나, 서로 몇 ulp 만 다른 값 둘, 아무 크기의 값 여럿
			const values =
				form === 0
					? [base]
					: form === 1
						? [base, base + Math.abs(base) * Number.EPSILON * Math.ceil(random() * 1000)]
						: Array.from({ length: 2 + Math.floor(random() * 6) }, anyFinite);
			for (const zero of [true, false]) expectSoundAxis(values.filter(Number.isFinite), zero);
		}
	});

	it('유한하지 않은 값은 보지 않는다', () => {
		expect(axisFor([10, Number.NaN, Number.POSITIVE_INFINITY, 20], { zero: true })).toEqual(axisFor([10, 20], { zero: true }));
	});

	it('어떤 값들이든 값을 다 담고, 양 끝을 포함해 고른 간격으로 2~8 개의 눈금을 낸다', () => {
		const random = seededRandom(20261219);
		for (let run = 0; run < 2000; run++) {
			const scale = 10 ** Math.floor(random() * 10 - 4);
			const shift = (random() - 0.5) * 4 * scale;
			const values = Array.from({ length: 1 + Math.floor(random() * 12) }, () => shift + (random() - 0.5) * 2 * scale);
			for (const zero of [true, false]) {
				const axis = axisFor(values, { zero });
				const where = JSON.stringify({ values, zero, axis });
				const slack = axis.step * 1e-9;
				for (const v of values) {
					expect(v, where).toBeGreaterThanOrEqual(axis.min - slack);
					expect(v, where).toBeLessThanOrEqual(axis.max + slack);
				}
				expect(niceStep(axis.step), where).toBe(true);
				expect(axis.ticks.length, where).toBeGreaterThanOrEqual(2);
				expect(axis.ticks.length, where).toBeLessThanOrEqual(8);
				expect(axis.ticks[0], where).toBe(axis.min);
				expect(axis.ticks.at(-1), where).toBe(axis.max);
				for (let i = 1; i < axis.ticks.length; i++) {
					expect((axis.ticks[i] ?? 0) - (axis.ticks[i - 1] ?? 0), where).toBeCloseTo(axis.step, 9);
				}
				if (zero) expect(axis.ticks, where).toContain(0);
			}
		}
	});
});

describe('fromTop', () => {
	it('축의 위 끝은 0, 아래 끝은 1, 그 사이는 값에 비례한다', () => {
		const axis = axisFor([0, 100], { zero: true });
		expect(fromTop(100, axis)).toBe(0);
		expect(fromTop(0, axis)).toBe(1);
		expect(fromTop(25, axis)).toBeCloseTo(0.75, 12);
	});
});

describe('bandCenter', () => {
	it('범주 칸 n 개의 가운데는 1/2n 에서 시작해 1/n 씩 떨어진다', () => {
		expect([0, 1, 2, 3].map((i) => bandCenter(i, 4))).toEqual([0.125, 0.375, 0.625, 0.875]);
	});
});

describe('barSlot', () => {
	it('계열이 하나면 막대는 범주 칸 가운데에 칸 너비의 절반으로 선다', () => {
		const slot = barSlot(1, 4, 0, 1);
		expect(slot.left + slot.width / 2).toBeCloseTo(bandCenter(1, 4), 12);
		expect(slot.width).toBeCloseTo(0.25 * 0.5, 12);
	});

	it('계열이 여럿이면 범주 칸 가운데를 중심으로 겹치지 않게 차례로 늘어선다', () => {
		const slots = [0, 1, 2].map((j) => barSlot(2, 5, j, 3));
		const group = { left: slots[0]?.left ?? 0, right: (slots[2]?.left ?? 0) + (slots[2]?.width ?? 0) };
		expect((group.left + group.right) / 2).toBeCloseTo(bandCenter(2, 5), 12);
		for (let j = 1; j < slots.length; j++) {
			expect(slots[j]?.left ?? 0).toBeGreaterThan((slots[j - 1]?.left ?? 0) + (slots[j - 1]?.width ?? 0));
		}
		// 묶음은 범주 칸 안에 들고 이웃 칸과 띄어 있다
		expect(group.left).toBeGreaterThan(2 / 5);
		expect(group.right).toBeLessThan(3 / 5);
	});
});

describe('tickText', () => {
	it('간격의 소수 자리만큼 적고 천 단위마다 쉼표를 둔다', () => {
		expect(tickText(0, 20)).toBe('0');
		expect(tickText(12000, 2000)).toBe('12,000');
		expect(tickText(-1500000, 500000)).toBe('-1,500,000');
		expect(tickText(0.4, 0.2)).toBe('0.4');
		expect(tickText(1, 0.25)).toBe('1.00');
		expect(tickText(0.05, 0.05)).toBe('0.05');
	});

	it('소수 자리가 여섯을 넘는 간격과 10 의 21 제곱 이상의 값은 지수 꼴로 적는다', () => {
		expect(tickText(1.2e-9, 2e-10)).toBe('1.2e-9');
		expect(tickText(0, 2e-10)).toBe('0');
		expect(tickText(-5e-101, 2e-101)).toBe('-5e-101');
		expect(tickText(1.5e21, 5e20)).toBe('1.5e21');
		expect(tickText(0.000002, 0.000001)).toBe('0.000002');
	});
});

import { describe, expect, it } from 'vitest';
import { arrivedAt, grownAt, reachedAt, ringsAt, trackOf } from './track.ts';

// 타임라인의 자리와 때를 값으로 본다. 길이는 이웃한 두 항목의 간격을 1로 센다.

describe('trackOf', () => {
	it('지난 일이 없으면 지금이 왼쪽 끝에 서고 첫 항목을 반 칸 물린다', () => {
		expect(trackOf(3, 0)).toEqual({ at: [0.5, 1.5, 2.5], now: 0, span: 4.5 });
	});

	it('지난 일이 있으면 지금은 마지막 지난 일과 그다음 항목의 한가운데다', () => {
		expect(trackOf(5, 3)).toEqual({ at: [0, 1, 2, 3, 4], now: 2.5, span: 6 });
	});

	it('모두 지난 일이면 지금이 끝 항목의 반 칸 뒤이고, 끝 항목의 글은 그대로 두 칸을 쓴다', () => {
		expect(trackOf(4, 4)).toEqual({ at: [0, 1, 2, 3], now: 3.5, span: 5 });
	});

	it('항목이 하나이거나 없어도 지금이 전체 거리 안에 있고 간격을 나눌 수 있다', () => {
		expect(trackOf(1, 0)).toEqual({ at: [0.5], now: 0, span: 2.5 });
		expect(trackOf(1, 1)).toEqual({ at: [0], now: 0.5, span: 2 });
		expect(trackOf(0, 0)).toEqual({ at: [], now: 0, span: 2.5 });
	});
});

/** 0 부터 1 까지 200 칸의 진행도 */
const steps = Array.from({ length: 201 }, (_, i) => i / 200);

/** 뒤로 갈수록 줄지 않는다 */
const expectRising = (values: number[]): void => {
	for (const [i, value] of values.entries()) expect(value).toBeGreaterThanOrEqual(values[i - 1] ?? 0);
};

describe('진행도', () => {
	it('선은 진행도 0에서 시작해 0.9에서 지금에 닿고 더 가지 않는다', () => {
		expect(grownAt(0)).toBe(0);
		expect(grownAt(0.45)).toBeCloseTo(0.5, 10);
		expect(grownAt(0.9)).toBe(1);
		expect(grownAt(1)).toBe(1);
		expectRising(steps.map(grownAt));
	});

	it('지금 표시는 선이 닿은 뒤에 나타나 진행도 1에서 다 나타난다', () => {
		expect(arrivedAt(0)).toBe(0);
		expect(arrivedAt(0.9)).toBe(0);
		expect(arrivedAt(0.95)).toBeGreaterThan(0);
		expect(arrivedAt(1)).toBe(1);
		expectRising(steps.map(arrivedAt));
	});

	it('항목은 선의 끝이 점을 지나면서 선명해지고, 지금까지 자란 선 앞의 항목은 다 선명하다', () => {
		expect(reachedAt(0, 0)).toBe(0);
		expect(reachedAt(1.9, 2)).toBe(0);
		expect(reachedAt(2, 2)).toBe(0);
		expect(reachedAt(2.45, 2)).toBeCloseTo(1, 10);
		expectRising(steps.map((step) => reachedAt(step * 4, 2)));
		// 지금은 마지막 지난 일의 반 칸 뒤라, 선이 지금에 닿으면 마지막 지난 일도 다 선명하다
		const track = trackOf(5, 3);
		expect(track.at.slice(0, 3).map((at) => reachedAt(track.now, at))).toEqual([1, 1, 1]);
	});
});

describe('ringsAt', () => {
	it('어느 시각에서나 고리 둘의 퍼진 정도는 0 이상 1 미만이고 반 바퀴 엇갈린다', () => {
		for (const time of [0, 0.7, 1.4, 2.8, 3.5, 100.05, 86_400]) {
			const [first = Number.NaN, second = Number.NaN, ...rest] = ringsAt(time);
			expect(rest).toEqual([]);
			for (const spread of [first, second]) {
				expect(spread).toBeGreaterThanOrEqual(0);
				expect(spread).toBeLessThan(1);
			}
			expect(Math.abs(first - second)).toBeCloseTo(0.5, 8);
		}
	});

	it('2.8초마다 같은 모습이다', () => {
		expect(ringsAt(1)).toEqual(ringsAt(3.8).map((spread) => expect.closeTo(spread, 10)));
	});
});

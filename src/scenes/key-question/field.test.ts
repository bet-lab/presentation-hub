import { describe, expect, it } from 'vitest';
import { dotsOf } from './field.ts';

// 핵심 질문 뒤의 점들. 자리는 seed 로만 정해진다.

describe('dotsOf', () => {
	const REACH = 1000;

	it('같은 seed 면 같은 자리이고 다른 seed 면 다른 자리다', () => {
		expect(dotsOf(7, REACH)).toEqual(dotsOf(7, REACH));
		const one = dotsOf(7, REACH);
		const two = dotsOf(8, REACH);
		expect(two).toHaveLength(one.length);
		expect(two.filter((dot, i) => dot.x === one[i]?.x && dot.y === one[i]?.y)).toEqual([]);
		// seed 는 무늬를 돌릴 뿐이라 가운데에서의 거리는 같다
		expect(two.map((dot) => Math.hypot(dot.x, dot.y))).toEqual(one.map((dot) => expect.closeTo(Math.hypot(dot.x, dot.y), 6)));
	});

	it('모든 점이 reach 안에 있고, 가장 먼 점은 reach 에 닿을 만큼 멀다', () => {
		for (const seed of [0, 1, 2 ** 32 - 1]) {
			const far = dotsOf(seed, REACH).map((dot) => Math.hypot(dot.x, dot.y));
			expect(Math.max(...far)).toBeLessThanOrEqual(REACH);
			expect(Math.max(...far)).toBeGreaterThan(REACH * 0.99);
		}
	});

	it('강조색 점은 14개다', () => {
		expect(dotsOf(3, REACH).filter((dot) => dot.accent)).toHaveLength(14);
	});
});

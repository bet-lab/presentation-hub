import { describe, expect, it } from 'vitest';
import { seededRandom } from './core.ts';

const take = (next: () => number, count: number): number[] => Array.from({ length: count }, () => next());

describe('seededRandom', () => {
	it('같은 seed 는 같은 수열을 내고 값은 [0, 1) 이다', () => {
		const first = take(seededRandom(20261214), 2000);
		const second = take(seededRandom(20261214), 2000);
		expect(second).toEqual(first);
		for (const value of first) {
			expect(value).toBeGreaterThanOrEqual(0);
			expect(value).toBeLessThan(1);
		}
		// 다른 seed 는 다른 수열이다
		expect(take(seededRandom(20261215), 8)).not.toEqual(first.slice(0, 8));
		// 한쪽으로 몰리지 않는다(2000개의 평균)
		const mean = first.reduce((sum, value) => sum + value, 0) / first.length;
		expect(mean).toBeGreaterThan(0.45);
		expect(mean).toBeLessThan(0.55);
	});

	it('32비트 mulberry32 의 수열이다', () => {
		// 2**-32 를 곱한 32비트 정수다. 장면이 제 손으로 적던 생성기와 같은 값을 낸다.
		const reference = (seed: number): (() => number) => {
			let state = seed >>> 0;
			return () => {
				state = (state + 0x6d2b79f5) >>> 0;
				let t = state;
				t = Math.imul(t ^ (t >>> 15), t | 1);
				t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
				return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
			};
		};
		for (const seed of [0, 1, 7, 20261214, 2 ** 32 - 1]) {
			expect(take(seededRandom(seed), 16)).toEqual(take(reference(seed), 16));
		}
	});

	it('seed 0 과 2**32-1 을 받고 그 밖은 던진다', () => {
		expect(() => seededRandom(0)).not.toThrow();
		expect(() => seededRandom(2 ** 32 - 1)).not.toThrow();
		expect(() => seededRandom(-1)).toThrow('seed');
		expect(() => seededRandom(2 ** 32)).toThrow('seed');
		expect(() => seededRandom(1.5)).toThrow('seed');
		expect(() => seededRandom(Number.NaN)).toThrow('seed');
		expect(() => seededRandom(Infinity)).toThrow('seed');
		// 타입이 막는 값은 타입을 거치지 않는 호출로 넘긴다
		expect(() => Reflect.apply(seededRandom, undefined, ['7'])).toThrow('seed');
	});
});

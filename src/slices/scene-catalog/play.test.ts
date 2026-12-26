import { describe, expect, test } from 'vitest';
import { playPlan } from './play.client.ts';

const beats = [0.25, 1];
const plan = (from: number, still = false) => playPlan({ from, beats, beatDur: 1000, still });

describe('장면을 이어서 재생하는 길', () => {
	test('멈춤점 하나를 지나는 데 장면이 정한 시간이 걸리고, 마지막 멈춤점에서 끝난다', () => {
		const { at, duration } = plan(0);
		expect(duration).toBe(2000);
		expect([0, 1000, 2000].map(at)).toEqual([0, 0.25, 1]);
		// 멈춤점 사이는 빠짐없이 늘고, 멈춤점 앞뒤에서는 느리다
		const path = Array.from({ length: 41 }, (_, i) => at(i * 50));
		expect(path.every((value, i) => i === 0 || value > (path[i - 1] ?? 1))).toBe(true);
		expect(at(100)).toBeLessThan(0.25 * 0.1);
		expect(at(900)).toBeGreaterThan(0.25 * 0.9);
		expect(at(500)).toBeCloseTo(0.125);
	});

	test('시간을 넘기거나 거슬러도 길의 양 끝을 벗어나지 않는다', () => {
		const { at } = plan(0);
		expect(at(9999)).toBe(1);
		expect(at(-1)).toBe(0);
	});

	test('사이에서 시작하면 남은 만큼만 걸리고, 끝에서 누르면 처음부터 다시 간다', () => {
		const half = plan(0.625);
		expect(half.duration).toBe(500);
		expect([0, 500].map(half.at)).toEqual([0.625, 1]);
		expect(plan(0.25).duration).toBe(1000);
		expect(plan(1).duration).toBe(2000);
		expect(plan(1).at(0)).toBe(0);
	});

	test('움직임을 줄이라는 설정에서는 사이를 그리지 않고 멈춤점의 모습을 차례로 보인다', () => {
		const { at, duration } = plan(0, true);
		expect(duration).toBe(2000);
		expect([0, 999, 1000, 1999, 2000].map(at)).toEqual([0.25, 0.25, 1, 1, 1]);
	});
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_TIMER_MS, documentEffects } from './effects.client.ts';

// 플레이어 문서의 창으로 만든 효과 묶음의 타이머. 창의 타이머는 가짜 시계로 진행시킨다(실제 시간을 기다리지 않는다).

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('documentEffects 의 after', () => {
	it('브라우저 타이머의 한도(2,147,483,647ms)를 넘는 대기는 바로 끝나지 않고 그 한도로 낮춰 건다. 한도 안의 대기는 그대로 건다', () => {
		vi.useFakeTimers();
		const set = vi.spyOn(window, 'setTimeout');
		const effects = documentEffects(window, document);
		const long = vi.fn();
		const short = vi.fn();
		// 한도를 넘는 값을 그대로 걸면 브라우저는 넘쳐서 바로 실행한다
		effects.after(3_000_000_000, long);
		effects.after(1500, short);
		expect(MAX_TIMER_MS).toBe(2_147_483_647);
		expect(set.mock.calls.map((call) => call[1])).toEqual([MAX_TIMER_MS, 1500]);
		vi.advanceTimersByTime(1500);
		expect(short).toHaveBeenCalledTimes(1);
		expect(long).not.toHaveBeenCalled();
		vi.advanceTimersByTime(MAX_TIMER_MS - 1500);
		expect(long).toHaveBeenCalledTimes(1);
	});
});

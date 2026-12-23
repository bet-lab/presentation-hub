import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_TIMER_MS, afterFrames, documentEffects } from './effects.client.ts';

// 플레이어 문서의 창으로 만든 효과 묶음의 타이머와, 프레임을 세는 기다림. 창의 타이머는 가짜 시계로, 프레임과 문서의 가시성은 가짜
// 묶음으로 진행시킨다(실제 시간을 기다리지 않는다).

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

describe('afterFrames', () => {
	/** 프레임과 가시성만 있는 가짜 묶음. frame 은 걸린 프레임을 모두 부르고, hide 는 문서를 숨기고 알린다 */
	const fake = (hidden = false) => {
		const frames = new Set<() => void>();
		const listeners = new Set<() => void>();
		return {
			effects: {
				frame: (done: () => void) => {
					frames.add(done);
					return () => { frames.delete(done); };
				},
				hidden: () => hidden,
				onVisibilityChange: (listener: () => void) => {
					listeners.add(listener);
					return () => { listeners.delete(listener); };
				}
			},
			frame: () => {
				const due = [...frames];
				frames.clear();
				for (const done of due) done();
			},
			hide: () => {
				hidden = true;
				for (const listener of [...listeners]) listener();
			},
			/** 걸어 둔 프레임과 가시성 듣기의 수 */
			held: () => [frames.size, listeners.size]
		};
	};

	it('세기로 한 프레임이 모두 지나야 한 번 부르고, 걸어 둔 것을 남기지 않는다', () => {
		const f = fake();
		const done = vi.fn();
		afterFrames(f.effects, 2, done);
		f.frame();
		expect(done).not.toHaveBeenCalled();
		expect(f.held()).toEqual([1, 1]);
		f.frame();
		expect(done).toHaveBeenCalledTimes(1);
		expect(f.held()).toEqual([0, 0]);
	});

	it('프레임이 오지 않는 숨은 문서에서는 바로 부르고, 기다리는 사이에 숨으면 그때 부른다', () => {
		const behind = fake(true);
		const at = vi.fn();
		afterFrames(behind.effects, 2, at);
		expect(at).toHaveBeenCalledTimes(1);
		expect(behind.held()).toEqual([0, 0]);

		const f = fake();
		const done = vi.fn();
		afterFrames(f.effects, 2, done);
		f.frame();
		f.hide();
		expect(done).toHaveBeenCalledTimes(1);
		expect(f.held()).toEqual([0, 0]);
	});

	it('거두면 남은 프레임이 지나거나 문서가 숨어도 부르지 않는다', () => {
		const f = fake();
		const done = vi.fn();
		const cancel = afterFrames(f.effects, 2, done);
		f.frame();
		cancel();
		expect(f.held()).toEqual([0, 0]);
		f.frame();
		f.hide();
		expect(done).not.toHaveBeenCalled();
	});
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBakeQueue, type BakeJob } from './bake-queue.server.ts';

/** 실행 중 취소한 작업의 정리까지 시험이 직접 끝낸다. */
function held() {
	const started: BakeJob[] = [];
	const errors: string[] = [];
	const finishes: ((result?: 'busy') => void)[] = [];
	const queue = createBakeQueue({
		run(job) {
			started.push(job);
			return new Promise((resolve, reject) => {
				finishes.push((result) => (job.id === 'bad' ? reject(new Error('실패')) : resolve(result)));
			});
		},
		onError: (id) => errors.push(id)
	});
	return { queue, started, errors, finish: (result?: 'busy') => finishes.shift()?.(result) };
}

/** 기다리는 약속이 이미 풀렸는지 시계와 별개로 본다. */
function done(promise: Promise<void>): () => boolean {
	let settled = false;
	void promise.then(() => {
		settled = true;
	});
	return () => settled;
}

describe('자동 굽기', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('덱마다 마지막 저장 뒤 1초를 기다리고, 연속 저장은 하나로 합친다', async () => {
		const starts: [string, number][] = [];
		const queue = createBakeQueue({
			async run({ id }) {
				starts.push([id, Date.now()]);
			}
		});
		queue.invalidate('a');
		queue.invalidate('b');
		const idle = done(queue.idle());
		await vi.advanceTimersByTimeAsync(999);
		expect(starts).toEqual([]);
		queue.invalidate('a');
		await vi.advanceTimersByTimeAsync(999);
		expect(starts).toEqual([['b', 1000]]);
		expect(idle()).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(starts).toEqual([['b', 1000], ['a', 1999]]);
		expect(idle()).toBe(true);
		await queue.close();
	});

	it('재저장하면 실행을 즉시 무효로 하고 정리가 끝나야 뒤의 덱과 최신 판만 실행한다', async () => {
		const { queue, started, finish } = held();
		queue.invalidate('a');
		await vi.advanceTimersByTimeAsync(1000);
		const first = started[0];
		queue.invalidate('b');
		expect(first.isCurrent()).toBe(true);
		queue.invalidate('a');
		expect(first.signal.aborted).toBe(true);
		expect(first.isCurrent()).toBe(false);
		await vi.advanceTimersByTimeAsync(1000);
		queue.invalidate('a');
		const idle = done(queue.idle());
		await vi.advanceTimersByTimeAsync(1200);
		expect(started).toHaveLength(1);
		finish('busy');
		await vi.advanceTimersByTimeAsync(0);
		expect(started.map((job) => job.id)).toEqual(['a', 'b']);
		finish();
		await vi.advanceTimersByTimeAsync(0);
		expect(started.map((job) => job.id)).toEqual(['a', 'b', 'a']);
		expect(started.map((job) => job.isCurrent())).toEqual([false, false, true]);
		expect(idle()).toBe(false);
		finish();
		await vi.runAllTimersAsync();
		expect(idle()).toBe(true);
		expect(started).toHaveLength(3);
		expect(started[2].isCurrent()).toBe(false);
		await queue.close();
	});

	it('삭제로 실행·차례·타이머를 취소하고 늦은 실패도 버린다', async () => {
		const { queue, started, errors, finish } = held();
		queue.invalidate('bad');
		queue.invalidate('ready');
		await vi.advanceTimersByTimeAsync(1100);
		queue.invalidate('waiting');
		const idle = done(queue.idle());
		for (const id of ['bad', 'ready', 'waiting']) queue.cancel(id);
		expect(started[0].signal.aborted).toBe(true);
		await vi.advanceTimersByTimeAsync(2000);
		expect(idle()).toBe(false);
		finish();
		await vi.advanceTimersByTimeAsync(0);
		expect(idle()).toBe(true);
		expect(errors).toEqual([]);
		expect(started).toHaveLength(1);
		await queue.close();
	});

	it('잠금 경합은 1·2·4초 뒤로 미루고 그 사이 다른 덱을 굽는다. 새 저장은 재시도 간격을 초기화한다', async () => {
		const starts: [string, number][] = [];
		const queue = createBakeQueue({
			settleMs: 100,
			async run({ id }) {
				starts.push([id, Date.now()]);
				if (id === 'locked') return 'busy';
			}
		});
		queue.invalidate('locked');
		queue.invalidate('free');
		const idle = done(queue.idle());
		await vi.advanceTimersByTimeAsync(7100);
		expect(starts).toEqual([['locked', 100], ['free', 100], ['locked', 1100], ['locked', 3100], ['locked', 7100]]);
		expect(idle()).toBe(false);
		queue.invalidate('locked');
		await vi.advanceTimersByTimeAsync(1100);
		expect(starts.slice(5)).toEqual([['locked', 7200], ['locked', 8200]]);
		queue.cancel('locked');
		await vi.advanceTimersByTimeAsync(20_000);
		expect(starts).toHaveLength(7);
		expect(idle()).toBe(true);
		await queue.close();
	});

	it('실행 실패와 알림 오류 뒤에도 다음 덱을 굽는다', async () => {
		const errors: string[] = [];
		const baked: string[] = [];
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const queue = createBakeQueue({
				async run({ id }) {
					if (id === 'bad') throw new Error('실패');
					baked.push(id);
				},
				onError(id) {
					errors.push(id);
					throw new Error('알림 실패');
				}
			});
			queue.invalidate('bad');
			queue.invalidate('ok');
			await vi.runAllTimersAsync();
			expect(errors).toEqual(['bad']);
			expect(baked).toEqual(['ok']);
			await queue.close();
		} finally {
			log.mockRestore();
		}
	});

	it('두 번 닫아도 실행 종료를 기다리고 대기·재시도와 닫은 뒤 온 변경은 실행하지 않는다', async () => {
		const { queue, started, finish } = held();
		queue.invalidate('a');
		queue.invalidate('b');
		await vi.advanceTimersByTimeAsync(1100);
		queue.invalidate('c');
		const closed = [done(queue.close()), done(queue.close()), done(queue.idle())];
		queue.invalidate('d');
		expect(started[0].signal.aborted).toBe(true);
		expect(started[0].isCurrent()).toBe(false);
		await vi.advanceTimersByTimeAsync(0);
		expect(closed.some((check) => check())).toBe(false);
		finish('busy');
		await vi.runAllTimersAsync();
		expect(closed.every((check) => check())).toBe(true);
		expect(started).toHaveLength(1);
	});

	it('저장과 삭제 순서를 섞어도 한 번에 하나만 실행하고 각 덱은 마지막 저장만 남긴다', async () => {
		const seed = 1009;
		let random = seed;
		const wanted = new Map<string, number>();
		const baked = new Map<string, number>();
		let active = 0;
		let peak = 0;
		const queue = createBakeQueue({
			settleMs: 3,
			async run(job) {
				peak = Math.max(peak, ++active);
				const revision = wanted.get(job.id);
				await new Promise((resolve) => setTimeout(resolve, 5));
				if (job.isCurrent() && revision !== undefined) baked.set(job.id, revision);
				active--;
			}
		});
		for (let i = 0; i < 200; i++) {
			random = (random * 16807) % 2147483647;
			const id = String(random % 5);
			if (random % 3 === 0) {
				wanted.delete(id);
				baked.delete(id);
				queue.cancel(id);
			} else {
				wanted.set(id, i);
				queue.invalidate(id);
			}
			await vi.advanceTimersByTimeAsync(random % 7);
		}
		await vi.runAllTimersAsync();
		expect(peak, String(seed)).toBe(1);
		expect(baked, String(seed)).toEqual(wanted);
		await queue.close();
	});
});

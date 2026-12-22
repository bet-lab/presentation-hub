import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBakeQueue } from './bake-queue.server.ts';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function setup() {
	let locked = true;
	const onError = vi.fn();
	const run = vi.fn(async ({ id }: { id: string }) => {
		if (locked && id === 'a') return 'busy' as const;
	});
	const queue = createBakeQueue({ run, onError });
	queue.invalidate('a');
	return { queue, run, onError, release() { locked = false; } };
}

it('몇 분 뒤 풀린 잠금은 조용히 재시도하고 다른 덱은 먼저 굽는다', async () => {
	const { queue, run, onError, release } = setup();
	await vi.advanceTimersByTimeAsync(240_000);
	queue.invalidate('b');
	await vi.advanceTimersByTimeAsync(1000);
	expect(run.mock.lastCall?.[0].id).toBe('b');
	release();
	await vi.advanceTimersByTimeAsync(30_000);
	await queue.idle();
	expect(run.mock.lastCall?.[0].id).toBe('a');
	expect(onError).not.toHaveBeenCalled();
	await queue.close();
});

it('첫 거절 후 5분이 지나도 잠겨 있으면 한 번만 알리고 풀리면 경고를 거둔다', async () => {
	const { queue, onError, release } = setup();
	await vi.advanceTimersByTimeAsync(301_000);
	expect(onError).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(1000);
	expect(onError).toHaveBeenCalledTimes(1);
	expect(onError).toHaveBeenCalledWith('a', expect.any(Error));
	expect(queue.lockWarning('a')).toContain('재시도');
	expect(queue.lockWarning('b')).toBeUndefined();
	await vi.advanceTimersByTimeAsync(120_000);
	expect(onError).toHaveBeenCalledTimes(1);
	release();
	await vi.advanceTimersByTimeAsync(30_000);
	await queue.idle();
	expect(queue.lockWarning('a')).toBeUndefined();
	await queue.close();
});

it('재저장은 대기와 경고를 초기화하고 삭제·종료는 재시도를 걷는다', async () => {
	const { queue, run, onError } = setup();
	await vi.advanceTimersByTimeAsync(302_000);
	expect(onError).toHaveBeenCalledTimes(1);
	queue.invalidate('a');
	expect(queue.lockWarning('a')).toBeUndefined();
	run.mockClear();
	await vi.advanceTimersByTimeAsync(900);
	queue.invalidate('a');
	await vi.advanceTimersByTimeAsync(999);
	expect(run).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(1);
	expect(run).toHaveBeenCalledTimes(1);
	expect(onError).toHaveBeenCalledTimes(1);
	queue.cancel('a');
	await queue.idle();
	queue.invalidate('a');
	await vi.advanceTimersByTimeAsync(302_000);
	expect(onError).toHaveBeenCalledTimes(2);
	await queue.close();
	expect(queue.lockWarning('a')).toBeUndefined();
	expect(vi.getTimerCount()).toBe(0);
});

it('잠금이 풀린 다음 다른 오류가 나면 잠금 경고가 남지 않는다', async () => {
	const { queue, run, onError } = setup();
	await vi.advanceTimersByTimeAsync(302_000);
	const error = new Error('파일 오류');
	run.mockRejectedValueOnce(error);
	await vi.advanceTimersByTimeAsync(30_000);
	await queue.idle();
	expect(onError).toHaveBeenCalledTimes(2);
	expect(onError).toHaveBeenLastCalledWith('a', error);
	expect(queue.lockWarning('a')).toBeUndefined();
	await queue.close();
});

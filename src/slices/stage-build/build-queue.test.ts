import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBuildQueue } from './build-queue.server.ts';

// 시계는 시험이 쥔다. 빌드는 시험이 끝내라고 할 때 끝난다.

const SETTLE_MS = 150;

const queue = (): {
	q: ReturnType<typeof createBuildQueue>;
	starts: number[];
	finish(): void;
	readyAt(): number | null;
} => {
	const starts: number[] = [];
	const pending: (() => void)[] = [];
	const q = createBuildQueue({
		settleMs: SETTLE_MS,
		run: () => {
			starts.push(Date.now());
			return new Promise<void>((resolve) => pending.push(resolve));
		}
	});
	let ready: number | null = null;
	void q.ready.then(() => {
		ready = Date.now();
	});
	return {
		q,
		starts,
		finish: () => pending.shift()?.(),
		readyAt: () => ready
	};
};

/** 시계를 at 까지 돌린다 */
const at = async (ms: number): Promise<void> => {
	await vi.advanceTimersByTimeAsync(ms - Date.now());
};

describe('createBuildQueue', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('빌드가 도는 동안 온 변화는 끝난 뒤 한 번만, 마지막 변화 150ms 뒤에 빌드한다', async () => {
		const { q, starts, finish, readyAt } = queue();
		await at(100);
		q.changed();
		await at(290);
		q.changed();
		await at(300);
		finish();
		await at(300);
		// 첫 빌드가 끝나면 준비된다. 뒤따르는 빌드를 기다리지 않는다
		expect(readyAt()).toBe(300);
		expect(starts).toEqual([0]);
		await at(439);
		expect(starts).toEqual([0]);
		await at(440);
		expect(starts).toEqual([0, 440]);
		finish();
		await at(2000);
		expect(starts).toEqual([0, 440]);
		await q.close();
	});

	it('쉬는 동안 온 변화는 마지막 변화 150ms 뒤에 한 번 빌드한다', async () => {
		const { q, starts, finish } = queue();
		finish();
		await at(1000);
		q.changed();
		await at(1100);
		q.changed();
		await at(1249);
		expect(starts).toEqual([0]);
		await at(1250);
		expect(starts).toEqual([0, 1250]);
		finish();
		await at(3000);
		expect(starts).toEqual([0, 1250]);
		await q.close();
	});

	it('뒤따르는 빌드가 도는 동안 온 변화는 그 빌드가 끝난 뒤 한 번 더 빌드한다', async () => {
		const { q, starts, finish } = queue();
		await at(100);
		q.changed();
		await at(200);
		finish();
		await at(250);
		expect(starts).toEqual([0, 250]);
		await at(300);
		q.changed();
		await at(320);
		q.changed();
		await at(400);
		finish();
		// 400 에 끝났지만 마지막 변화(320)에서 150ms 가 지나야 시작한다
		await at(469);
		expect(starts).toEqual([0, 250]);
		await at(470);
		expect(starts).toEqual([0, 250, 470]);
		finish();
		await at(3000);
		expect(starts).toEqual([0, 250, 470]);
		await q.close();
	});

	it('닫으면 도는 빌드가 끝날 때까지 기다리고, 그 뒤의 변화로는 빌드하지 않는다', async () => {
		const { q, starts, finish } = queue();
		await at(100);
		q.changed();
		let closed = false;
		const closing = q.close().then(() => {
			closed = true;
		});
		await at(200);
		expect(closed).toBe(false);
		finish();
		await closing;
		q.changed();
		await at(3000);
		expect(starts).toEqual([0]);
	});
});

// 앞 빌드의 프로세스가 남으면 빌드는 막힘을 건다. 막힘은 시험이 쥔 약속이 풀릴 때 풀린다
describe('createBuildQueue 의 막힘', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	const blocker = (): { until: Promise<void>; lift(): void } => {
		let lift = (): void => {};
		const until = new Promise<void>((resolve) => {
			lift = resolve;
		});
		return { until, lift };
	};

	it('막힌 동안 온 변화는 기다리는 빌드로 남고, 막힘이 풀린 뒤에야 빌드한다', async () => {
		const { q, starts, finish, readyAt } = queue();
		const block = blocker();
		await at(100);
		// 첫 빌드가 답을 내기 전에 막힘을 건다(감시 빌드는 빌더가 돌려준 뒤 알리기 전에 건다)
		q.block(block.until);
		finish();
		await at(100);
		// 첫 빌드가 답을 냈으므로 준비는 된다. 막힘을 기다리지 않는다
		expect(readyAt()).toBe(100);
		q.changed();
		await at(200);
		q.changed();
		// 마지막 변화(200)에서 150ms 가 한참 지나도 막힌 동안은 시작하지 않는다
		await at(5000);
		expect(starts).toEqual([0]);
		block.lift();
		await at(5000);
		expect(starts).toEqual([0, 5000]);
		finish();
		await at(9000);
		expect(starts).toEqual([0, 5000]);
		await q.close();
	});

	it('막힘이 풀릴 때 마지막 변화에서 150ms 가 지나지 않았으면 그때까지 기다린다', async () => {
		const { q, starts, finish } = queue();
		const block = blocker();
		q.block(block.until);
		finish();
		await at(1000);
		q.changed();
		await at(1050);
		block.lift();
		await at(1149);
		expect(starts).toEqual([0]);
		await at(1150);
		expect(starts).toEqual([0, 1150]);
		finish();
		await q.close();
	});

	it('막힘이 둘이면 둘 다 풀려야 빌드한다. 막힘의 약속이 거절돼도 풀린 것으로 본다', async () => {
		const { q, starts, finish } = queue();
		const first = blocker();
		let fail = (): void => {};
		const second = new Promise<void>((_resolve, reject) => {
			fail = () => reject(new Error('막힘을 기다리다 실패했다'));
		});
		q.block(first.until);
		q.block(second);
		finish();
		q.changed();
		await at(1000);
		first.lift();
		await at(2000);
		expect(starts).toEqual([0]);
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		fail();
		await at(2000);
		expect(starts).toEqual([0, 2000]);
		expect(errors).toHaveBeenCalled();
		errors.mockRestore();
		finish();
		await q.close();
	});

	it('닫기는 막힘을 기다리지 않는다. 닫은 뒤에는 막힘이 풀려도 빌드하지 않는다', async () => {
		const { q, starts, finish } = queue();
		const block = blocker();
		q.block(block.until);
		finish();
		q.changed();
		await at(500);
		let closed = false;
		void q.close().then(() => {
			closed = true;
		});
		await at(500);
		expect(closed).toBe(true);
		block.lift();
		await at(3000);
		expect(starts).toEqual([0]);
	});
});

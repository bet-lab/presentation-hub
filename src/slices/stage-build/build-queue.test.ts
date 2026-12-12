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

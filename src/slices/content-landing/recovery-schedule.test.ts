/** 끊긴 쓰기를 다시 시도하는 간격과 멈추는 때를 실제 대기 없이 확인한다. */
import { expect, it } from 'vitest';
import { createRecoverySchedule, type RecoveryResult } from './recovery-schedule.server.ts';

/** 시계를 손으로 넘긴다. 복구를 시작한 시각만 기록한다. */
function fixture(recover: () => Promise<RecoveryResult> = async () => 'retry') {
	let now = 0;
	const state = { left: '' };
	const starts: number[] = [];
	const ticks = new Map<() => void, number>();
	const schedule = createRecoverySchedule({
		left: () => state.left,
		recover: () => {
			starts.push(now);
			return recover();
		},
		clock: (ms, tick) => {
			ticks.set(tick, now + ms);
			return () => ticks.delete(tick);
		}
	});
	async function advance(ms: number) {
		const end = now + ms;
		while (Math.min(...ticks.values()) <= end) {
			now = Math.min(...ticks.values());
			for (const [tick, time] of ticks) {
				if (time !== now) continue;
				ticks.delete(tick);
				tick();
			}
			await new Promise<void>((resolve) => setTimeout(resolve, 0));
		}
		now = end;
	}
	return { state, schedule, starts, ticks, advance };
}

it('남은 기록이 없으면 타이머를 걸지 않고, 남으면 간격을 두 배씩 늘리되 10초를 넘기지 않는다', async () => {
	const { state, schedule, starts, ticks, advance } = fixture();
	schedule.check();
	expect(ticks.size).toBe(0);
	state.left = 'hub-write.json:1';
	schedule.check();
	await advance(45_000);
	expect(starts).toEqual([250, 750, 1750, 3750, 7750, 15_750, 25_750, 35_750]);
	state.left = '';
	await advance(60_000);
	expect(starts).toHaveLength(9);
	expect(ticks.size).toBe(0);
	await schedule.close();
});

it('같은 기록의 다른 요청은 시도를 앞당기거나 미루지 않고, 새 기록이 생기면 처음 간격으로 돌아간다', async () => {
	const { state, schedule, starts, ticks, advance } = fixture();
	state.left = 'first';
	schedule.check();
	await advance(1750);
	expect(starts).toEqual([250, 750, 1750]);
	for (let i = 0; i < 5; i++) {
		schedule.check();
		await advance(300);
	}
	expect(ticks.size).toBe(1);
	expect(starts).toHaveLength(3);
	await advance(500);
	expect(starts).toEqual([250, 750, 1750, 3750]);
	state.left = 'second';
	schedule.check();
	await advance(250);
	expect(starts).toEqual([250, 750, 1750, 3750, 4000]);
	await schedule.close();
});

it('사람이 풀 상태는 1분에 한 번만 다시 보고, 풀리면 멈춘다', async () => {
	let result: RecoveryResult = 'person';
	const { state, schedule, starts, ticks, advance } = fixture(async () => result);
	state.left = 'staged';
	schedule.check();
	await advance(250);
	// 다른 저장이 끝날 때마다 신호가 와도 간격은 그대로다.
	for (let i = 0; i < 12; i++) {
		schedule.check();
		await advance(10_000);
	}
	expect(starts).toEqual([250, 60_250, 120_250]);
	result = 'retry';
	state.left = '';
	await advance(60_000);
	expect(ticks.size).toBe(0);
	await schedule.close();
});

it('복구가 도는 동안의 신호로 겹쳐 시작하지 않고, 던진 복구도 다시 시도하며 닫으면 도는 것까지 기다린다', async () => {
	const turns: PromiseWithResolvers<RecoveryResult>[] = [];
	const { state, schedule, starts, ticks, advance } = fixture(() => {
		const turn = Promise.withResolvers<RecoveryResult>();
		turns.push(turn);
		return turn.promise;
	});
	state.left = 'record';
	schedule.check();
	await advance(250);
	state.left = 'other record';
	schedule.check();
	await advance(5000);
	expect(starts).toHaveLength(1);
	turns[0].reject(new Error('복구 실패'));
	await new Promise<void>((resolve) => setTimeout(resolve, 0));
	// 복구가 도는 사이에 바뀐 기록이어도 처음 간격으로 돌아가지 않는다.
	await advance(499);
	expect(starts).toHaveLength(1);
	await advance(1);
	expect(starts).toHaveLength(2);
	let closed = false;
	const closing = schedule.close().then(() => { closed = true; });
	await new Promise<void>((resolve) => setTimeout(resolve, 0));
	expect(closed).toBe(false);
	turns[1].resolve('retry');
	await closing;
	schedule.check();
	expect(ticks.size).toBe(0);
});

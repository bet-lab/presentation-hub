/** 주기와 변경, 종료, 겹친 요청의 경합을 실제 대기 없이 일으킨다. */
import { expect, it } from 'vitest';
import { afterLiveChange } from './sync.decide.ts';
import { AutomaticSync, LandBeforeSync, ManualSync, RecoverSync, WaitForOthers } from './sync.model.ts';
import { createSyncSchedule, type ScheduledReport, type SyncSchedulePorts } from './sync-schedule.server.ts';
import { ConflictExperiment, SyncDelay } from './sync.values.ts';

const first = 'a'.repeat(40);
const second = 'b'.repeat(40);
const third = 'c'.repeat(40);
const synced: ScheduledReport = {
	state: 'synced', stage: 'done', problem: null, retry: 'none', head: first, remote: first, experiment: null
};
const conflict: ScheduledReport = {
	state: 'stopped', stage: 'conflict', problem: 'merge', retry: 'land', head: first, remote: second, experiment: 'sync-21'
};
const offline: ScheduledReport = {
	...synced, state: 'unpublished', stage: 'upload', problem: 'offline', retry: 'next'
};
const unreachable: ScheduledReport = { ...offline, state: 'stopped', stage: 'fetch', problem: 'fetch' };

/** 단발 타이머를 만료 순으로 깨운다. run이 실제 전송을 시작한 시각과 마지막 성공 시각을 독립적으로 관찰한다. */
function fixture(options: Partial<SyncSchedulePorts> = {}) {
	let now = 0;
	const starts: number[] = [];
	const ticks = new Map<() => void, number>();
	const { run = async () => synced, ...ports } = options;
	const schedule = createSyncSchedule({
		enabled: true,
		clock: (ms, tick) => {
			ticks.set(tick, now + ms);
			return () => ticks.delete(tick);
		},
		now: () => now,
		run: () => {
			starts.push(now);
			return run();
		},
		...ports
	});

	/** 같은 시각에 만료하는 신호와 해당 시각에 완료한 회차의 후속 작업을 함께 처리한다. */
	async function advance(ms: number) {
		await Promise.resolve();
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

	return { advance, schedule, ticks, starts };
}

it('기본 5분을 채워 가져오고 저장·반영은 마지막 새 커밋 뒤 5초에 한 번만 올린다', async () => {
	const { schedule, advance, starts } = fixture();
	await advance(299_999);
	expect(starts).toEqual([]);
	await advance(1);
	expect(starts).toEqual([300_000]);
	schedule.changed(second);
	await advance(4000);
	schedule.landed('feature', third);
	await advance(3000);
	schedule.changed(third);
	await advance(1999);
	expect(starts).toEqual([300_000]);
	await advance(1);
	expect(starts).toEqual([300_000, 309_000]);
	expect(schedule.read()?.lastSyncedAt).toBe('1970-01-01T00:05:09.000Z');
	await schedule.close();
});

it('지연 중 수동 요청이 변경을 인수하고 오래 걸리는 동안 주기와 다른 탭이 회차를 더 만들지 않는다', async () => {
	const gate = Promise.withResolvers<ScheduledReport>();
	const { schedule, advance, starts } = fixture({ run: () => gate.promise });
	schedule.changed(first);
	await advance(4999);
	const a = schedule.manual();
	expect(schedule.read()).toEqual({ report: null, running: true, lastSyncedAt: null });
	const b = schedule.manual();
	await advance(900_000);
	gate.resolve(synced);
	expect(await Promise.all([a, b])).toEqual([synced, synced]);
	expect(starts).toEqual([4999]);
	expect(schedule.read()?.lastSyncedAt).toBe(new Date(904_999).toISOString());
	await schedule.close();
});

it('큐에 줄 선 사이 이미 전송한 커밋의 만료 신호는 소비하고 이후 변경만 한 번 더 전송한다', async () => {
	for (const head of [first, second]) {
		const gate = Promise.withResolvers<ScheduledReport>();
		const { schedule, advance, starts } = fixture({ run: () => gate.promise });
		const active = schedule.manual();
		await Promise.resolve();
		schedule.changed(head);
		await advance(6000);
		expect(starts).toEqual([0]);
		gate.resolve(synced);
		await active;
		await schedule.close();
		expect(starts).toEqual(head === first ? [0] : [0, 6000]);
	}
});

it('회차 중 만료 후 또 바뀌면 앞 회차 종료 뒤에도 새 변경의 남은 지연을 지킨다', async () => {
	const gate = Promise.withResolvers<ScheduledReport>();
	const { schedule, advance, starts } = fixture({ run: () => gate.promise });
	const active = schedule.manual();
	await Promise.resolve();
	schedule.changed(second);
	await advance(6000);
	schedule.changed(third);
	await advance(100);
	gate.resolve(synced);
	await active;
	await advance(4899);
	expect(starts).toEqual([0]);
	await advance(1);
	expect(starts).toEqual([0, 11_000]);
	await schedule.close();
});

it('연결 실패가 이어지면 저장이 계속돼도 주기마다 한 번만 다시 시도하고 연결되면 스스로 끝낸다', async () => {
	const download: ScheduledReport = { ...offline, state: 'stopped', stage: 'download' };
	const next = [synced, unreachable, download, offline, synced];
	const { schedule, advance, starts, ticks } = fixture({ run: async () => next.shift() ?? synced });
	await schedule.manual();
	const last = schedule.read()?.lastSyncedAt;
	for (const failure of [unreachable, download, offline]) {
		await advance(300_000);
		expect(schedule.read()).toEqual({ report: failure, lastSyncedAt: last, running: false });
		for (const head of [second, third]) {
			schedule.changed(head);
			schedule.landed('other', head);
		}
		expect(ticks.size).toBe(1);
	}
	expect(starts).toEqual([0, 300_000, 600_000, 900_000]);
	await advance(299_999);
	expect(schedule.read()?.report).toEqual(offline);
	await advance(1);
	expect(starts).toEqual([0, 300_000, 600_000, 900_000, 1_200_000]);
	expect(schedule.read()).toEqual({ report: synced, lastSyncedAt: new Date(1_200_000).toISOString(), running: false });
	schedule.changed(second);
	await advance(5000);
	expect(starts).toHaveLength(6);
	await schedule.close();
});

it('다시 시도하는 회차 중의 저장은 실패하면 다음 주기를 기다리고 성공하면 조용해진 뒤 올린다', async () => {
	for (const result of [unreachable, synced]) {
		for (const elapsed of [1000, 60_000]) {
			const gate = Promise.withResolvers<ScheduledReport>();
			const { schedule, advance, starts } = fixture({
				initial: { report: unreachable, lastSyncedAt: null }, run: () => gate.promise
			});
			await advance(300_000);
			const active = schedule.manual();
			schedule.changed(second);
			await advance(elapsed);
			gate.resolve(result);
			await active;
			const wait = result === synced ? Math.max(5000 - elapsed, 0) : 300_000;
			if (wait) {
				await advance(wait - 1);
				expect(starts).toEqual([300_000]);
			}
			await advance(1);
			expect(starts).toEqual([300_000, 300_000 + elapsed + wait]);
			await schedule.close();
		}
	}
});

it('연결 실패로 끝난 채 다시 시작해도 첫 주기에 다시 시도한다', async () => {
	for (const report of [unreachable, offline]) {
		const { schedule, advance, starts } = fixture({ initial: { report, lastSyncedAt: null } });
		await advance(299_999);
		expect(starts).toEqual([]);
		await advance(1);
		expect(starts).toEqual([300_000]);
		expect(schedule.read()?.report).toEqual(synced);
		await schedule.close();
	}
});

it('원격의 파일을 읽지 못해 멈춘 채 다시 켜면 첫 주기에 한 번만 다시 받는다', async () => {
	for (const problem of ['requests', 'metadata'] as const) {
		const stopped: ScheduledReport = { ...unreachable, stage: 'download', problem, retry: 'manual' };
		const next = [stopped, synced];
		const { schedule, advance, starts } = fixture({
			initial: { report: stopped, lastSyncedAt: null }, run: async () => next.shift() ?? synced
		});
		await advance(900_000);
		expect([starts, schedule.read()?.report]).toEqual([[300_000], stopped]);
		await schedule.manual();
		expect(schedule.read()?.report).toEqual(synced);
		await schedule.close();
	}
	const { schedule, advance, starts } = fixture({
		initial: { report: { ...unreachable, stage: 'land', problem: 'prepare', retry: 'manual' }, lastSyncedAt: null }
	});
	await advance(900_000);
	expect(starts).toEqual([]);
	await schedule.close();
});

it('원격에 닿지 않는 동안에는 회차를 늘리지 않고 답하는지만 묻다가, 답하면 주기를 기다리지 않고 올린다', async () => {
	let asked = 0;
	let connected = false;
	const { schedule, advance, starts, ticks } = fixture({
		run: async () => connected ? synced : unreachable,
		reach: async () => {
			asked++;
			return connected ? 'answers' : 'silent';
		}
	});
	await schedule.manual();
	await advance(240_000);
	expect([asked, starts]).toEqual([8, [0]]);
	for (const head of [second, third]) schedule.changed(head);
	expect(schedule.read()).toEqual({ report: unreachable, running: false, lastSyncedAt: null });
	connected = true;
	await advance(29_999);
	expect(starts).toEqual([0]);
	await advance(1);
	expect(starts).toEqual([0, 270_000]);
	expect(schedule.read()?.report).toEqual(synced);
	expect(ticks.size).toBe(1);
	await advance(299_999);
	expect([asked, starts.length]).toEqual([9, 2]);
	await schedule.close();
});

it('끊긴 채 다시 시작해도 답하는지부터 묻고, 매체 저장소나 다른 허브를 기다릴 때는 묻지 않는다', async () => {
	const absent: ScheduledReport = { ...unreachable, stage: 'download', problem: 'absent' };
	for (const report of [unreachable, offline, absent]) {
		let asked = 0;
		const { schedule, advance, starts } = fixture({
			initial: { report, lastSyncedAt: null },
			reach: async () => {
				asked++;
				return 'answers';
			}
		});
		await advance(30_000);
		expect([asked, starts]).toEqual(report === unreachable ? [1, [30_000]] : [0, []]);
		await schedule.close();
	}
});

it('원격이 답하는데도 실패하는 회차와 사람이 고칠 실패는 짧게 되풀이하지 않는다', async () => {
	for (const { answer, rounds, asks } of [
		{ answer: 'answers', rounds: [0, 30_000, 330_000], asks: 19 },
		{ answer: 'refused', rounds: [0, 300_000, 600_000], asks: 2 }
	] as const) {
		let asked = 0;
		const { schedule, advance, starts } = fixture({
			run: async () => unreachable,
			reach: async () => {
				asked++;
				return answer;
			}
		});
		await schedule.manual();
		await advance(620_000);
		expect(starts).toEqual(rounds);
		expect(asked).toBe(asks);
		await schedule.close();
	}
});

it('돌아온 연결로 시작한 회차가 실패해도 계속 묻다가, 끊겼던 연결이 다시 돌아오면 그때마다 바로 시작한다', async () => {
	for (const { held = 0, calm, cut, rounds } of [
		{ calm: 1, cut: 1, rounds: [0, 30_000, 90_000] },
		{ held: 2, calm: 1, cut: 1, rounds: [0, 90_000, 150_000] },
		{ calm: 3, cut: 2, rounds: [0, 30_000, 180_000] },
		// 끊긴 채 주기를 넘겨 그 회차도 실패한다
		{ calm: 2, cut: 8, rounds: [0, 30_000, 330_000, 360_000] }
	]) {
		const answers = [...Array<'held'>(held).fill('held'), ...Array<'answers'>(calm).fill('answers'), ...Array<'silent'>(cut).fill('silent')];
		let asked = 0;
		const { schedule, advance, starts } = fixture({
			run: async () => asked > answers.length ? synced : unreachable, reach: async () => answers[asked++] ?? 'answers'
		});
		await schedule.manual();
		await advance(rounds.at(-1) ?? 0);
		expect(starts).toEqual(rounds);
		expect(schedule.read()?.report).toEqual(synced);
		await schedule.close();
	}
});

it('답하는 원격에서 실패했어도 한 번 성공한 뒤에 끊기면 다시 서두른다', async () => {
	const reports = [unreachable, unreachable, synced, unreachable, synced];
	const { schedule, advance, starts } = fixture({ run: async () => reports.shift() ?? synced, reach: async () => 'answers' });
	await schedule.manual();
	await advance(960_000);
	expect(starts).toEqual([0, 30_000, 330_000, 630_000, 660_000, 960_000]);
	await schedule.close();
});

it('묻는 사이에 수동 회차가 돌면 그 답을 버리고, 종료는 묻던 일을 끊고 끝까지 기다린다', async () => {
	const signals: AbortSignal[] = [];
	const late = Promise.withResolvers<'answers'>();
	let ended = false;
	const { schedule, advance, starts } = fixture({
		run: async () => unreachable,
		reach: (signal) => {
			signals.push(signal);
			if (signals.length === 1) return late.promise;
			return new Promise((_, reject) => {
				signal.addEventListener('abort', () => setTimeout(() => {
					ended = true;
					reject(new Error('끊음'));
				}, 0));
			});
		}
	});
	await schedule.manual();
	await advance(30_000);
	await schedule.manual();
	expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
	late.resolve('answers');
	await advance(30_000);
	expect(starts).toEqual([0, 30_000]);
	expect(signals.map(({ aborted }) => aborted)).toEqual([true, false]);
	await schedule.close();
	expect(ended).toBe(true);
	await advance(900_000);
	expect(starts).toHaveLength(2);
});

it('설정 오류와 변경을 확인할 수 없는 검사 실패는 명시적인 재시도로만 다시 연다', async () => {
	const setup: ScheduledReport = { ...unreachable, retry: 'manual' };
	const invalid: ScheduledReport = { ...setup, stage: 'land', problem: 'validation' };
	const next = [synced, setup, invalid, synced];
	const { schedule, advance, starts } = fixture({ run: async () => next.shift() ?? synced });
	await schedule.manual();
	const last = schedule.read()?.lastSyncedAt;
	for (const failure of [setup, invalid]) {
		await advance(1);
		expect(await schedule.manual()).toEqual(failure);
		schedule.changed(second);
		schedule.landed('other', third);
		await advance(900_000);
		expect(schedule.read()).toEqual({ report: failure, lastSyncedAt: last, running: false });
	}
	expect(starts).toHaveLength(3);
	await schedule.manual();
	await advance(300_000);
	expect(starts).toHaveLength(5);
	expect(schedule.read()?.lastSyncedAt).not.toBe(last);
	await schedule.close();
});

it('원격 미게시와 막힌 요청, 응답 분실은 성공 시각을 바꾸지 않고 다음 회차에서 다시 시도한다', async () => {
	const blocked: ScheduledReport = { ...offline, problem: 'requests', retry: 'next' };
	const failure: ScheduledReport = { ...offline, stage: 'push', problem: 'unknown', retry: 'next' };
	const next = [synced, blocked, failure];
	const { schedule, advance, starts } = fixture({ run: async () => next.shift() ?? synced });
	await schedule.manual();
	await advance(300_000);
	expect(schedule.read()).toEqual({ running: false, report: blocked, lastSyncedAt: new Date(0).toISOString() });
	schedule.changed(second);
	await advance(5000);
	expect(schedule.read()).toEqual({ running: false, report: failure, lastSyncedAt: new Date(0).toISOString() });
	await advance(300_000);
	expect(starts).toEqual([0, 300_000, 305_000, 605_000]);
	expect(schedule.read()?.report).toEqual(synced);
	await schedule.close();
});

it('복구는 한 차례 일찍 시도하고 권한이나 복구가 막히면 짧게 반복하지 않는다', async () => {
	const recovery: ScheduledReport = { ...conflict, stage: 'land', retry: 'recover', problem: 'recovery', experiment: null };
	const next = [recovery, null, synced];
	const { schedule, advance, starts } = fixture({ run: async () => next.shift() ?? null });
	await schedule.manual();
	await advance(304_999);
	expect(starts).toEqual([0, 5000]);
	expect(schedule.read()?.report).toEqual(recovery);
	await advance(1);
	expect(schedule.read()?.report).toEqual(synced);
	await schedule.close();
});

it('지정 실험이 반영되기 전까지 수동 실행과 다른 저장도 충돌을 해제하지 않는다', async () => {
	const next = [conflict, synced];
	const { schedule, advance, starts } = fixture({ run: async () => next.shift() ?? synced });
	await schedule.manual();
	schedule.changed(first);
	schedule.landed('sync-2', second);
	expect(await schedule.manual()).toEqual(conflict);
	await advance(600_000);
	expect(starts).toEqual([0]);
	schedule.landed('sync-21', third);
	await advance(5000);
	expect(starts).toEqual([0, 605_000]);
	expect(schedule.read()?.report).toEqual(synced);
	await schedule.close();
});

it('관리 실험 이름을 그대로 대조한다. 경로와 비슷한 이름, 수동 중단은 어떤 반영으로도 풀리지 않는다', () => {
	const exact = ConflictExperiment.parse('sync-21');
	if (!exact) throw new Error('관리 실험이 필요합니다.');
	const wait = new LandBeforeSync(exact);
	const manual = new ManualSync();
	const offlineWait = new WaitForOthers();
	let seed = 42;
	for (let i = 0; i < 100; i++) {
		seed = (seed * 16807) % 2147483647;
		const name = 'sync-' + seed;
		expect(afterLiveChange(wait, ConflictExperiment.parse(name)), name).toBe(wait);
		for (const invalid of [name + '/x', '../' + name, name + '\n', name + '-'.repeat(64), 'main']) {
			expect(ConflictExperiment.parse(invalid), invalid).toBeNull();
		}
	}
	expect(afterLiveChange(wait, exact)).toBeInstanceOf(AutomaticSync);
	expect(afterLiveChange(manual, exact)).toBe(manual);
	expect(afterLiveChange(offlineWait, exact)).toBe(offlineWait);
	expect(afterLiveChange(new RecoverSync(), null)).toBeInstanceOf(AutomaticSync);
});

it('원격을 두지 않은 기기는 타이머와 수동 전송을 열지 않는다', async () => {
	const { schedule, advance, starts, ticks } = fixture({ enabled: false });
	schedule.changed();
	schedule.landed('sync-21');
	await advance(600_000);
	expect(schedule.read()).toBeNull();
	expect(await schedule.manual()).toMatchObject({ state: 'disabled' });
	expect([ticks.size, starts.length]).toEqual([0, 0]);
	await schedule.close();
});

it('종료는 접수한 회차를 기다리고 예약·늦은 신호·새 수동 요청은 막는다', async () => {
	const gate = Promise.withResolvers<ScheduledReport>();
	const { schedule, starts, ticks } = fixture({ run: () => gate.promise });
	const active = schedule.manual();
	schedule.changed(second);
	const late = [...ticks.keys()];
	const closing = schedule.close();
	schedule.changed(third);
	for (const tick of late) tick();
	expect(await schedule.manual()).toBeNull();
	expect(schedule.read()?.running).toBe(true);
	gate.resolve(synced);
	await closing;
	expect(schedule.read()?.running).toBe(false);
	await active;
	await schedule.close();
	expect([ticks.size, starts.length]).toEqual([0, 1]);
});

it('잘못된 시간 설정이 빠른 재시도 루프를 만들기 전에 거부한다', () => {
	for (const ms of [0, -1, 0.5, NaN, Infinity, 2_147_483_648]) {
		expect(() => SyncDelay.quiet(ms)).toThrow(RangeError);
		expect(() => SyncDelay.interval(ms)).toThrow(RangeError);
		expect(() => SyncDelay.reconnect(ms)).toThrow(RangeError);
	}
	expect(SyncDelay.interval(2_147_483_647).ms).toBe(2_147_483_647);
});

it('별도 실험의 공유·열기·삭제 결과가 라이브 경고나 마지막 성공 시각을 덮지 않는다', async () => {
	const queue: ScheduledReport[] = [offline];
	const { schedule, advance } = fixture({ run: async () => queue.shift() ?? null });
	await schedule.manual();
	for (const stage of ['share', 'open', 'delete', 'done'] as const) {
		queue.push({ ...synced, stage, experiment: 'feature' });
		await advance(100);
		expect(await schedule.manual()).toBeNull();
		expect(schedule.read()).toEqual({ report: offline, running: false, lastSyncedAt: null });
	}
	await schedule.close();
});

it('검사를 끝내지 못한 같은 변경은 5·10·20·40분 간격으로 기다리고 성공하면 기본 주기로 돌아간다', async () => {
	let result: ScheduledReport = { ...synced, state: 'stopped', stage: 'land', problem: 'prepare', remote: second, retry: 'next' };
	let checks = 0;
	const { schedule, advance, starts } = fixture({ run: async () => result, changedTips: async () => { checks++; return false; } });
	await schedule.manual();
	for (const minutes of [5, 10, 20, 40, 40]) {
		const count = starts.length;
		schedule.changed(third);
		await advance(minutes * 60_000 - 1);
		expect(starts).toHaveLength(count);
		await advance(1);
		expect(starts).toHaveLength(count + 1);
	}
	expect(checks).toBe(18);
	result = { ...result, remote: third };
	await schedule.manual();
	await advance(300_000);
	expect(starts).toHaveLength(8);
	result = synced;
	await schedule.manual();
	await advance(300_000);
	expect(starts).toHaveLength(10);
	await schedule.close();
});

it('중단 대기 중에는 매 주기 커밋만 보고 달라진 첫 주기에 검사하고 간격을 초기화한다', async () => {
	let result: ScheduledReport = { ...synced, state: 'stopped', stage: 'land', problem: 'prepare', remote: second, retry: 'next' };
	const { schedule, advance, starts } = fixture({
		run: async () => result,
		changedTips: async (last) => last.remote !== result.remote || last.head !== result.head
	});
	await schedule.manual();
	await advance(900_000);
	expect(starts).toEqual([0, 300_000, 900_000]);
	result = { ...result, head: third };
	await advance(600_000);
	expect(starts).toEqual([0, 300_000, 900_000, 1_200_000, 1_500_000]);
	result = { ...result, remote: first };
	await advance(300_000);
	expect(starts.at(-1)).toBe(1_800_000);
	await schedule.close();
});

it('내용 오류 뒤에는 커밋만 확인하고, 같은 판을 다시 검사하지 않으며 종료와 겹친 조회는 무시한다', async () => {
	const initial = { report: { ...synced, state: 'stopped', stage: 'land', problem: 'validation', remote: second, retry: 'manual' } as const, lastSyncedAt: null };
	let checks = 0;
	const { schedule, advance, starts } = fixture({
		initial, changedTips: async (_, signal) => {
			checks++;
			if (checks === 1) return false;
			await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
			return true;
		}
	});
	await advance(600_000);
	await schedule.close();
	expect(checks).toBe(2);
	expect(starts).toEqual([]);
});

it('검사 중단 사이에 원격을 한 번 읽지 못해도 같은 두 커밋의 대기를 이어 간다', async () => {
	const interrupted: ScheduledReport = { ...synced, state: 'stopped', stage: 'land', problem: 'prepare', remote: second, retry: 'next' };
	const fetch = { ...unreachable, remote: null };
	const rounds = [interrupted, fetch, interrupted, fetch, interrupted];
	const { schedule, advance, starts } = fixture({
		run: async () => rounds.shift() ?? interrupted, changedTips: async () => false
	});
	await schedule.manual();
	await advance(9 * 300_000);
	expect(starts.map((start) => start / 300_000)).toEqual([0, 1, 2, 4, 5, 9]);
	await schedule.close();
});

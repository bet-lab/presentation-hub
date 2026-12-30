/** 기기 정리 주기와 보존 경계, 부분 성공과 실패를 주입한 시간으로 확인한다. */
import { expect, it } from 'vitest';
import { createCleanupSchedule, type CleanupRunResult, type CleanupSchedulePorts } from './cleanup-schedule.server.ts';
import { deletion, readDeletions } from './cleanup-history.wire.ts';
import type { CleanupEntry } from './sync-status.server.ts';

const item: CleanupEntry = { category: 'generation', name: 'a'.repeat(16), deletedAt: '2026-12-22T00:00:00.000Z' };

/** 타이머를 직접 깨우고 실제 삭제 포트에 넘긴 시각과 기한, 기록 가능한 성공분을 관찰한다. */
function fixture(options: Partial<CleanupSchedulePorts> = {}) {
	let time = 0;
	const timers = new Map<() => void, number>();
	const runs: number[][] = [];
	const entries: CleanupEntry[] = [];
	const errors: string[] = [];
	const { run, ...ports } = options;
	const schedule = createCleanupSchedule({
		enabled: true,
		now: () => time,
		clock: (ms, tick) => {
			timers.set(tick, time + ms);
			return () => timers.delete(tick);
		},
		history: {
			read: async () => entries,
			record: async (items) => { entries.push(...items); return true; },
			flush: async () => true
		},
		onFailure: (problem) => errors.push(problem),
		run: async (now, keep, record) => {
			runs.push([now, keep]);
			return run ? run(now, keep, record) : [];
		},
		...ports
	});

	/** 타이머 만료와 회차 완료를 분리해 긴 회차의 주기 밀림을 재현한다. */
	function advance(ms: number) {
		time += ms;
		for (const [tick, due] of timers) {
			if (due > time) continue;
			timers.delete(tick);
			tick();
		}
	}

	return { schedule, timers, advance, runs, entries, errors };
}

it('기본 보존 30일을 타이머로 쓰지 않고 첫 하루와 회차 종료 뒤 하루에 각각 실행한다', async () => {
	const { schedule, advance, timers, runs } = fixture();
	expect([...timers.values()]).toEqual([86_400_000]);
	advance(86_399_999);
	expect(runs).toEqual([]);
	advance(1);
	expect(timers.size).toBe(0);
	await schedule.runOnce();
	expect(runs).toEqual([[86_400_000, 2_592_000_000]]);
	expect([...timers.values()]).toEqual([172_800_000]);
	await schedule.close();
	expect(timers.size).toBe(0);
});

it('열린 회차에 합류하며 늦은 타이머와 회차 중에 지난 주기를 쌓지 않는다', async () => {
	const gate = Promise.withResolvers<CleanupRunResult>();
	const started = Promise.withResolvers<void>();
	const { schedule, advance, timers, runs, entries } = fixture({
		intervalMs: 10, retentionMs: 30,
		run: () => { started.resolve(); return gate.promise; }
	});
	const [late] = timers.keys();
	advance(4);
	const a = schedule.runOnce();
	await started.promise;
	advance(50);
	const b = schedule.runOnce();
	gate.resolve({ entries: [item], skipped: true });
	expect(await Promise.all([a, b])).toEqual(['skipped', 'skipped']);
	late();
	expect(runs).toEqual([[4, 30]]);
	expect(entries).toEqual([item]);
	expect([...timers.values()]).toEqual([64]);
	await schedule.close();
});

it('종료는 진행 중인 이력까지 기다리며 반복 종료와 늦은 요청은 새 삭제를 만들지 않는다', async () => {
	const gate = Promise.withResolvers<CleanupRunResult>();
	const started = Promise.withResolvers<void>();
	const { schedule, timers, entries, runs } = fixture({ run: () => { started.resolve(); return gate.promise; } });
	const active = schedule.runOnce();
	await started.promise;
	let closed = false;
	const drain = schedule.close().then(() => { closed = true; });
	expect(await schedule.runOnce()).toBe('closed');
	expect(closed).toBe(false);
	gate.resolve([item]);
	await drain;
	expect(entries).toEqual([item]);
	expect(await active).toBe('completed');
	await schedule.close();
	expect([timers.size, runs.length]).toEqual([0, 1]);
});

it('실행 중 예외나 건너뜀이 앞 단계 성공분을 거두지 않고 다음 회차를 막지 않는다', async () => {
	let attempt = 0;
	const { schedule, errors, entries } = fixture({
		run: async (_, __, record) => {
			attempt++;
			if (attempt === 1) {
				await record([item]);
				throw new Error('/private/secret');
			}
			if (attempt === 2) return null;
			return [];
		}
	});
	expect(await schedule.runOnce()).toBe('failed');
	expect(await schedule.runOnce()).toBe('skipped');
	expect(await schedule.runOnce()).toBe('completed');
	expect(entries).toEqual([item]);
	expect(errors).toEqual(['failed']);
	await schedule.close();
});

it('저장 실패와 실행 실패를 따로 알리고 이력 재시도가 막힌 동안에는 삭제하지 않는다', async () => {
	let available = true;
	const { schedule, errors, runs } = fixture({
		history: {
			read: async () => [],
			record: async () => { throw new Error('/bad/record'); },
			flush: async () => available
		},
		run: async (_, __, record) => {
			await record([item]);
			throw new Error('/bad/work');
		}
	});
	expect(await schedule.runOnce()).toBe('history-failed');
	available = false;
	expect(await schedule.runOnce()).toBe('history-failed');
	expect(runs).toHaveLength(1);
	expect(errors).toEqual(['failed', 'history-failed', 'history-failed']);
	available = true;
	await schedule.close();
});

it('비활성 상태와 불명확한 시각에는 삭제를 시작하지 않는다', async () => {
	const disabled = fixture({ enabled: false });
	expect(await disabled.schedule.runOnce()).toBe('skipped');
	expect([disabled.runs.length, disabled.timers.size]).toEqual([0, 0]);
	await disabled.schedule.close();
	for (const time of [NaN, Infinity, -1, 0.1, Date.UTC(10000, 0, 1), Number.MAX_SAFE_INTEGER]) {
		const { schedule, runs } = fixture({ now: () => time });
		expect(await schedule.runOnce()).toBe('failed');
		expect(runs).toEqual([]);
		await schedule.close();
	}
});

it('보존 기간은 실행 주기와 달리 32비트 타이머 상한을 넘을 수 있다', () => {
	for (const ms of [0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
		expect(() => fixture({ intervalMs: ms })).toThrow(RangeError);
		expect(() => fixture({ retentionMs: ms })).toThrow(RangeError);
	}
	expect(() => fixture({ intervalMs: 2_147_483_648 })).toThrow(RangeError);
});

it('임의의 매체 해시도 선두 두 자리와 조각 폴더가 일치하는 기기 경로만 이력으로 왕복한다', () => {
	let seed = 17;
	for (let i = 0; i < 100; i++) {
		seed = (seed * 16807) % 2147483647;
		const hash = seed.toString(16).padStart(8, '0').repeat(8);
		const media = { category: 'media', name: 'objects/' + hash.slice(0, 2) + '/' + hash, deletedAt: item.deletedAt };
		expect(readDeletions(JSON.stringify({ version: 1, entries: [media] })), hash).toEqual([media]);
		for (const name of ['objects/ff/' + hash, media.name + '\n', '/' + media.name, '../' + media.name, media.name.slice(1)]) {
			expect(deletion({ ...media, name }), name).toBeNull();
		}
	}
});

it('이력 한 묶음에서 날짜가 바뀌거나 필드가 누락·중복·추가되면 그 묶음을 거절한다', () => {
	for (const invalid of [null, 0, { ...item, name: 'decks' }, { ...item, deletedAt: '2026-02-29T00:00:00Z' },
		{ ...item, deletedAt: '2026-01-01T00:00:00+09:00' }, { ...item, error: 'secret' }, { ...item, category: 'cache' }]) {
		expect(deletion(invalid)).toBeNull();
		expect(readDeletions(JSON.stringify({ version: 1, entries: [item, invalid] }))).toEqual([]);
	}
	const text = JSON.stringify({ version: 1, entries: [item] });
	for (const malformed of [text.slice(0, -1), text.replace('{', '{"version":1,'), text.replace('"version":1', '"version":2')]) {
		expect(readDeletions(malformed)).toEqual([]);
	}
});

it('보류와 실패가 이어지면 15분, 1시간, 6시간까지 늦추고 완료하면 다시 하루를 센다', async () => {
	let index = 0;
	const { advance, schedule, timers } = fixture({ random: () => 0.5, run: async () => {
		if (++index === 2) throw new Error('중단');
		return index === 5 ? [] : null;
	} });
	let now = 0;
	for (const minutes of [15, 60, 360, 360, 1440, 15]) {
		const [due] = timers.values();
		advance(due - now);
		now = due;
		await schedule.runOnce();
		const jitter = minutes === 1440 ? 0 : 15_000;
		expect([...timers.values()]).toEqual([now + minutes * 60_000 + jitter]);
	}
	await schedule.close();
});

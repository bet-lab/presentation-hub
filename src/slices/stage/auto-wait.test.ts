import { describe, expect, it } from 'vitest';
import { createAutoWait } from './auto-wait.client.ts';

// 자동 진행의 대기. 확대한 동안에는 남은 시간을 붙들어 두고, 원래 크기로 돌아오면 이어 센다.

function bench() {
	let now = 0;
	let timers: { at: number; done(): void }[] = [];
	const asked: number[] = [];
	const went: number[] = [];
	const wait = createAutoWait({
		now: () => now,
		after: (ms, done) => {
			asked.push(ms);
			const timer = { at: now + ms, done };
			timers.push(timer);
			return () => { timers = timers.filter((one) => one !== timer); };
		}
	});
	return {
		wait, went, asked,
		start: (ms: number, left?: number) => wait.start(ms, () => went.push(now), left),
		pass: (ms: number) => {
			now += ms;
			const due = timers.filter(({ at }) => at <= now);
			timers = timers.filter(({ at }) => at > now);
			for (const { done } of due) done();
		}
	};
}

describe('자동 진행의 대기', () => {
	it('확대한 동안 멈추고, 돌아오면 남은 시간만 더 기다린다', () => {
		const b = bench();
		b.start(1000);
		b.pass(700);
		b.wait.pause(true);
		b.pass(60_000);
		expect(b.went).toEqual([]);
		b.wait.pause(false);
		b.pass(299);
		expect(b.went).toEqual([]);
		b.pass(1);
		expect(b.went).toEqual([61_000]);
	});

	it('대기가 없던 자리는 확대했다 돌아와도 넘어가지 않는다', () => {
		const b = bench();
		b.wait.pause(true);
		b.wait.pause(false);
		b.pass(60_000);
		expect(b.went).toEqual([]);
	});

	it('확대한 동안 닿은 자리의 대기는 돌아온 뒤부터 다 센다', () => {
		const b = bench();
		b.wait.pause(true);
		b.start(1000);
		b.pass(5000);
		b.wait.pause(false);
		b.pass(999);
		expect(b.went).toEqual([]);
		b.pass(1);
		expect(b.went).toEqual([6000]);
	});

	it('확대한 채 가렸다 걷어도 넘어가지 않고, 남은 시간은 그대로다', () => {
		const b = bench();
		b.start(1000);
		b.pass(400);
		b.wait.pause(true);
		b.wait.cover(true);
		b.pass(5000);
		b.wait.cover(false);
		b.pass(5000);
		expect(b.went).toEqual([]);
		b.wait.pause(false);
		b.pass(600);
		expect(b.went).toHaveLength(1);
	});

	it('세워 둔 동안 때가 됐으면 세운 것과 확대를 모두 푼 뒤에 넘어간다', () => {
		const b = bench();
		b.start(1000);
		b.wait.freeze(true);
		b.pass(1000);
		b.wait.pause(true);
		b.wait.freeze(false);
		expect(b.went).toEqual([]);
		b.wait.pause(false);
		expect(b.went).toEqual([1000]);
	});

	it('기다리지 않는 자리(0ms)도 타이머로 넘긴다. 세우거나 가렸다 풀 때도 같다', () => {
		const holds: Record<string, (b: ReturnType<typeof bench>) => void> = {
			그대로: () => undefined,
			'세웠다 풂': (b) => { b.wait.freeze(true); b.wait.freeze(false); },
			'가렸다 걷음': (b) => { b.wait.cover(true); b.pass(0); b.wait.cover(false); },
			'확대했다 돌아옴': (b) => { b.wait.pause(true); b.wait.pause(false); }
		};
		for (const [name, hold] of Object.entries(holds)) {
			const b = bench();
			b.start(0);
			hold(b);
			expect([name, b.went, b.asked.every((ms) => ms === 0)]).toEqual([name, [], true]);
			b.pass(0);
			expect([name, b.went]).toEqual([name, [0]]);
		}
	});

	it('같은 자리를 다시 그린 대기는 확대해 붙들어 둔 남은 시간부터 잇는다', () => {
		const b = bench();
		b.start(1000);
		b.pass(700);
		expect(b.wait.left()).toBeNull();
		b.wait.pause(true);
		const left = b.wait.left();
		expect(left).toBe(300);
		b.wait.stop();
		b.start(1000, left ?? undefined);
		b.wait.pause(false);
		b.pass(300);
		expect(b.went).toEqual([1000]);
	});

	it('가림을 걷으면 처음부터 다시 세고, 그만둔 대기는 되살아나지 않는다', () => {
		const b = bench();
		b.start(1000);
		b.pass(900);
		b.wait.cover(true);
		b.pass(1000);
		b.wait.cover(false);
		b.pass(999);
		expect(b.went).toEqual([]);
		b.wait.pause(true);
		b.wait.stop();
		b.wait.pause(false);
		b.pass(5000);
		expect(b.went).toEqual([]);
	});
});

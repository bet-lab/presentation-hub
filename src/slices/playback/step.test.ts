import { describe, expect, it } from 'vitest';
import { initialPlayback, stepPlayback, type PlaybackEffectJson, type PlaybackEventJson, type PlaybackJson } from './index.ts';

type StopInput = { segment: number; at: number; dur: number; autoAfter?: number };

// 손으로 적은 펴 놓은 덱(TimelineJson 꼴). at 은 초, dur 와 autoAfter 는 ms 다.
const timeline = (stops: StopInput[], morph?: { segment: number; candidates: string[] }) => ({
	canvas: { w: 1280, h: 720 },
	theme: 'default',
	segments: Array.from({ length: stops.reduce((n, stop) => Math.max(n, stop.segment + 1), 0) }, (_, i) => ({
		id: `seg-${i}`,
		scene: 'sample-card',
		sceneFound: true,
		sceneVersion: 1,
		seed: i,
		props: {},
		range: [0, 1],
		enter: { kind: morph?.segment === i ? 'morph' : 'crossfade', dur: 500, ease: 'ease-in-out', params: null },
		continueFrom: null,
		morphCandidates: morph?.segment === i ? morph.candidates : [],
		warnings: []
	})),
	stops: stops.map((stop) => ({
		segment: stop.segment,
		progress: 0.5,
		at: stop.at,
		dur: stop.dur,
		ease: 'ease-in-out',
		autoAfter: stop.autoAfter ?? null
	}))
});

// 구간 셋, 정지 자리 여섯. 4 는 2초 뒤 저절로 넘어간다
const MAIN = timeline([
	{ segment: 0, at: 0, dur: 0 },
	{ segment: 0, at: 1.2, dur: 1200 },
	{ segment: 0, at: 2, dur: 800 },
	{ segment: 1, at: 0, dur: 500 },
	{ segment: 1, at: 0.6, dur: 600, autoAfter: 2000 },
	{ segment: 2, at: 0, dur: 400 }
]);

// 사건을 차례로 넣는 재생. send 는 그 사건의 효과를 돌려준다
const player = (deck: ReturnType<typeof timeline>, at = 0, now = 0) => {
	let state: PlaybackJson = initialPlayback(deck, at, now);
	return {
		send(event: PlaybackEventJson): PlaybackEffectJson[] {
			const result = stepPlayback(state, event);
			state = result.state;
			return result.effects;
		},
		get state(): PlaybackJson {
			return state;
		}
	};
};

// 프레임 효과. 시각과 t 는 소수 계산이라 가까운 값으로 견준다
const frame = (move: number, stop: number, t: number, time: number, transition: { from: number; t: number } | null = null) => ({
	frame: {
		move,
		stop,
		t: expect.closeTo(t, 9),
		time: expect.closeTo(time, 9),
		transition: transition === null ? null : { from: transition.from, t: expect.closeTo(transition.t, 9) }
	}
});

const RESULTS = ['ready', 'cancelled', 'timeout', 'failed'] as const;

// 값 안의 수를 모두 모은다
const numbersIn = (value: unknown): number[] => {
	if (typeof value === 'number') return [value];
	if (typeof value !== 'object' || value === null) return [];
	return Object.values(value).flatMap(numbersIn);
};

describe('stepPlayback', () => {
	it('다음은 그 멈춤점의 dur 동안 t 를 0에서 1로 올리고, 마지막 멈춤점이면 다음 구간의 전환을 시작한다', () => {
		const p = player(MAIN);
		expect(p.send({ seek: 0 })).toEqual([frame(1, 0, 1, 0), { settle: 1 }]);
		// 이동은 다음을 누른 뒤 처음 온 틱에서 시작한다
		expect(p.send({ next: true })).toEqual([frame(2, 1, 0, 0)]);
		expect(p.send({ tick: 1000 })).toEqual([frame(2, 1, 0, 0)]);
		expect(p.send({ tick: 1600 })).toEqual([frame(2, 1, 0.5, 0.6)]);
		expect(p.send({ tick: 2200 })).toEqual([frame(2, 1, 1, 1.2), { settle: 2 }]);
		expect(p.send({ next: true })).toEqual([frame(3, 2, 0, 1.2)]);
		expect(p.send({ tick: 2200 })).toEqual([frame(3, 2, 0, 1.2)]);
		expect(p.send({ tick: 3000 })).toEqual([frame(3, 2, 1, 2), { settle: 3 }]);
		// 구간 0 의 마지막 멈춤점에서 다음: 구간 1 의 도착 화면으로 가는 전환. from 은 지금 자리의 구간이다
		expect(p.send({ next: true })).toEqual([frame(4, 3, 0, 0, { from: 0, t: 0 })]);
		expect(p.send({ tick: 3000 })).toEqual([frame(4, 3, 0, 0, { from: 0, t: 0 })]);
		expect(p.send({ tick: 3250 })).toEqual([frame(4, 3, 0.5, 0.25, { from: 0, t: 0.5 })]);
		// t = 1 에 닿은 도착 프레임은 전환을 싣지 않는다(짜임이 그 자리의 기준 화면과 같다)
		expect(p.send({ tick: 3500 })).toEqual([frame(4, 3, 1, 0.5), { settle: 4 }]);
	});

	it('이동 도중의 다음은 지금 이동을 목표 진행도로 끝내고 곧바로 다음 이동을 시작한다', () => {
		const p = player(MAIN);
		p.send({ seek: 0 });
		p.send({ next: true });
		p.send({ tick: 1000 });
		expect(p.send({ tick: 1300 })).toEqual([frame(2, 1, 0.25, 0.3)]);
		// 멈춤점 1 에 선 것으로 보고 멈춤점 2 로 간다. 끝낸 이동의 settle 은 내지 않는다
		expect(p.send({ next: true })).toEqual([frame(3, 2, 0, 0.3)]);
		expect(p.send({ tick: 1300 })).toEqual([frame(3, 2, 0, 0.3)]);
		expect(p.send({ tick: 2100 })).toEqual([frame(3, 2, 1, 1.1), { settle: 3 }]);

		// 마지막 자리로 가는 이동이면 그 이동을 끝낸다. 새 이동이 없으므로 번호는 그대로다
		p.send({ seek: 4 });
		expect(p.send({ next: true })).toEqual([frame(5, 5, 0, 0, { from: 1, t: 0 })]);
		p.send({ tick: 5000 });
		expect(p.send({ tick: 5100 })).toEqual([frame(5, 5, 0.25, 0.1, { from: 1, t: 0.25 })]);
		expect(p.send({ next: true })).toEqual([frame(5, 5, 1, 0.1), { settle: 5 }]);
		expect(p.send({ next: true })).toEqual([]);
	});

	it('이전은 이동 도중이어도 앞 정지 자리의 기준 화면으로 바로 간다. 역재생하지 않는다', () => {
		const p = player(MAIN);
		p.send({ seek: 1 });
		expect(p.send({ next: true })).toEqual([frame(2, 2, 0, 1.2)]);
		p.send({ tick: 1000 });
		expect(p.send({ tick: 1400 })).toEqual([frame(2, 2, 0.5, 1.6)]);
		// 떠난 자리(1)의 기준 화면
		expect(p.send({ prev: true })).toEqual([frame(3, 1, 1, 1.2), { settle: 3 }]);
		// 거꾸로 움직이는 프레임이 없다
		expect(p.send({ tick: 1500 })).toEqual([]);
		expect(p.send({ prev: true })).toEqual([frame(4, 0, 1, 0), { settle: 4 }]);
		// 첫 자리에서 이전은 효과가 없고 이동 번호도 올리지 않는다
		const atFirst = p.state;
		expect(p.send({ prev: true })).toEqual([]);
		expect(p.state).toEqual(atFirst);

		// 전환 도중의 이전도 떠난 자리의 기준 화면이다
		p.send({ seek: 2 });
		p.send({ next: true });
		p.send({ tick: 2000 });
		expect(p.send({ tick: 2200 })).toEqual([frame(6, 3, 0.4, 0.2, { from: 0, t: 0.4 })]);
		expect(p.send({ prev: true })).toEqual([frame(7, 2, 1, 2), { settle: 7 }]);
	});

	it('Home·End·seek 은 기준 화면으로 바로 가고 이동 번호를 올린다', () => {
		const p = player(MAIN);
		p.send({ seek: 2 });
		expect(p.send({ first: true })).toEqual([frame(2, 0, 1, 0), { settle: 2 }]);
		// 이미 그 자리여도 기준 화면을 다시 그리고 번호를 올린다
		expect(p.send({ first: true })).toEqual([frame(3, 0, 1, 0), { settle: 3 }]);
		expect(p.send({ last: true })).toEqual([frame(4, 5, 1, 0), { settle: 4 }]);
		expect(p.send({ seek: 4 })).toEqual([frame(5, 4, 1, 0.6), { settle: 5 }, { autoAfter: { move: 5, ms: 2000 } }]);
		// 이동 도중에도 바로 간다
		p.send({ seek: 1 });
		p.send({ next: true });
		p.send({ tick: 0 });
		p.send({ tick: 400 });
		expect(p.send({ last: true })).toEqual([frame(8, 5, 1, 0), { settle: 8 }]);
		expect(p.send({ seek: 3 })).toEqual([frame(9, 3, 1, 0), { settle: 9 }]);
	});

	it('앞으로 재생하는 동안 time 은 도착 화면의 기준 시각에서 실제 경과만큼 흐른다', () => {
		const p = player(MAIN);
		p.send({ seek: 2 });
		// 구간 1 에 들어오는 순간 그 도착 화면의 기준 시각(0)에서 출발한다
		expect(p.send({ next: true })).toEqual([frame(2, 3, 0, 0, { from: 0, t: 0 })]);
		p.send({ tick: 5000 });
		expect(p.send({ tick: 5500 })).toEqual([frame(2, 3, 1, 0.5), { settle: 2 }]);
		// 머무는 동안에도 흐른다. 도착한 이동과 같은 번호의 프레임이다
		expect(p.send({ tick: 6000 })).toEqual([frame(2, 3, 1, 1)]);
		// 같은 구간 안의 다음 이동은 멈춤점의 기준 시각(0.6)으로 돌아가지 않고 이어서 흐른다
		expect(p.send({ next: true })).toEqual([frame(3, 4, 0, 1)]);
		p.send({ tick: 6000 });
		expect(p.send({ tick: 6300 })).toEqual([frame(3, 4, 0.5, 1.3)]);
		expect(p.send({ tick: 6600 })).toEqual([frame(3, 4, 1, 1.6), { settle: 3 }, { autoAfter: { move: 3, ms: 2000 } }]);
		expect(p.send({ tick: 7600 })).toEqual([frame(3, 4, 1, 2.6)]);
	});

	it('모핑 후보가 있으면 도착 틱까지 첫 기준 시각에 서고 그 뒤 머무는 동안과 다음 멈춤점에서도 이어 흐른다', () => {
		const deck = timeline([
			{ segment: 0, at: 0, dur: 0 },
			{ segment: 1, at: 2.25, dur: 1000, autoAfter: 250 },
			{ segment: 1, at: 3, dur: 750 }
		], { segment: 1, candidates: ['heading'] });
		const p = player(deck);
		p.send({ next: true });
		p.send({ tick: 5000 });
		expect(p.send({ tick: 5990 })).toEqual([frame(1, 1, 0.99, 2.25, { from: 0, t: 0.99 })]);
		expect(p.send({ tick: 6001 })).toEqual([frame(1, 1, 1, 2.25), { settle: 1 }, { autoAfter: { move: 1, ms: 250 } }]);
		expect(p.send({ tick: 6251 })).toEqual([frame(1, 1, 1, 2.5)]);
		expect(p.send({ autoDue: 1 })).toEqual([frame(2, 2, 0, 2.5)]);
		p.send({ tick: 6251 });
		expect(p.send({ tick: 7001 })).toEqual([frame(2, 2, 1, 3.25), { settle: 2 }]);
		expect(p.send({ prev: true })).toEqual([frame(3, 1, 1, 2.25), { settle: 3 }, { autoAfter: { move: 3, ms: 250 } }]);
		expect(p.send({ tick: 8000 })).toEqual([]);
	});

	it.each([true, false])('마지막 전환 중 다음을 누르면 끊은 자리부터 흐른다. 모핑 후보 %s', (paired) => {
		const deck = timeline([
			{ segment: 0, at: 0, dur: 0 },
			{ segment: 1, at: 0, dur: 500 }
		], { segment: 1, candidates: paired ? ['heading'] : [] });
		const p = player(deck);
		p.send({ next: true });
		p.send({ tick: 1000 });
		const time = paired ? 0 : 0.25;
		expect(p.send({ tick: 1250 })).toEqual([frame(1, 1, 0.5, time, { from: 0, t: 0.5 })]);
		expect(p.send({ next: true })).toEqual([frame(1, 1, 1, time), { settle: 1 }]);
		p.send({ tick: 1250 });
		expect(p.send({ tick: 1500 })).toEqual([frame(1, 1, 1, time + 0.25)]);
	});

	it('이전·Home·End·seek 으로 선 자리의 time 은 기준 시각에 머물고, 그 자리에서 다음을 누르면 기준 시각에서 흐르기 시작한다', () => {
		const p = player(MAIN);
		expect(p.send({ seek: 1 })).toEqual([frame(1, 1, 1, 1.2), { settle: 1 }]);
		expect(p.send({ tick: 1000 })).toEqual([]);
		expect(p.send({ tick: 5000 })).toEqual([]);
		expect(p.send({ next: true })).toEqual([frame(2, 2, 0, 1.2)]);
		p.send({ tick: 9000 });
		expect(p.send({ tick: 9400 })).toEqual([frame(2, 2, 0.5, 1.6)]);
		expect(p.send({ tick: 9800 })).toEqual([frame(2, 2, 1, 2), { settle: 2 }]);
		expect(p.send({ tick: 10800 })).toEqual([frame(2, 2, 1, 3)]);
		// 흐르던 자리에서 건너뛰어도 선 자리의 기준 시각에 머문다
		expect(p.send({ prev: true })).toEqual([frame(3, 1, 1, 1.2), { settle: 3 }]);
		expect(p.send({ tick: 11800 })).toEqual([]);
		expect(p.send({ last: true })).toEqual([frame(4, 5, 1, 0), { settle: 4 }]);
		expect(p.send({ tick: 12800 })).toEqual([]);
		expect(p.send({ first: true })).toEqual([frame(5, 0, 1, 0), { settle: 5 }]);
		expect(p.send({ tick: 13800 })).toEqual([]);
	});

	it('낱장에서 머문 시간은 뒷부분으로 넘어가지 않는다', () => {
		// 장면을 나눈 앞부분(구간 0), 낱장(구간 1), 이어 가는 뒷부분(구간 2). 앞부분의 마지막 자리와 뒷부분의 도착 화면은 기준 시각이 같다
		const split = timeline([
			{ segment: 0, at: 0, dur: 0 },
			{ segment: 0, at: 1, dur: 1000 },
			{ segment: 1, at: 0, dur: 500 },
			{ segment: 2, at: 1, dur: 500 },
			{ segment: 2, at: 2, dur: 1000 }
		]);
		const p = player(split);
		p.send({ seek: 1 });
		p.send({ next: true });
		p.send({ tick: 0 });
		expect(p.send({ tick: 500 })).toEqual([frame(2, 2, 1, 0.5), { settle: 2 }]);
		// 낱장에서 10초 머문다
		expect(p.send({ tick: 10500 })).toEqual([frame(2, 2, 1, 10.5)]);
		// 뒷부분은 제 도착 화면의 기준 시각(1)에서 다시 흐른다
		expect(p.send({ next: true })).toEqual([frame(3, 3, 0, 1, { from: 1, t: 0 })]);
		p.send({ tick: 10500 });
		expect(p.send({ tick: 10750 })).toEqual([frame(3, 3, 0.5, 1.25, { from: 1, t: 0.5 })]);
	});

	it('auto 멈춤점은 도착 뒤 대기 시간이 지나면 다음으로 가고, 그 사이 다음을 누르면 바로 간다', () => {
		const p = player(MAIN);
		p.send({ seek: 3 });
		p.send({ next: true });
		p.send({ tick: 0 });
		// 도착한 때 대기를 건다. 준비됨을 기다리지 않는다
		expect(p.send({ tick: 600 })).toEqual([frame(2, 4, 1, 0.6), { settle: 2 }, { autoAfter: { move: 2, ms: 2000 } }]);
		expect(p.send({ autoDue: 2 })).toEqual([frame(3, 5, 0, 0, { from: 1, t: 0 })]);

		// 기다리는 사이에 다음을 누르면 바로 가고, 늦게 온 앞 이동의 autoDue 는 아무것도 하지 않는다
		expect(p.send({ seek: 4 })).toEqual([frame(4, 4, 1, 0.6), { settle: 4 }, { autoAfter: { move: 4, ms: 2000 } }]);
		expect(p.send({ next: true })).toEqual([frame(5, 5, 0, 0, { from: 1, t: 0 })]);
		const moving = p.state;
		expect(p.send({ autoDue: 4 })).toEqual([]);
		expect(p.state).toEqual(moving);
	});

	it('지난 이동 번호의 settled 는 아무것도 바꾸지 않는다', () => {
		const p = player(MAIN);
		p.send({ seek: 1 });
		p.send({ next: true });
		const moving = p.state;
		for (const result of RESULTS) {
			expect(p.send({ settled: 1, result }), result).toEqual([]);
			expect(p.state, result).toEqual(moving);
		}
		p.send({ tick: 0 });
		p.send({ tick: 800 });
		const arrived = p.state;
		for (const result of RESULTS) {
			expect(p.send({ settled: 1, result }), result).toEqual([]);
			expect(p.state, result).toEqual(arrived);
		}
		expect(p.send({ settled: 2, result: 'ready' })).toEqual([{ arrived: 2 }]);
	});

	it('정지 자리 0개인 덱에서 모든 입력은 효과가 없다', () => {
		const p = player(timeline([]));
		const start = p.state;
		const events: PlaybackEventJson[] = [
			{ next: true },
			{ prev: true },
			{ first: true },
			{ last: true },
			{ seek: 0 },
			{ tick: 100 },
			{ settled: 0, result: 'ready' },
			{ autoDue: 0 }
		];
		for (const event of events) {
			expect(p.send(event), JSON.stringify(event)).toEqual([]);
			expect(p.state, JSON.stringify(event)).toEqual(start);
		}
	});

	it('이동 시간이 0 이면 경과를 나누지 않고 t = 1 로 본다', () => {
		// 멈춤점의 dur: 0 과, 자르기로 들어오는 구간(이동 시간 0ms)
		const zero = timeline([
			{ segment: 0, at: 0, dur: 0 },
			{ segment: 0, at: 0, dur: 0 },
			{ segment: 1, at: 0, dur: 0 }
		]);
		const p = player(zero);
		p.send({ seek: 0 });
		const effects = [
			...p.send({ next: true }),
			...p.send({ tick: 0 }),
			...p.send({ next: true }),
			...p.send({ tick: 0 }),
			...p.send({ tick: 250 })
		];
		expect(effects).toEqual([
			{ frame: { move: 2, stop: 1, t: 1, time: 0, transition: null } },
			{ settle: 2 },
			{ frame: { move: 2, stop: 1, t: 1, time: 0, transition: null } },
			{ frame: { move: 3, stop: 2, t: 1, time: 0, transition: null } },
			{ settle: 3 },
			{ frame: { move: 3, stop: 2, t: 1, time: 0, transition: null } },
			{ frame: { move: 3, stop: 2, t: 1, time: 0.25, transition: null } }
		]);
		// 효과와 상태의 수가 모두 유한하다(0/0 을 만들지 않았다)
		expect(numbersIn([effects, p.state]).filter((n) => !Number.isFinite(n))).toEqual([]);
	});

	it.each(RESULTS)('지금 이동의 settled 가 %s 로 오면 ready 일 때만 arrived 를 내고, 한 이동의 답은 한 번만 받는다', (result) => {
		const p = player(MAIN);
		p.send({ seek: 1 });
		expect(p.send({ settled: 1, result })).toEqual(result === 'ready' ? [{ arrived: 1 }] : []);
		const answered = p.state;
		expect(p.send({ settled: 1, result: 'ready' })).toEqual([]);
		expect(p.state).toEqual(answered);
		// 준비됨을 기다리지 않으므로 답이 무엇이든 다음은 간다
		expect(p.send({ next: true })).toEqual([frame(2, 2, 0, 1.2)]);
	});

	it('이동 중인 자리의 settled 는 그 이동이 settle 을 내기 전이라 아무것도 바꾸지 않는다', () => {
		const p = player(MAIN);
		p.send({ seek: 1 });
		p.send({ next: true });
		const moving = p.state;
		expect(p.send({ settled: 2, result: 'ready' })).toEqual([]);
		expect(p.state).toEqual(moving);
	});

	it('범위 밖 seek 은 효과가 없고, 정지 자리 번호가 아닌 seek 은 던진다', () => {
		const p = player(MAIN);
		p.send({ seek: 2 });
		const before = p.state;
		expect(p.send({ seek: 6 })).toEqual([]);
		expect(p.send({ seek: 1000 })).toEqual([]);
		expect(p.state).toEqual(before);
		for (const seek of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(() => stepPlayback(before, { seek }), String(seek)).toThrow(TypeError);
		}
	});

	it('틱이 앞 틱보다 이르면 시계를 되돌리지 않는다', () => {
		const p = player(MAIN);
		p.send({ seek: 0 });
		p.send({ next: true });
		p.send({ tick: 1000 });
		expect(p.send({ tick: 1300 })).toEqual([frame(2, 1, 0.25, 0.3)]);
		expect(p.send({ tick: 1200 })).toEqual([frame(2, 1, 0.25, 0.3)]);
		expect(p.send({ tick: 1600 })).toEqual([frame(2, 1, 0.5, 0.6)]);
	});

	it('빠른 입력은 한 번에 한 칸만 가고 마지막에 누른 키의 자리에 서며, 늦게 온 앞 이동의 settled 는 지금 상태를 바꾸지 않는다', () => {
		const p = player(MAIN);
		// 전환 도중의 다음: 전환을 끝낸 것으로 보고 그다음 자리로 한 칸만 간다. 시각은 전환이 시작한 때부터 흐른다
		p.send({ seek: 2 });
		p.send({ next: true });
		p.send({ tick: 0 });
		p.send({ tick: 100 });
		expect(p.send({ next: true })).toEqual([frame(3, 4, 0, 0.1)]);
		// 멈춤점 이동 도중의 이전: 떠난 자리의 기준 화면
		p.send({ tick: 100 });
		p.send({ tick: 400 });
		expect(p.send({ prev: true })).toEqual([frame(4, 3, 1, 0), { settle: 4 }]);
		// 준비되기 전의 End
		expect(p.send({ last: true })).toEqual([frame(5, 5, 1, 0), { settle: 5 }]);
		const atEnd = p.state;
		expect(p.send({ settled: 4, result: 'ready' })).toEqual([]);
		expect(p.send({ settled: 3, result: 'cancelled' })).toEqual([]);
		expect(p.state).toEqual(atEnd);
		expect(p.send({ settled: 5, result: 'ready' })).toEqual([{ arrived: 5 }]);
	});

	it('처음 상태는 효과를 내지 않고 답도 기다리지 않으며, 그 자리로 seek 하면 이동 번호 1 의 기준 화면이 나온다', () => {
		const p = player(MAIN, 4, 0);
		const start = p.state;
		expect(p.send({ tick: 100 })).toEqual([]);
		// 처음 상태는 settle 을 내지 않았으므로 번호 0 의 답은 받지 않는다
		expect(p.send({ settled: 0, result: 'ready' })).toEqual([]);
		expect(p.state).toEqual(start);
		expect(p.send({ seek: 4 })).toEqual([frame(1, 4, 1, 0.6), { settle: 1 }, { autoAfter: { move: 1, ms: 2000 } }]);
	});

	it('전환은 t < 1 인 프레임에만 싣고, 전환으로 도착한 프레임과 머무는 프레임은 transition 이 null 이다', () => {
		const p = player(MAIN);
		p.send({ seek: 2 });
		const moving = [...p.send({ next: true }), ...p.send({ tick: 0 }), ...p.send({ tick: 250 })];
		expect(moving).toEqual([
			frame(2, 3, 0, 0, { from: 0, t: 0 }),
			frame(2, 3, 0, 0, { from: 0, t: 0 }),
			frame(2, 3, 0.5, 0.25, { from: 0, t: 0.5 })
		]);
		// 도착 프레임부터 짜임이 건너뛰어 선 기준 화면과 같다. 시각만 다르다
		const settled = [...p.send({ tick: 500 }), ...p.send({ tick: 60500 })];
		expect(settled).toEqual([frame(2, 3, 1, 0.5), { settle: 2 }, frame(2, 3, 1, 60.5)]);
		expect(p.send({ seek: 3 })).toEqual([frame(3, 3, 1, 0), { settle: 3 }]);
	});

	it('건너뛰어 선 대기 자리에서도 지금 번호의 autoDue 는 다음으로 간다', () => {
		const p = player(MAIN);
		expect(p.send({ seek: 4 })).toEqual([frame(1, 4, 1, 0.6), { settle: 1 }, { autoAfter: { move: 1, ms: 2000 } }]);
		expect(p.send({ autoDue: 1 })).toEqual([frame(2, 5, 0, 0, { from: 1, t: 0 })]);
	});

	it('미래 번호의 settled·autoDue 는 아무것도 바꾸지 않는다', () => {
		const p = player(MAIN);
		p.send({ seek: 4 });
		const held = p.state;
		for (const event of [{ settled: 2, result: 'ready' }, { autoDue: 2 }, { autoDue: 99 }] satisfies PlaybackEventJson[]) {
			expect(p.send(event), JSON.stringify(event)).toEqual([]);
			expect(p.state, JSON.stringify(event)).toEqual(held);
		}
	});

	it('마지막 자리에서 다음은 효과도 상태도 이동 번호도 바꾸지 않는다', () => {
		const p = player(MAIN);
		p.send({ seek: 4 });
		p.send({ next: true });
		p.send({ tick: 0 });
		p.send({ tick: 400 });
		const atLast = p.state;
		expect(p.send({ next: true })).toEqual([]);
		expect(p.state).toEqual(atLast);
		// 번호가 그대로라 다음 건너뛰기는 3 이다
		expect(p.send({ first: true })).toEqual([frame(3, 0, 1, 0), { settle: 3 }]);
	});

	it('효과가 없는 틱은 상태를 바꾸지 않는다', () => {
		for (const p of [player(timeline([])), player(MAIN, 1)]) {
			const before = p.state;
			expect(p.send({ tick: 5000 })).toEqual([]);
			expect(p.state).toEqual(before);
		}
		const p = player(MAIN);
		p.send({ seek: 1 });
		const held = p.state;
		expect(p.send({ tick: 5000 })).toEqual([]);
		expect(p.state).toEqual(held);
	});

	it('꼴이 틀린 덱·상태·사건과 덱 밖의 처음 자리는 던진다', () => {
		const state = initialPlayback(MAIN, 0, 0);
		// 덱
		expect(() => initialPlayback({ stops: 'x' }, 0, 0)).toThrow(TypeError);
		expect(() => initialPlayback({ canvas: { w: 1280, h: 720 } }, 0, 0)).toThrow(TypeError);
		expect(() => initialPlayback(timeline([{ segment: 0, at: -1, dur: 0 }]), 0, 0)).toThrow(TypeError);
		expect(() => initialPlayback(timeline([{ segment: 0, at: 0, dur: Number.NaN }]), 0, 0)).toThrow(TypeError);
		expect(() => initialPlayback(timeline([{ segment: 0.5, at: 0, dur: 0 }]), 0, 0)).toThrow(TypeError);
		// 처음 자리와 시각
		expect(() => initialPlayback(MAIN, 6, 0)).toThrow(RangeError);
		expect(() => initialPlayback(MAIN, -1, 0)).toThrow(RangeError);
		expect(() => initialPlayback(MAIN, 0, Number.NaN)).toThrow(RangeError);
		// 상태
		expect(() => stepPlayback({}, { next: true })).toThrow(TypeError);
		expect(() => stepPlayback(null, { next: true })).toThrow(TypeError);
		expect(() => stepPlayback({ ...state, move: -1 }, { next: true })).toThrow(TypeError);
		expect(() => stepPlayback({ ...state, place: { kind: 'flying' } }, { next: true })).toThrow(/place\.kind: flying/);
		// 사건
		const unknown: PlaybackEventJson = JSON.parse('{"jump":1}');
		const twoKinds: PlaybackEventJson = JSON.parse('{"next":true,"prev":true}');
		const lateResult: PlaybackEventJson = JSON.parse('{"settled":1,"result":"late"}');
		const falseNext: PlaybackEventJson = JSON.parse('{"next":false}');
		for (const event of [unknown, twoKinds, lateResult, falseNext]) {
			expect(() => stepPlayback(state, event), JSON.stringify(event)).toThrow(TypeError);
		}
		expect(() => stepPlayback(state, { tick: Number.NaN })).toThrow(TypeError);
		expect(() => stepPlayback(state, { autoDue: -1 })).toThrow(TypeError);
		expect(() => stepPlayback(state, { settled: 0.5, result: 'ready' })).toThrow(TypeError);
	});
});

describe('자동 반복', () => {
	it.each([
		['failed', undefined, 200, 1000], ['timeout', undefined, 3200, 3200], ['cancelled', undefined, 100, null],
		['failed', 0, 3200, 1000], ['failed', 60000, 5000, 60000], ['timeout', 60000, 5000, 60000], ['cancelled', 60000, 100, null]
	] as const)('준비 결과 %s(명시한 시간 %s, 기본 %s) 때 도착을 알리지 않고, 취소가 아니면 정한 시간을 1초 이상 기다린다', (result, autoAfter, loop, ms) => {
		const plan = timeline([{ segment: 0, at: 0, dur: 0, ...(autoAfter !== undefined && { autoAfter }) }, { segment: 1, at: 0, dur: 0 }]);
		const first = stepPlayback(initialPlayback(plan, 0, 0), { seek: 0 }, loop);
		const answer = stepPlayback(first.state, { settled: 1, result }, loop);
		expect(answer.effects).toEqual(ms === null ? [] : [{ autoAfter: { move: 1, ms } }]);
		expect(stepPlayback(answer.state, { settled: 1, result: 'ready' }, loop).effects).toEqual([]);
	});

	it('도착 준비 뒤에만 기본 시간이나 명시한 시간을 세고, 마지막에서 첫 장의 기준 시각으로 바로 간다', () => {
		const plan = timeline([
			{ segment: 0, at: 0.75, dur: 500 },
			{ segment: 0, at: 1, dur: 250, autoAfter: 0 },
			{ segment: 1, at: 0, dur: 0, autoAfter: 2300 }
		]);
		let state = initialPlayback(plan, 0, 0);
		function send(event: PlaybackEventJson) {
			const result = stepPlayback(state, event, 5000);
			state = result.state;
			return result.effects;
		}
		expect(send({ seek: 0 })).toEqual([frame(1, 0, 1, 0.75), { settle: 1 }]);
		expect(send({ settled: 1, result: 'ready' })).toEqual([{ arrived: 0 }, { autoAfter: { move: 1, ms: 5000 } }]);
		send({ tick: 0 });
		expect(send({ tick: 5000 })).toEqual([frame(1, 0, 1, 5.75)]);
		expect(send({ autoDue: 1 })).toEqual([frame(2, 1, 0, 5.75)]);
		send({ tick: 5000 });
		expect(send({ tick: 5250 })).toEqual([frame(2, 1, 1, 6), { settle: 2 }]);
		expect(send({ settled: 2, result: 'ready' })).toEqual([{ arrived: 1 }, { autoAfter: { move: 2, ms: 0 } }]);
		expect(send({ autoDue: 2 })).toEqual([frame(3, 2, 1, 0), { settle: 3 }]);
		expect(send({ settled: 3, result: 'ready' })).toEqual([{ arrived: 2 }, { autoAfter: { move: 3, ms: 2300 } }]);
		expect(send({ autoDue: 2 })).toEqual([]);
		expect(send({ autoDue: 3 })).toEqual([frame(4, 0, 1, 0.75), { settle: 4 }]);
		expect(send({ settled: 4, result: 'ready' })).toEqual([{ arrived: 0 }, { autoAfter: { move: 4, ms: 5000 } }]);
		expect(send({ settled: 4, result: 'ready' })).toEqual([]);
		expect(stepPlayback(state, { seek: 0 }).effects).toEqual([frame(5, 0, 1, 0.75), { settle: 5 }]);
	});

	it('빈 덱은 시작하지 않고 한 자리뿐이면 새 이동을 예약하지 않는다', () => {
		for (const stops of [[], [{ segment: 0, at: 0, dur: 0, autoAfter: 0 }]]) {
			const first = stepPlayback(initialPlayback(timeline(stops), 0, 0), { seek: 0 }, 1000);
			const arrived = stepPlayback(first.state, { settled: 1, result: 'ready' }, 1000);
			expect(arrived.effects).toEqual(stops.length ? [{ arrived: 0 }] : []);
			expect(stepPlayback(arrived.state, { next: true }, 1000).effects).toEqual([]);
		}
	});
});

// 무대의 시험이 쓰는 재생의 가짜가 실제 재생과 같은 효과를 내는지 본다. 무대의 시험(src/slices/stage/deck-player*.test.ts)은 재생을
// import하지 못해 가짜(playback-fake.client.ts)로 돈다. 가짜가 낸 프레임의 자리·시각·t 가 실제와 다르면 그 시험의 기대값이 실제로는
// 오지 않는 값으로 굳는다. 그래서 같은 사건 열을 둘에 넣어 사건마다 낸 효과(프레임, settle, autoAfter, arrived)를 견준다.
// 견주는 것은 앞으로 가는 가짜(flowing)다. 다음이 바로 닿는 가짜는 실제 재생에 없는 길이라 견주지 않는다.
// 가짜는 시험만 쓰는 파일이라 무대의 공개 면(index.ts)에 싣지 않고 그 파일을 바로 읽는다.
import { describe, expect, it } from 'vitest';
import { initialPlayback, stepPlayback, type PlaybackEffectJson, type PlaybackEventJson, type PlaybackJson } from '../../src/slices/playback/index.ts';
import type { PlaybackJson as StagePlaybackJson, TimelineJson } from '../../src/slices/stage/index.ts';
import { fakePlayback } from '../../src/slices/stage/playback-fake.client.ts';

const segment = (id: string, scene: string): TimelineJson['segments'][number] => ({
	id,
	scene,
	sceneFound: true,
	sceneVersion: 1,
	seed: 1,
	props: {},
	range: [0, 1],
	enter: { kind: 'cut', dur: 0, ease: 'ease-in-out', params: null },
	continueFrom: null,
	morphCandidates: [],
	warnings: []
});

const stop = (at: number, dur: number, o: { segment?: number; autoAfter?: number } = {}): TimelineJson['stops'][number] => ({
	segment: o.segment ?? 0,
	progress: 0,
	at,
	dur,
	ease: 'ease-in-out',
	autoAfter: o.autoAfter ?? null,
	pageFrame: null
});

// 구간 0 에 자리 셋(같은 구간 안의 이동 둘), 구간 1 에 자리 넷(구간을 넘는 이동, 같은 구간 안의 이동, 이동 시간 0, 자동 진행 대기)
const DECK: TimelineJson = {
	canvas: { w: 1280, h: 720 },
	theme: 'default',
	segments: [segment('s0', 'a'), segment('s1', 'b')],
	stops: [
		stop(0, 0),
		stop(0.8, 800),
		stop(1.6, 600),
		stop(2.25, 1000, { segment: 1 }),
		stop(3, 500, { segment: 1, autoAfter: 1500 }),
		stop(3.5, 0, { segment: 1 }),
		stop(4.25, 700, { segment: 1 })
	]
};

/** 사건 하나를 실제 재생과 가짜에 넣고 낸 효과가 같은지 본다. 무대처럼 settle 에는 ready 를 돌려준다(그 효과도 견준다) */
const pair = (at: number, clock: number) => {
	const fake = fakePlayback({ flowing: true });
	let real: PlaybackJson = initialPlayback(DECK, at, clock);
	let faked: StagePlaybackJson = fake.initialPlayback(DECK, at, clock);
	const seen: PlaybackEffectJson[] = [];
	const send = (event: PlaybackEventJson): PlaybackEffectJson[] => {
		const expected = stepPlayback(real, event);
		const actual = fake.stepPlayback(faked, event);
		real = expected.state;
		faked = actual.state;
		expect(actual.effects, JSON.stringify(event)).toEqual(expected.effects);
		seen.push(...expected.effects);
		for (const effect of expected.effects) if ('settle' in effect) send({ settled: effect.settle, result: 'ready' });
		return expected.effects;
	};
	const frames = () => seen.flatMap((effect) => ('frame' in effect ? [effect.frame] : []));
	return { send, frames, arrived: () => seen.flatMap((effect) => ('arrived' in effect ? [effect.arrived] : [])) };
};

describe('무대 시험의 재생 가짜', () => {
	it('건너뛰어 선 자리와 머무는 자리에서 같은 구간의 다음으로, 이어 구간을 넘는 다음으로 가는 동안 틱마다 실제 재생과 같은 효과를 낸다', () => {
		const p = pair(0, 0);
		p.send({ seek: 0 });
		// 건너뛰어 선 자리에서 같은 구간의 다음: 떠나는 자리의 기준 시각(0초)에서 흐르기 시작한다
		p.send({ next: true });
		for (const now of [16, 216, 416, 616, 816, 1000, 1200]) p.send({ tick: now });
		expect(p.arrived()).toEqual([0, 1]);
		// 머무는 자리에서 같은 구간의 다음: 흐르던 시각을 잇는다
		p.send({ next: true });
		for (const now of [1216, 1500, 1800, 2000]) p.send({ tick: now });
		expect(p.arrived()).toEqual([0, 1, 2]);
		// 구간을 넘는 다음: 가는 자리의 기준 시각(2.25초)에서 다시 출발한다
		p.send({ next: true });
		for (const now of [2016, 2500, 3000, 3016, 3200]) p.send({ tick: now });
		expect(p.arrived()).toEqual([0, 1, 2, 3]);
		p.send({ next: true });
		for (const now of [3216, 3500, 3716, 3900]) p.send({ tick: now });
		// 이동 시간이 0 인 자리는 첫 프레임에 닿는다
		p.send({ next: true });
		for (const now of [3916, 4000]) p.send({ tick: now });
		p.send({ next: true });
		for (const now of [4016, 4400, 4716, 4800]) p.send({ tick: now });
		expect(p.arrived()).toEqual([0, 1, 2, 3, 4, 5, 6]);
		// 끝 자리에서 다음은 효과가 없다
		expect(p.send({ next: true })).toEqual([]);
		// 이 사건 열이 가는 프레임(t < 1), 전환을 싣는 프레임, 머무는 프레임을 모두 냈다
		const frames = p.frames();
		expect(frames.some((f) => f.t > 0 && f.t < 1 && f.transition === null)).toBe(true);
		expect(frames.some((f) => f.transition !== null && f.transition.t > 0)).toBe(true);
		expect(frames.filter((f) => f.stop === 1 && f.t === 1).length).toBeGreaterThan(1);
		// 같은 구간 안에서는 출발 자리의 시각에서 이어 흐른다: 자리 1 로 가는 첫 프레임은 0초, 자리 2 로 가는 첫 프레임은 머물며 흐른 시각이다
		expect(frames.find((f) => f.stop === 1)).toMatchObject({ t: 0, time: 0 });
		expect(frames.find((f) => f.stop === 2)).toMatchObject({ t: 0, time: 1.184 });
		expect(frames.find((f) => f.stop === 3)).toMatchObject({ t: 0, time: 2.25 });
	});

	it('가는 중의 다음과 이전, 건너뛰기 뒤의 다음에서도 실제 재생과 같은 효과를 낸다', () => {
		const p = pair(0, 1000);
		p.send({ seek: 0 });
		p.send({ next: true });
		// 때를 잡기 전(첫 tick 앞)의 다음: 지금 이동을 끝낸 것으로 보고 다음 이동을 시작한다
		p.send({ next: true });
		for (const now of [1016, 1200]) p.send({ tick: now });
		// 같은 구간 안에서 가는 중의 다음: 구간을 넘는 이동을 시작한다
		p.send({ next: true });
		for (const now of [1216, 1500]) p.send({ tick: now });
		// 구간을 넘는 중의 다음: 넘어간 구간 안의 이동을 시작한다
		p.send({ next: true });
		for (const now of [1516, 1700]) p.send({ tick: now });
		// 가는 중의 이전: 떠난 자리의 기준 화면으로 건너뛴다
		p.send({ prev: true });
		// 건너뛰어 선 자리의 tick 은 효과가 없고, 그 뒤 다음은 그 자리의 기준 시각에서 흐른다
		p.send({ tick: 9000 });
		p.send({ next: true });
		for (const now of [9016, 9300, 9516, 9600]) p.send({ tick: now });
		expect(p.arrived()).toEqual([0, 3, 4]);
		// 끝 자리로 가는 중의 다음은 그 이동을 같은 번호로 끝낸다
		p.send({ last: true });
		p.send({ prev: true });
		p.send({ next: true });
		p.send({ tick: 9700 });
		p.send({ next: true });
		p.send({ tick: 9800 });
		// 처음으로, 자리 건너뛰기, 되돌아간 시계
		p.send({ first: true });
		p.send({ seek: 2 });
		p.send({ next: true });
		for (const now of [9900, 9850, 10_000, 11_000]) p.send({ tick: now });
		expect(p.arrived().slice(-3)).toEqual([0, 2, 3]);
	});

	it('자동 진행의 대기가 끝난 사건(autoDue)은 그 대기를 건 이동이 서 있을 때만 다음으로 가고, 실제 재생과 같은 효과를 낸다', () => {
		const p = pair(3, 0);
		p.send({ seek: 3 });
		p.send({ next: true });
		const effects = [16, 300, 516].flatMap((now) => p.send({ tick: now }));
		const wait = effects.flatMap((effect) => ('autoAfter' in effect ? [effect.autoAfter] : []));
		expect(wait).toEqual([{ move: 2, ms: 1500 }]);
		// 지난 이동의 대기는 효과가 없다
		expect(p.send({ autoDue: 1 })).toEqual([]);
		p.send({ tick: 2016 });
		// 그 이동의 대기가 끝나면 다음(이동 시간 0)으로 가서 닿는다
		expect(p.send({ autoDue: 2 }).some((effect) => 'frame' in effect && effect.frame.stop === 5 && effect.frame.t === 1)).toBe(true);
		p.send({ next: true });
		p.send({ tick: 2100 });
		// 가는 중에 온 대기의 끝은 효과가 없다
		expect(p.send({ autoDue: 3 })).toEqual([]);
		expect(p.send({ autoDue: 4 })).toEqual([]);
	});
});

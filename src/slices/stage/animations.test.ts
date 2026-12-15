import { describe, expect, it } from 'vitest';
import { holdMotions, resumeMotions, type Motion, type Motions } from './animations.client.ts';
import { InvalidValue, SceneTime } from './scene-input.values.ts';

// 기준 화면에서 무대의 CSS 움직임을 엔진의 시계에 맞추는 일. 움직임은 문서의 Animation 대신 같은 면의 가짜다.

const seconds = (raw: number): SceneTime => {
	const time = SceneTime.parse(raw);
	if (time instanceof InvalidValue) throw new Error('장면 시각이 아니다');
	return time;
};

/**
 * 받은 부름을 log 에 이름과 함께 적는 움직임. currentTime 을 넣은 것도 적는다. pause 하면 멈추고(paused) play 하면 흐른다(running).
 * state 를 paused 로 주면 장면이 처음부터 멈춰 둔 것이다. end 는 효과의 끝(ms)이다. 문서의 Animation 처럼 play 는 시각이 끝 이상이면
 * 처음(0)으로 되감는다(되감기는 log 에 적지 않는다)
 */
const motion = (
	name: string,
	log: string[],
	start: number | null = 120,
	state: AnimationPlayState = 'running',
	end = Number.POSITIVE_INFINITY
): Motion => {
	let time: CSSNumberish | null = start;
	let playState = state;
	return {
		get currentTime() {
			return time;
		},
		set currentTime(value) {
			log.push(`${name}.currentTime=${String(value)}`);
			time = value;
		},
		get playState() {
			return playState;
		},
		pause: () => {
			playState = 'paused';
			log.push(`${name}.pause`);
		},
		play: () => {
			playState = 'running';
			if (typeof time === 'number' && time >= end) time = 0;
			log.push(`${name}.play`);
		},
		finish: () => log.push(`${name}.finish`)
	};
};

/** list 가 돌려줄 움직임과, 그 가운데 @keyframes 애니메이션과 전환을 가른 것 */
const source = (o: { keyframes?: Motion[]; transitions?: Motion[]; others?: Motion[] }): Motions & { reads(): number } => {
	const keyframes = o.keyframes ?? [];
	const transitions = o.transitions ?? [];
	let reads = 0;
	return {
		list: () => {
			reads += 1;
			return [...keyframes, ...transitions, ...(o.others ?? [])];
		},
		isKeyframes: (m) => keyframes.includes(m),
		isTransition: (m) => transitions.includes(m),
		reads: () => reads
	};
};

describe('holdMotions', () => {
	it('@keyframes 애니메이션은 멈춘 뒤 currentTime 을 기준 시각(ms)에 맞추고, 전환은 끝 상태로 넘긴다. 그 밖의 움직임은 건드리지 않는다', () => {
		const log: string[] = [];
		const spin = motion('spin', log);
		const pulse = motion('pulse', log, null);
		const hover = motion('hover', log);
		const scripted = motion('scripted', log);
		const motions = source({ keyframes: [spin, pulse], transitions: [hover], others: [scripted] });
		holdMotions(motions, seconds(1.6), new WeakSet());
		expect(log).toEqual(['spin.pause', 'spin.currentTime=1600', 'pulse.pause', 'pulse.currentTime=1600', 'hover.finish']);
		expect(spin.currentTime).toBe(1600);
		expect(pulse.currentTime).toBe(1600);
		expect(hover.currentTime).toBe(120);
		expect(scripted.currentTime).toBe(120);
		// 움직임 목록은 한 번 읽는다(전환은 끝나면 목록에서 빠진다)
		expect(motions.reads()).toBe(1);
	});

	it('기준 시각이 0 이면 @keyframes 애니메이션을 처음 자리에 멈춘다', () => {
		const log: string[] = [];
		const spin = motion('spin', log);
		holdMotions(source({ keyframes: [spin] }), seconds(0), new WeakSet());
		expect(log).toEqual(['spin.pause', 'spin.currentTime=0']);
	});

	it('움직임이 없으면 아무것도 하지 않는다', () => {
		const motions = source({});
		expect(() => holdMotions(motions, seconds(2), new WeakSet())).not.toThrow();
		expect(motions.reads()).toBe(1);
	});

	it('장면이 멈춰 둔 @keyframes 애니메이션은 시각만 맞추고 엔진이 멈춘 것으로 적지 않는다', () => {
		const log: string[] = [];
		const still = motion('still', log, 0, 'paused');
		const paused = new WeakSet<Motion>();
		holdMotions(source({ keyframes: [still] }), seconds(0.5), paused);
		expect(log).toEqual(['still.currentTime=500']);
		expect(paused.has(still)).toBe(false);
	});
});

describe('resumeMotions', () => {
	it('엔진이 멈춰 둔 @keyframes 애니메이션만 play 로 다시 흐르게 하고 시각은 바꾸지 않는다', () => {
		const log: string[] = [];
		const spin = motion('spin', log);
		const still = motion('still', log, 0, 'paused');
		const hover = motion('hover', log);
		const scripted = motion('scripted', log);
		const motions = source({ keyframes: [spin, still], transitions: [hover], others: [scripted] });
		const paused = new WeakSet<Motion>();
		holdMotions(motions, seconds(1.6), paused);
		log.length = 0;
		resumeMotions(motions, paused);
		expect(log).toEqual(['spin.play']);
		expect(spin.currentTime).toBe(1600);
		expect(still.playState).toBe('paused');
		// 다시 흐르게 한 것은 적은 데서 지운다. 그 뒤에 장면이 멈추면 장면이 멈춘 것이다
		expect(paused.has(spin)).toBe(false);
	});

	it('엔진이 멈춘 것은 기준 화면을 거듭 맞추어 paused 로 보여도 엔진이 멈춘 것으로 남는다', () => {
		const log: string[] = [];
		const spin = motion('spin', log);
		const motions = source({ keyframes: [spin] });
		const paused = new WeakSet<Motion>();
		holdMotions(motions, seconds(0.8), paused);
		holdMotions(motions, seconds(0), paused);
		holdMotions(motions, seconds(2.25), paused);
		log.length = 0;
		resumeMotions(motions, paused);
		expect(log).toEqual(['spin.play']);
		expect(spin.currentTime).toBe(2250);
	});

	it('기준 시각이 효과의 끝을 지난 한 번짜리 애니메이션은 다시 흐르게 해도 처음으로 되감지 않고 그 시각에 남는다', () => {
		const log: string[] = [];
		// 1.5초에 끝나는 애니메이션을 2.25초의 기준 화면에 멈춰 두었다
		const rise = motion('rise', log, 120, 'running', 1500);
		const spin = motion('spin', log);
		const motions = source({ keyframes: [rise, spin] });
		const paused = new WeakSet<Motion>();
		holdMotions(motions, seconds(2.25), paused);
		log.length = 0;
		resumeMotions(motions, paused);
		expect(rise.currentTime).toBe(2250);
		expect(rise.playState).toBe('running');
		expect(paused.has(rise)).toBe(false);
		// 끝을 지나지 않은 것은 play 만 한다(시각을 다시 넣지 않는다)
		expect(spin.currentTime).toBe(2250);
		expect(log).toEqual(['rise.play', 'rise.currentTime=2250', 'spin.play']);
	});

	it('적어 둔 것이 없으면 아무것도 다시 흐르게 하지 않는다', () => {
		const log: string[] = [];
		const spin = motion('spin', log);
		resumeMotions(source({ keyframes: [spin] }), new WeakSet());
		expect(log).toEqual([]);
	});
});

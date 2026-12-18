import { describe, expect, it } from 'vitest';
import type { Motion, Motions } from './animations.client.ts';
import { GEN, PLAN, abs, deckMessage, deferred, fakePlayback, fakeScene, flush, key, passFrames, start, type Input } from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

// 구간이 본 @keyframes 애니메이션의 기억. 끝난 뒤 효과를 남기지 않는 유한 애니메이션은 끝나면 움직임 목록에서 빠지므로, 구간을 그릴
// 때마다 본 것을 기억해 두었다가 기준 화면으로 갈 때와 다시 흐르게 할 때 함께 다룬다. 가짜와 띄우기는 deck-player-harness.client.ts 에 있다.

const A = abs(`${GEN}/scenes/a.js`);
const B = abs(`${GEN}/scenes/b.js`);

/** 세 자리가 모두 구간 a 인 덱. 자리마다 같은 구간 안에서 800ms 간다 */
const ALONG_A: TimelineJson = {
	...PLAN,
	stops: [
		{ segment: 0, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
		{ segment: 0, progress: 0.5, at: 0.8, dur: 800, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
		{ segment: 0, progress: 1, at: 1.6, dur: 800, ease: 'ease-in-out', autoAfter: null, pageFrame: null }
	]
};

/**
 * 구간 a 의 움직임 가짜. 유한 애니메이션 rise 하나가 있고, listed 가 참인 동안만 a 의 움직임 목록에 있다(끝나면 목록에서 빠진다).
 * 받은 부름을 log 에 적는다. 다른 구간에는 움직임이 없다
 */
const rising = () => {
	const log: string[] = [];
	const at: { listed: boolean; playState: AnimationPlayState } = { listed: false, playState: 'running' };
	const rise: Motion = {
		get currentTime() {
			return null;
		},
		set currentTime(value) {
			log.push(`rise.currentTime=${String(value)}`);
		},
		get playState() {
			return at.playState;
		},
		pause: () => {
			at.playState = 'paused';
			log.push('rise.pause');
		},
		play: () => {
			at.playState = 'running';
			log.push('rise.play');
		},
		finish: () => log.push('rise.finish')
	};
	const motions = (root: HTMLElement): Motions => ({
		list: () => (at.listed && (root.textContent ?? '').startsWith('a:') ? [rise] : []),
		isKeyframes: () => true,
		isTransition: () => false
	});
	return { motions, log, at };
};

describe('구간이 본 @keyframes 애니메이션의 기억', () => {
	it('가는 도중의 프레임에서만 목록에 있던 애니메이션도, 같은 구간의 앞 자리로 건너뛰면 그 기준 시각에 멈추고 다음 키에 다시 흐른다', async () => {
		const m = rising();
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => ALONG_A, motions: m.motions });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		h.send(key('ArrowRight'));
		await flush();
		// 가는 도중의 프레임 하나에서만 rise 가 목록에 있다(그 프레임의 update 가 시작했고 다음 프레임 전에 끝났다)
		for (let i = 0; i < 10; i++) {
			m.at.listed = i === 2;
			h.advance(200);
			h.frame();
			await flush();
		}
		m.at.listed = false;
		m.at.playState = 'finished';
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 1 });
		expect(m.log).toEqual([]);
		// 이전 키: 같은 구간의 자리 0 으로 건너뛴다. 목록에 없는 rise 도 그 자리의 기준 시각(0초)에 멈춘다
		h.send(key('ArrowLeft'));
		await passFrames(h);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
		expect(m.log).toEqual(['rise.pause', 'rise.currentTime=0']);
		// 다음 키: 엔진이 멈춘 rise 를 그 시각에서 다시 흐르게 한다
		m.log.length = 0;
		h.send(key('ArrowRight'));
		await flush();
		h.advance(16);
		h.frame();
		await flush();
		expect(m.log).toEqual(['rise.play']);
	});

	it('올릴 때만 목록에 있고 첫 그리기의 약속이 끝나기 전에 끝난 애니메이션도 기준 시각에 멈춘다', async () => {
		const m = rising();
		const ready = deferred<void>();
		const a = {
			...fakeScene('a'),
			mount: (target: HTMLElement, input: Input) => ({ ...fakeScene('a').mount(target, input), ready: ready.promise })
		};
		const h = start({ heldFrames: true, expandDeck: () => ALONG_A, motions: m.motions, chunks: { [A]: a, [B]: fakeScene('b') } });
		m.at.listed = true;
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(m.log).toEqual([]);
		m.at.listed = false;
		m.at.playState = 'finished';
		ready.resolve();
		await passFrames(h);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(m.log).toEqual(['rise.pause', 'rise.currentTime=800']);
	});

	it('구간을 내리면 그 구간의 기억은 없다. 다시 올린 구간은 앞서 본 애니메이션을 건드리지 않는다', async () => {
		const m = rising();
		const h = start({ heldFrames: true, expandDeck: () => ALONG_A, motions: m.motions });
		m.at.listed = true;
		h.send(deckMessage(1, { at: 1 }));
		await passFrames(h);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(m.log).toEqual(['rise.pause', 'rise.currentTime=800']);
		// 새 deck 은 앞 화면의 구간을 모두 내리고 새로 올린다. 새 구간의 목록에는 rise 가 없다
		m.at.listed = false;
		m.log.length = 0;
		h.send(deckMessage(2, { at: 0 }));
		await passFrames(h);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 2, at: 0 });
		expect(m.log).toEqual([]);
	});
});

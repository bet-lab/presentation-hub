import { describe, expect, it } from 'vitest';
import type { ObjectDeck } from './annotation.client.ts';
import {
	FLOW, GEN, abs, deckBoot, deferred, fakePlayback, fakeScene, flush, labelledMotions, lastInput, passFrames, start, ticks, updatingScene, type Harness
} from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

// 발표 화면에서 앱의 주석 도구가 켜져 있는 동안의 재생. 도구로 물체를 고르는 사이 그림이 바뀌지 않게 세워 두고, 끄면 멈춘 데서 잇는다.

const tap = (code: string): void => {
	for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, code, key: code }));
};
const time = (h: Harness): number => lastInput(h, 'a')?.time ?? NaN;

/** 발표 문서를 첫 자리에서 열고, 도구를 맡는 쪽이 받는 창구를 함께 준다 */
async function presenting(timeline: TimelineJson = FLOW, more: Pick<Parameters<typeof start>[0] & {}, 'motions' | 'chunks'> = {}): Promise<{ h: Harness; deck: ObjectDeck }> {
	const given: ObjectDeck[] = [];
	const h = start({
		boot: deckBoot('present'), heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => timeline, ...more,
		objects: {
			answer: () => Promise.resolve(null), check: () => {},
			stand: (deck) => {
				given.push(deck);
				return { close: () => {}, arrived: () => {} };
			}
		}
	});
	h.begin(0);
	await passFrames(h);
	const [deck] = given;
	if (deck === undefined) throw new Error('시험의 결함: 발표 문서가 창구를 넘기지 않았다');
	return { h, deck };
}

/** 프레임을 200ms 마다 하나씩 지난다. 자리 1 까지는 다섯 번째 프레임에 닿는다 */
async function pass(h: Harness, frames: number): Promise<void> {
	for (let i = 0; i < frames; i++) {
		h.advance(200);
		h.frame();
		await flush();
	}
}

describe('그림을 세워 두기', () => {
	it('닿은 자리에서 켜면 장면 시각이 멈추고, 끄면 그 시각에서 이어 흐른다', async () => {
		const { h, deck } = await presenting();
		tap('ArrowRight');
		await flush();
		await pass(h, 8);
		const stopped = time(h);
		expect(deck.standing()).toBeNull();

		deck.freeze(true);
		expect(h.frames()).toBe(0);
		expect(deck.standing()?.id).toBe('s1');
		await pass(h, 10);
		expect(time(h)).toBe(stopped);

		deck.freeze(false);
		expect(deck.standing()).toBeNull();
		await pass(h, 1);
		expect(time(h)).toBeCloseTo(stopped + 0.2);
	});

	it('가는 동안 켜면 그 자리까지는 마저 가서 멈추고, 켜 둔 채 다시 넘겨도 같다', async () => {
		const { h, deck } = await presenting();
		tap('ArrowRight');
		await flush();
		await pass(h, 2);
		deck.freeze(true);
		expect(h.frames()).toBe(1);
		expect(deck.standing()).toBeNull();
		await pass(h, 8);
		expect(h.remembered.at(-1)).toBe(1);
		expect(h.frames()).toBe(0);
		expect(deck.standing()?.id).toBe('s1');

		tap('ArrowRight');
		await flush();
		expect(deck.standing()).toBeNull();
		await pass(h, 10);
		expect(h.remembered.at(-1)).toBe(2);
		expect(h.frames()).toBe(0);
		expect(deck.standing()?.id).toBe('s2');
	});

	it('건너뛰어 멈춰 있는 자리는 켜고 꺼도 그대로 멈춰 있고, 켜 둔 시간은 다음 이동에 섞이지 않는다', async () => {
		const { h, deck } = await presenting();
		expect(deck.standing()?.id).toBe('s1');
		deck.freeze(true);
		await pass(h, 10);
		deck.freeze(false);
		expect(h.frames()).toBe(0);
		expect(ticks(h)).toBe(0);
		tap('ArrowRight');
		await flush();
		await pass(h, 3);
		// 첫 프레임이 때를 잡으므로 세 번째 프레임은 400ms 를 간 자리다
		expect(h.playback.frames.at(-1)).toMatchObject({ stop: 1, t: 0.5, time: 0.4 });
	});

	it('CSS 움직임도 닿은 자리의 장면 시각에 함께 멈추고, 끄면 그 시각에서 다시 흐른다', async () => {
		const m = labelledMotions();
		const { h, deck } = await presenting(FLOW, { motions: m.motions });
		tap('ArrowRight');
		await flush();
		await pass(h, 2);
		m.take('a');
		// 가는 동안 켜면 닿을 때까지는 흐른다
		deck.freeze(true);
		await pass(h, 1);
		expect(m.take('a')).toEqual([]);
		await pass(h, 5);
		const at = `currentTime=${time(h) * 1000}`;
		expect(m.take('a')).toEqual(['a:spin.pause', `a:spin.${at}`, `a:still.${at}`]);
		await pass(h, 5);
		expect(m.take('a')).toEqual([]);
		deck.freeze(false);
		expect(m.take('a')).toEqual(['a:spin.play']);

		// 켜 둔 채 건너뛰어 멈춘 자리의 움직임은 끈 뒤에도 멈춰 있다
		deck.freeze(true);
		tap('ArrowLeft');
		await passFrames(h);
		deck.freeze(false);
		expect(m.take('a')).not.toContain('a:spin.play');
	});

	it('그리지 못해 되돌려 멈춰 둔 화면은 켰다 꺼도 다시 흐르지 않는다', async () => {
		const m = labelledMotions();
		let broken = false;
		const chunks = {
			[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => {
				if (!broken) return;
				broken = false;
				return Promise.reject(new Error('그리지 못했다'));
			}),
			[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
		};
		const { h, deck } = await presenting({ ...FLOW, stops: FLOW.stops.map((stop) => ({ ...stop, segment: 0 })) }, { motions: m.motions, chunks });
		tap('ArrowRight');
		await flush();
		await pass(h, 2);
		expect(m.take('a')).toContain('a:spin.play');
		broken = true;
		await pass(h, 8);
		expect(m.take('a')).toContain('a:spin.pause');
		deck.freeze(true);
		deck.freeze(false);
		expect(m.take('a')).not.toContain('a:spin.play');
	});

	it('멈춘 뒤에 끝난 그리기가 건 움직임도 같은 시각에 멈춘다', async () => {
		const [m, late] = [labelledMotions(), deferred<void>()];
		let slow = false;
		const chunks = { [abs(`${GEN}/scenes/a.js`)]: updatingScene(() => (slow ? late.promise : undefined)), [abs(`${GEN}/scenes/b.js`)]: fakeScene('b') };
		const { h, deck } = await presenting(FLOW, { motions: m.motions, chunks });
		tap('ArrowRight');
		await flush();
		await pass(h, 6);
		slow = true;
		await pass(h, 2);
		m.take('a');
		deck.freeze(true);
		expect(deck.standing()?.id).toBe('s1');
		const held = m.take('a');
		expect(held).toContain('a:spin.pause');
		late.resolve();
		await flush();
		expect(m.take('a').slice(-held.length)).toEqual(held);
	});

	it('켜 둔 채 같은 구간의 다음 자리로 넘기면 멈춘 시각에서 이어 흐르고, 닿으면 다시 멈춘다', async () => {
		const m = labelledMotions();
		const { h, deck } = await presenting({ ...FLOW, stops: FLOW.stops.map((stop) => ({ ...stop, segment: 0 })) }, { motions: m.motions });
		tap('ArrowRight');
		await flush();
		await pass(h, 8);
		deck.freeze(true);
		const stopped = time(h);
		await pass(h, 20);
		m.take('a');
		tap('ArrowRight');
		await flush();
		await pass(h, 1);
		expect(time(h)).toBeCloseTo(stopped + 0.2);
		expect(m.take('a')).toContain('a:spin.play');
		await pass(h, 10);
		expect(h.remembered.at(-1)).toBe(2);
		expect(time(h)).toBeLessThan(stopped + 2);
		expect(m.take('a').at(-1)).toBe(`a:still.currentTime=${time(h) * 1000}`);
	});

	it('켜 둔 동안 때가 된 자동 진행은 끌 때 넘어간다', async () => {
		const { h, deck } = await presenting({ ...FLOW, stops: FLOW.stops.map((stop, i) => (i === 0 ? { ...stop, autoAfter: 1500 } : stop)) });
		deck.freeze(true);
		h.fire(1500);
		await flush();
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toEqual([]);
		deck.freeze(false);
		await pass(h, 8);
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toHaveLength(1);
		expect(h.remembered.at(-1)).toBe(1);
	});

	it('켜 둔 동안 때가 된 자동 진행도 그사이 직접 넘겼으면 버린다', async () => {
		const { h, deck } = await presenting({ ...FLOW, stops: FLOW.stops.map((stop, i) => (i === 0 ? { ...stop, autoAfter: 1500 } : stop)) });
		deck.freeze(true);
		h.fire(1500);
		tap('ArrowRight');
		await flush();
		await pass(h, 8);
		deck.freeze(false);
		await pass(h, 2);
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toEqual([]);
		expect(h.remembered.at(-1)).toBe(1);
	});
});

it('반복을 이동 중 멈춰도 진행도와 시각이 이어지고, 종료한 이동에는 도착 후 대기도 걸지 않는다', async () => {
	const prior = location.href;
	try {
		history.replaceState(null, '', '?loop=5');
		const { h } = await presenting({ ...FLOW, stops: FLOW.stops.map((stop, i) => i === 1 ? { ...stop, autoAfter: 1500 } : stop) });
		tap('ArrowRight');
		await pass(h, 2);
		tap('KeyK');
		await pass(h, 10);
		expect(h.playback.frames.at(-1)).toMatchObject({ stop: 1, t: 0.25, time: 0.2 });
		tap('KeyK');
		await pass(h, 1);
		expect(h.playback.frames.at(-1)).toMatchObject({ stop: 1, t: 0.5, time: 0.4 });
		tap('KeyX');
		await pass(h, 5);
		expect(h.timers()).not.toContain(1500);
		tap('Home');
		tap('ArrowRight');
		await pass(h, 8);
		expect(h.timers()).toContain(1500);
	} finally {
		history.replaceState(null, '', prior);
	}
});

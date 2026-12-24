import { describe, expect, it } from 'vitest';
import type { ObjectDeck } from './annotation.client.ts';
import { FLOW, deckBoot, fakePlayback, flush, lastInput, passFrames, start, ticks, type Harness } from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

// 발표 화면에서 앱의 주석 도구가 켜져 있는 동안의 재생. 도구로 물체를 고르는 사이 그림이 바뀌지 않게 세워 두고, 끄면 멈춘 데서 잇는다.

const tap = (code: string): void => {
	for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, code, key: code }));
};
const time = (h: Harness): number => lastInput(h, 'a')?.time ?? NaN;

/** 발표 문서를 첫 자리에서 열고, 도구를 맡는 쪽이 받는 창구를 함께 준다 */
async function presenting(timeline: TimelineJson = FLOW): Promise<{ h: Harness; deck: ObjectDeck }> {
	const given: ObjectDeck[] = [];
	const h = start({
		boot: deckBoot('present'), heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => timeline,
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

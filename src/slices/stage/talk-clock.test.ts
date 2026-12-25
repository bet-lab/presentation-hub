import { describe, expect, it } from 'vitest';
import { deckBoot, flush, passFrames, start } from './deck-player-harness.client.ts';
import { createTalkClock } from './talk-clock.client.ts';

describe('발표 시계', () => {
	const clock = (elapsedMs: number | null = null) => {
		let now = 5000;
		const made = createTalkClock(() => now, elapsedMs);
		return { ...made, pass: (ms: number) => void (now += ms) };
	};

	it('처음 선 자리에 있는 동안은 재지 않고, 떠나는 때부터 잰다', () => {
		const c = clock();
		c.stood(0);
		c.pass(60_000);
		// 같은 자리로 다시 서는 것(처음으로 건너뛰기, 테마 바꾸기)은 떠난 것이 아니다
		c.stood(0);
		expect(c.elapsed()).toBeNull();
		c.stood(1);
		expect(c.elapsed()).toBe(0);
		c.pass(1500);
		c.stood(0);
		expect(c.elapsed()).toBe(1500);
	});

	it('다시 불러온 문서는 이미 흐른 시간에서 이어 재고, 가운데 자리에서 처음 연 문서는 떠날 때를 기다린다', () => {
		const again = clock(60_000);
		again.stood(3);
		again.pass(500);
		expect(again.elapsed()).toBe(60_500);
		const linked = clock();
		linked.stood(3);
		linked.pass(500);
		expect(linked.elapsed()).toBeNull();
	});

	it('다시 재기는 첫 자리에서는 떠날 때를 다시 기다리고, 다른 자리에서는 바로 0부터 잰다', () => {
		const c = clock(60_000);
		c.stood(2);
		c.reset();
		c.pass(250);
		expect(c.elapsed()).toBe(250);
		c.stood(0);
		c.reset();
		c.pass(9000);
		expect(c.elapsed()).toBeNull();
		c.stood(1);
		c.pass(100);
		expect(c.elapsed()).toBe(100);
	});

	it('아직 재지 않을 때 누르면 떠나기를 기다리지 않고 바로 잰다', () => {
		const c = clock();
		c.stood(0);
		c.reset();
		c.pass(700);
		c.stood(1);
		expect(c.elapsed()).toBe(700);
	});
});

describe('발표 문서의 시계', () => {
	it('처음 넘길 때까지 재지 않는다고 알리고, 넘긴 때부터 흐른 시간을 싣는다', async () => {
		const h = start({ boot: deckBoot('present') });
		h.begin(null);
		await flush();
		h.advance(30_000);
		expect(h.linkSource.state()).toMatchObject({ at: 0, elapsedMs: 0, clockWaiting: true });
		h.linkSource.onCommand({ action: 'next' });
		h.advance(1200);
		await passFrames(h);
		const state = h.linkSource.state();
		expect(state.clockWaiting).toBeUndefined();
		expect(state.elapsedMs).toBeGreaterThanOrEqual(1200);
	});
});

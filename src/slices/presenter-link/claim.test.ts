import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLAIM_MS } from './claim.client.ts';
import { fakeBus, hubWindow, type Bus } from './hub-harness.client.ts';
import { startPresenterLink, startStageLink } from './index.ts';

// 발표 주소를 다른 탭에 붙여 넣으면 토큰까지 옮겨 간다. 먼저 그 토큰을 쓰던 발표 화면이 있으면 나중 것이 새 토큰으로 물러나, 발표자
// 보기는 원래 화면만 움직인다. 다시 불러온 문서는 먼저 쓰던 문서가 없으므로 제 토큰을 지킨다.

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

const run = async (ms: number): Promise<void> => {
	for (let t = 0; t < ms; t += 50) await vi.advanceTimersByTimeAsync(50);
};

let teardown: (() => void)[] = [];
beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	for (const f of teardown) f();
	teardown = [];
	vi.useRealTimers();
});

/** 자리를 스스로 옮기는 발표 화면 */
function stage(bus: Bus, at: number, hash = `#s=${TOKEN}&at=${at}`) {
	const win = hubWindow(bus, hash);
	let now = at;
	const link = startStageLink(win, {
		state: () => ({ at: now, total: 9, time: 0, elapsedMs: 0 }),
		onCommand: (c) => { if (c.action === 'next') now += 1; }
	}, '/decks/demo/presenter');
	link.publish();
	teardown.push(link.close);
	const close = (): void => {
		win.fire('pagehide');
		link.close();
	};
	return { win, link, close, at: () => now };
}

function presenter(bus: Bus) {
	const shown: { at: number; connected: boolean }[] = [];
	const link = startPresenterLink(hubWindow(bus, `#presenter&s=${TOKEN}`, 'https://hub.test/decks/demo/presenter'), { onState: (s) => shown.push(s) });
	teardown.push(link.close);
	return { link, shown, last: () => shown.at(-1) };
}

describe('같은 토큰을 쓰는 발표 화면이 둘이면', () => {
	it('나중에 연 화면이 새 토큰으로 물러나고, 발표자 보기는 원래 화면만 보고 움직인다', async () => {
		const bus = fakeBus();
		const first = stage(bus, 3);
		await run(CLAIM_MS);
		const v = presenter(bus);
		await run(200);
		const copy = stage(bus, 6);
		await run(2000);
		expect(first.link.token).toBe(TOKEN);
		expect(copy.link.token).not.toBe(TOKEN);
		expect(copy.win.location.hash).toBe(`#s=${copy.link.token}&at=6`);
		// 복제한 화면의 자리는 한 번도 보이지 않는다
		expect(v.shown.every((s) => s.at === 3 && s.connected)).toBe(true);
		v.link.send('next');
		await run(200);
		expect([first.at(), copy.at(), v.last()?.at]).toEqual([4, 6, 4]);
	});

	it('물러난 화면의 발표자 보기는 그 화면의 새 토큰으로 열린다', async () => {
		const bus = fakeBus();
		stage(bus, 3);
		await run(CLAIM_MS);
		const copy = stage(bus, 6);
		await run(CLAIM_MS);
		const replace = vi.fn();
		copy.win.open = () => ({ closed: false, location: { href: 'about:blank', replace }, focus: vi.fn() });
		copy.link.openPresenter();
		expect(replace).toHaveBeenCalledWith(`/decks/demo/presenter#presenter&s=${copy.link.token}`);
	});

	it('멈춰 있던 원래 화면이 늦게 깨면 그쪽이 물러난다. 발표자가 다시 연 화면이 이어지고 있기 때문이다', async () => {
		const bus = fakeBus();
		const first = stage(bus, 3);
		await run(CLAIM_MS);
		// 물음이 오래 전에 온 것으로 닿는다
		bus.inject(`ph-presenter-claim-${TOKEN}`, { t: 'claim', restart: 'fedcba9876543210', at: Date.now() - 5000 });
		await run(200);
		expect(first.link.token).not.toBe(TOKEN);
	});
});

describe('원래 화면이 늦거나 끊겨도', () => {
	it('무거운 장면을 그리느라 0.4초 늦게 읽은 물음에는 답하고 제 토큰을 지킨다', async () => {
		const bus = fakeBus();
		const first = stage(bus, 3);
		await run(CLAIM_MS);
		bus.inject(`ph-presenter-claim-${TOKEN}`, { t: 'claim', restart: 'fedcba9876543210', at: Date.now() - 400 });
		await run(200);
		expect(first.link.token).toBe(TOKEN);
	});
});

describe('같은 토큰을 쓰는 다른 화면이 없으면', () => {
	it('다시 불러온 발표 화면은 제 토큰을 지키고, 기다리던 발표자 보기가 이어진다', async () => {
		const bus = fakeBus();
		const first = stage(bus, 3);
		const v = presenter(bus);
		await run(1000);
		first.close();
		const again = stage(bus, 3);
		await run(CLAIM_MS + 100);
		expect(again.link.token).toBe(TOKEN);
		expect(v.last()).toMatchObject({ at: 3, connected: true });
		v.link.send('next');
		await run(200);
		expect(again.at()).toBe(4);
	});

	it('새 발표는 아무에게도 묻지 않고 바로 받는다', async () => {
		const bus = fakeBus();
		stage(bus, 0, '');
		await run(100);
		expect(bus.sent.filter(({ name }) => name.startsWith('ph-presenter-claim-'))).toEqual([]);
	});
});

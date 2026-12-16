import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINK_TIMING, startPresenterLink, startStageLink } from './index.ts';
import { parseMessage, serializeMessage, serializeOffer } from './link.wire.ts';
import { Ack, PresenterState, StateMessage } from './message.model.ts';
import { acceptPresenter, type OfferEvent } from './port-transport.client.ts';
import type { LinkWindow } from './opener.client.ts';
import {
	Elapsed,
	InvalidNumber,
	InvalidToken,
	RestartId,
	Revision,
	SceneTime,
	SessionToken,
	StopIndex
} from './session.values.ts';

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const OTHER = '00000000000000000000000000000001';

type FakeWindow = {
	opener: LinkWindow['opener'];
	location: { href: string; hash: string };
	history: { replaceState(data: null, unused: string, url: string): void };
	offers: number;
	open(url: string, name: string): unknown;
	postMessage(data: unknown, targetOrigin: string, transfer: MessagePort[]): void;
	addEventListener(type: 'message', listener: (e: OfferEvent) => void): void;
	removeEventListener(type: 'message', listener: (e: OfferEvent) => void): void;
};

// 가짜 창: postMessage 가 받는 창 쪽에 { data, ports } 로 도착한다. 받은 제안의 수를 센다.
function fakeWindow(hash = ''): FakeWindow {
	const listeners = new Set<(e: OfferEvent) => void>();
	const win: FakeWindow = {
		opener: null,
		location: { href: `file:///deck/index.html${hash}`, hash },
		history: {
			replaceState: (_data, _unused, url) => {
				// 브라우저처럼 문서 주소로 푼다
				const resolved = new URL(url, win.location.href);
				win.location.hash = resolved.hash;
				win.location.href = resolved.href;
			}
		},
		offers: 0,
		open: () => ({}),
		postMessage: (data, _targetOrigin, transfer) => {
			win.offers += 1;
			queueMicrotask(() => {
				for (const l of listeners) l({ data, ports: transfer });
			});
		},
		addEventListener: (_type, l) => {
			listeners.add(l);
		},
		removeEventListener: (_type, l) => {
			listeners.delete(l);
		}
	};
	return win;
}

// 실제 MessagePort 전달은 가짜 시계와 무관하게 비동기다. 타이머를 0ms 만큼 돌려 대기 중인 일을 끝낸다.
const settle = async (): Promise<void> => {
	for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(0);
};

let teardown: Array<() => void> = [];
beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	for (const f of teardown) f();
	teardown = [];
	vi.useRealTimers();
});

type Shown = { at: number; total: number; time: number; elapsedMs: number; connected: boolean };
type Order = { action: 'next' | 'prev' | 'goto' | 'resetClock'; at?: number };

// 발표 화면과 발표자 보기 하나를 이어 준다. 시계는 가짜 Date 로 잰다.
function rig(options: { stageHash?: string } = {}) {
	const stage = fakeWindow(options.stageHash ?? `#s=${TOKEN}&at=0`);
	const orders: Order[] = [];
	let at = 0;
	let base = Date.now();
	const stageSource = {
		state: () => ({ at, total: 5, time: 0, elapsedMs: Date.now() - base }),
		onCommand: (c: Order) => {
			orders.push(c);
			if (c.action === 'resetClock') base = Date.now();
			if (c.action === 'next') at += 1;
		}
	};
	const link = startStageLink(stage, stageSource);
	teardown.push(link.close);
	const presenter = (hash = `#presenter&s=${TOKEN}`) => {
		const win = fakeWindow(hash);
		win.opener = stage;
		const shown: Shown[] = [];
		const p = startPresenterLink(win, { onState: (s) => shown.push(s) });
		teardown.push(p.close);
		return { p, shown, win };
	};
	return { stage, link, orders, presenter, setAt: (n: number) => (at = n) };
}

describe('포트 운반', () => {
	it('토큰이 다른 제안은 포트를 받지 않는다', async () => {
		const stage = fakeWindow();
		const linked: unknown[] = [];
		const token = SessionToken.parse(TOKEN);
		const other = SessionToken.parse(OTHER);
		if (token instanceof InvalidToken || other instanceof InvalidToken) throw new Error('토큰이 아니다');
		teardown.push(acceptPresenter(stage, token, { link: (l) => linked.push(l), message: () => {}, beat: () => null }));

		const wrong = new MessageChannel();
		const received: unknown[] = [];
		wrong.port1.onmessage = (e) => received.push(e.data);
		stage.postMessage(serializeOffer(other), '*', [wrong.port2]);
		await vi.advanceTimersByTimeAsync(5000);
		await settle();
		expect(received).toEqual([]);
		expect(linked).toEqual([]);
		wrong.port1.close();

		const right = new MessageChannel();
		const answers: unknown[] = [];
		right.port1.onmessage = (e) => answers.push(e.data);
		stage.postMessage(serializeOffer(token), '*', [right.port2]);
		await settle();
		expect(answers).toEqual([serializeMessage(new Ack())]);
		right.port1.close();
	});

	it('발표자 보기가 아닌 형식의 제안은 받지 않는다', async () => {
		const stage = fakeWindow();
		const token = SessionToken.parse(TOKEN);
		if (token instanceof InvalidToken) throw new Error('토큰이 아니다');
		teardown.push(acceptPresenter(stage, token, { link: () => {}, message: () => {}, beat: () => null }));
		const ch = new MessageChannel();
		const received: unknown[] = [];
		ch.port1.onmessage = (e) => received.push(e.data);
		stage.postMessage({ ph: 'presenter-link', v: 2, token: TOKEN }, '*', [ch.port2]);
		stage.postMessage({ ph: 'other', v: 1, token: TOKEN }, '*', [ch.port2]);
		await settle();
		expect(received).toEqual([]);
		ch.port1.close();
	});

	it('ack → ack 를 주고받기 전에는 상태가 나가지 않고, 주고받은 뒤에는 박동이 상태를 다시 보낸다', async () => {
		const stage = fakeWindow();
		const token = SessionToken.parse(TOKEN);
		const at = StopIndex.parse(1);
		const rev = Revision.parse(1);
		const time = SceneTime.parse(0);
		const elapsed = Elapsed.parse(0);
		if (token instanceof InvalidToken) throw new Error('토큰이 아니다');
		if (at instanceof InvalidNumber || rev instanceof InvalidNumber) throw new Error('수가 아니다');
		if (time instanceof InvalidNumber || elapsed instanceof InvalidNumber) throw new Error('수가 아니다');
		const message = new StateMessage(new PresenterState(RestartId.random(), rev, at, at, time, elapsed));
		teardown.push(
			acceptPresenter(stage, token, {
				link: (l) => l.send(message),
				message: () => {},
				beat: () => message
			})
		);
		const ch = new MessageChannel();
		const received: unknown[] = [];
		ch.port1.onmessage = (e) => received.push(e.data);
		stage.postMessage(serializeOffer(token), '*', [ch.port2]);
		await vi.advanceTimersByTimeAsync(5000);
		await settle();
		// 첫 ack 하나뿐이다. 둘째 ack 가 오기 전에는 박동도 상태도 없다
		expect(received).toEqual([serializeMessage(new Ack())]);
		ch.port1.postMessage(serializeMessage(new Ack()));
		await settle();
		expect(received.map((m) => parseMessage(m).constructor)).toEqual([Ack, StateMessage]);
		await vi.advanceTimersByTimeAsync(LINK_TIMING.heartbeatMs);
		await settle();
		expect(received).toHaveLength(3);
		ch.port1.close();
	});

	it('ack 를 주고받은 뒤 첫 상태를 받아야 connected 가 참이다', async () => {
		const { link, presenter } = rig();
		const { shown } = presenter();
		await vi.advanceTimersByTimeAsync(1500);
		await settle();
		// ack 는 오갔지만 발표 화면이 아직 상태를 보내지 않았다
		expect(shown).toEqual([]);
		link.publish();
		await vi.advanceTimersByTimeAsync(1500);
		await settle();
		expect(shown.length).toBeGreaterThan(0);
		expect(shown.every((s) => s.connected)).toBe(true);
	});

	it('명령 넷이 발표 화면에 닿고 처리마다 상태가 회신된다', async () => {
		const { link, orders, presenter } = rig();
		const { p, shown } = presenter();
		link.publish();
		await vi.advanceTimersByTimeAsync(1500);
		await settle();
		p.send('next');
		await settle();
		p.send('prev');
		p.send('goto', 3);
		p.send('resetClock');
		await settle();
		expect(orders).toEqual([{ action: 'next' }, { action: 'prev' }, { action: 'goto', at: 3 }, { action: 'resetClock' }]);
		// 회신: next 로 at 이 1 이 된 상태가 박동을 기다리지 않고 왔다
		expect(shown.some((s) => s.at === 1)).toBe(true);
	});

	it('goto 에 자리가 없거나 잘못되면 보내지 않는다', async () => {
		const { link, orders, presenter } = rig();
		const { p } = presenter();
		link.publish();
		await vi.advanceTimersByTimeAsync(1500);
		await settle();
		p.send('goto');
		p.send('goto', -1);
		p.send('goto', 1.5);
		await settle();
		expect(orders).toEqual([]);
	});

	it('끊긴 동안 보낸 명령은 버린다', async () => {
		const first = rig();
		const { p, shown } = first.presenter();
		first.link.publish();
		await vi.advanceTimersByTimeAsync(1500);
		await settle();
		first.link.close(); // 발표 화면이 사라졌다: 박동이 멈춘다
		await vi.advanceTimersByTimeAsync(LINK_TIMING.quietMs);
		await settle();
		expect(shown.at(-1)?.connected).toBe(false);
		p.send('next'); // 끊긴 동안 누른 것

		// 같은 토큰으로 발표 화면이 다시 뜬다
		const orders: Order[] = [];
		const again = startStageLink(first.stage, {
			state: () => ({ at: 0, total: 5, time: 0, elapsedMs: 0 }),
			onCommand: (c) => orders.push(c)
		});
		teardown.push(again.close);
		again.publish();
		await vi.advanceTimersByTimeAsync(1500);
		await settle();
		expect(shown.at(-1)?.connected).toBe(true);
		expect(orders).toEqual([]); // 버려졌고 다시 오지 않는다
		p.send('prev');
		await settle();
		expect(orders).toEqual([{ action: 'prev' }]);
	});

	it('quietMs 동안 상태가 없으면 connected 가 거짓이 되고 retryMs 마다 다시 제안한다', async () => {
		const { link, stage, presenter } = rig();
		const { shown } = presenter();
		link.publish();
		await vi.advanceTimersByTimeAsync(1500);
		await settle();
		expect(shown.at(-1)?.connected).toBe(true);
		const connectedOffers = stage.offers;
		// 연결된 동안에는 다시 제안하지 않는다
		await vi.advanceTimersByTimeAsync(LINK_TIMING.quietMs * 2);
		await settle();
		expect(stage.offers).toBe(connectedOffers);

		link.close();
		await vi.advanceTimersByTimeAsync(LINK_TIMING.quietMs);
		await settle();
		expect(shown.at(-1)?.connected).toBe(false);
		const lostOffers = stage.offers;
		await vi.advanceTimersByTimeAsync(LINK_TIMING.retryMs);
		expect(stage.offers).toBe(lostOffers + 1);
		await vi.advanceTimersByTimeAsync(LINK_TIMING.retryMs);
		expect(stage.offers).toBe(lostOffers + 2);
	});

	it('연결이 열려 있는 동안 박동이 이어져 10초 동안 끊기지 않는다', async () => {
		const { link, presenter } = rig();
		const { shown } = presenter();
		link.publish();
		// 실제 포트 전달이 가짜 시계를 따라오도록 조금씩 나눠 돌린다
		for (let i = 0; i < 100; i++) {
			await vi.advanceTimersByTimeAsync(100);
			await settle();
		}
		expect(shown.length).toBeGreaterThan(5);
		expect(shown.every((s) => s.connected)).toBe(true);
	});

	it('발표 화면이 다시 떠서 restart 가 바뀌면 발표자 보기가 앞 상태를 버린다', async () => {
		const first = rig();
		const { p, shown } = first.presenter();
		first.setAt(4);
		for (let i = 0; i < 4; i++) first.link.publish(); // 앞 판의 rev 가 커진다
		await vi.advanceTimersByTimeAsync(2500);
		await settle();
		expect(shown.at(-1)?.at).toBe(4);
		first.link.close();

		const orders: Order[] = [];
		const again = startStageLink(first.stage, {
			state: () => ({ at: 1, total: 5, time: 0, elapsedMs: 0 }),
			onCommand: (c) => orders.push(c)
		});
		teardown.push(again.close);
		again.publish(); // 새 restart 의 rev 는 1 부터다
		await vi.advanceTimersByTimeAsync(LINK_TIMING.quietMs + 1500);
		await settle();
		expect(shown.at(-1)).toEqual({ at: 1, total: 5, time: 0, elapsedMs: 0, connected: true });
		// 새 restart 로 보낸 명령이 받아들여진다
		p.send('next');
		await settle();
		expect(orders).toEqual([{ action: 'next' }]);
	});

	it('늦게 연 발표자 보기가 받은 첫 상태에 그때까지의 elapsedMs 가 있다', async () => {
		const { link, presenter } = rig();
		link.publish();
		await vi.advanceTimersByTimeAsync(6000);
		const { shown } = presenter();
		await vi.advanceTimersByTimeAsync(500);
		await settle();
		expect(shown[0]?.elapsedMs).toBeGreaterThanOrEqual(6000);
	});

	it('resetClock 뒤의 상태는 elapsedMs 가 0 에서 다시 는다', async () => {
		const { link, presenter } = rig();
		const { p, shown } = presenter();
		link.publish();
		await vi.advanceTimersByTimeAsync(4000);
		await settle();
		expect(shown.at(-1)?.elapsedMs).toBeGreaterThanOrEqual(3000);
		p.send('resetClock');
		await settle();
		expect(shown.at(-1)?.elapsedMs).toBe(0);
		await vi.advanceTimersByTimeAsync(2000);
		await settle();
		const later = shown.at(-1)?.elapsedMs ?? 0;
		expect(later).toBeGreaterThan(0);
		expect(later).toBeLessThanOrEqual(2000);
	});

	it('제안이 겹치면 발표 화면이 새 포트로 바꾸고, 앞 포트로 늦게 온 명령은 처리하지 않는다', async () => {
		const { link, orders, presenter, stage } = rig();
		link.publish();
		const one = presenter();
		await settle();
		await vi.advanceTimersByTimeAsync(100);
		await settle();
		expect(one.shown.length).toBeGreaterThan(0);

		const two = presenter();
		await settle();
		await vi.advanceTimersByTimeAsync(100);
		await settle();
		expect(two.shown.length).toBeGreaterThan(0);
		expect(stage.offers).toBeGreaterThanOrEqual(2);

		one.p.send('next'); // 앞 포트로 늦게 온 명령
		await settle();
		expect(orders).toEqual([]);
		two.p.send('prev');
		await settle();
		expect(orders).toEqual([{ action: 'prev' }]);
	});
});

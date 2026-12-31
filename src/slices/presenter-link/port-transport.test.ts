import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINK_TIMING, startPresenterLink, startStageLink, type StageOrder } from './index.ts';
import { parseMessage, serializeMessage, serializeOffer } from './link.wire.ts';
import { Ack, Bye, Hello, PresenterState, StateMessage } from './message.model.ts';
import { MAX_PORTS, acceptPresenter, connectToOpener, type OfferEvent } from './port-transport.client.ts';
import type { LinkWindow } from './opener.client.ts';
import type { StageEnd } from './transport.client.ts';
import {
	Elapsed,
	InvalidNumber,
	InvalidToken,
	RestartId,
	Revision,
	SceneTime,
	SessionToken,
	StopIndex,
	WindowId
} from './session.values.ts';

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const OTHER = '00000000000000000000000000000001';

type FakeWindow = {
	opener: LinkWindow['opener'];
	location: { href: string; hash: string };
	history: { replaceState(data: null, unused: string, url: string): void };
	offers: number;
	callFrom(source: FakeWindow, data: string): void;
	open(url: string, name: string): unknown;
	postMessage(data: unknown, targetOrigin: string, transfer: MessagePort[]): void;
	addEventListener: LinkWindow['addEventListener'];
	removeEventListener: LinkWindow['removeEventListener'];
	/** 창의 사건(문서가 떠남 등)을 일으킨다 */
	fire(type: 'pagehide' | 'hashchange'): void;
};

// 가짜 창: postMessage 가 받는 창 쪽에 { data, ports } 로 도착한다. 받은 제안의 수를 센다.
function fakeWindow(hash = ''): FakeWindow {
	const byType = new Map<string, Set<(e: OfferEvent) => void>>();
	const listenersOf = (type: string): Set<(e: OfferEvent) => void> => {
		const found = byType.get(type);
		if (found !== undefined) return found;
		const made = new Set<(e: OfferEvent) => void>();
		byType.set(type, made);
		return made;
	};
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
		callFrom: (source, data) => {
			for (const l of listenersOf('message')) l({ source, data, ports: [] });
		},
		open: () => ({}),
		postMessage: (data, _targetOrigin, transfer) => {
			win.offers += 1;
			queueMicrotask(() => {
				for (const l of listenersOf('message')) l({ data, ports: transfer });
			});
		},
		addEventListener: (type: string, l: (e: OfferEvent) => void) => {
			listenersOf(type).add(l);
		},
		removeEventListener: (type: string, l: (e: OfferEvent) => void) => {
			listenersOf(type).delete(l);
		},
		fire: (type) => {
			for (const l of listenersOf(type)) l({ data: null, ports: [] });
		}
	};
	return win;
}

const sessionToken = (): SessionToken => {
	const token = SessionToken.parse(TOKEN);
	if (token instanceof InvalidToken) throw new Error('토큰이 아니다');
	return token;
};

// 발표 화면 쪽 운반만 띄워 붙고 떨어지는 것을 센다
function stageOnly() {
	const stage = fakeWindow();
	const linked: StageEnd[] = [];
	const unlinked: StageEnd[] = [];
	const left: string[] = [];
	teardown.push(
		acceptPresenter(stage, sessionToken(), {
			link: (l) => linked.push(l),
			unlink: (l) => unlinked.push(l),
			left: (win) => left.push(win),
			message: () => {},
			beat: () => null
		})
	);
	// 발표자 보기 대신 손으로 제안하고 ack 를 주고받는다. 발표 화면이 포트를 닫으면 closed 가 참이 된다
	const offer = async (): Promise<{ port: MessagePort; closed: () => boolean }> => {
		const ch = new MessageChannel();
		let closed = false;
		ch.port1.addEventListener('close', () => (closed = true));
		ch.port1.onmessage = () => {};
		stage.postMessage(serializeOffer(sessionToken()), '*', [ch.port2]);
		await settle();
		ch.port1.postMessage(serializeMessage(new Ack()));
		await settle();
		teardown.push(() => ch.port1.close());
		return { port: ch.port1, closed: () => closed };
	};
	return { stage, linked, unlinked, left, offer };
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

type Shown = { at: number; total: number; time: number; elapsedMs: number; connected: boolean; zoomTurn?: number };
type Order = StageOrder;

// 발표 화면과 발표자 보기 하나를 이어 준다. 시계는 가짜 Date 로 잰다.
function rig(options: { stageHash?: string } = {}) {
	const stage = fakeWindow(options.stageHash ?? `#s=${TOKEN}&at=0`);
	const orders: Order[] = [];
	let at = 0;
	let zoomTurn: number | undefined;
	let base = Date.now();
	const stageSource = {
		state: () => ({ at, total: 5, time: 0, elapsedMs: Date.now() - base, ...(zoomTurn !== undefined && { zoomTurn }) }),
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
	return { stage, link, orders, presenter, setAt: (n: number) => (at = n), setTurn: (n: number) => (zoomTurn = n) };
}

describe('포트 운반', () => {
	it('확대에 딸린 명령에는 보낸 창을 싣는다. 창마다 다르고, 한 창의 것은 늘 같다', async () => {
		const { link, orders, presenter } = rig();
		link.publish();
		const [one, two] = [presenter(), presenter()];
		await settle();
		// 두 창의 포트는 서로 차례를 지키지 않으므로 하나씩 보낸다
		for (const send of [
			() => one.p.send('aim', 0), () => two.p.send('aim', 0), () => one.p.send('unzoom'),
			() => two.p.send('zoom', 0, { x: 0, y: 0, w: 10, h: 10 }), () => one.p.send('next')
		]) {
			send();
			await settle();
		}
		const [a, b, c, d, next] = orders;
		expect([a?.win === c?.win, b?.win === d?.win, a?.win === b?.win, typeof a?.win]).toEqual([true, true, false, 'string']);
		expect(next).toEqual({ action: 'next' });
	});

	it('확대에 딸린 명령에는 마지막으로 받은 확대의 차례를 싣는다. 차례를 모르는 발표 화면이면 싣지 않는다', async () => {
		const { link, orders, presenter, setTurn } = rig();
		link.publish();
		const { p, shown } = presenter();
		await settle();
		const send = async (): Promise<unknown[]> => {
			orders.length = 0;
			p.send('aim', 0);
			p.send('zoom', 0, { x: 0, y: 0, w: 10, h: 10 });
			p.send('unzoom');
			p.send('next');
			await settle();
			return orders.map((order) => 'turn' in order ? order.turn : '없음');
		};
		expect(await send()).toEqual(['없음', '없음', '없음', '없음']);
		setTurn(7);
		link.publish();
		await settle();
		expect(shown.at(-1)?.zoomTurn).toBe(7);
		expect(await send()).toEqual([7, 7, 7, '없음']);
	});

	it('다시 연 청중 창의 이름을 모르면 토큰이 있는 주소를 복사해도 포트를 받지 못한다', async () => {
		const name = 'ph-stage-' + 'b'.repeat(32);
		const original = fakeWindow();
		const copy = fakeWindow(`#s=${TOKEN}&at=0`);
		const stage = fakeWindow(copy.location.hash);
		const presenter = Object.assign(fakeWindow(`#presenter&s=${TOKEN}`), {
			opener: original,
			sessionStorage: { getItem: (key: string) => key === 'ph-reopened-' + TOKEN ? name : null, setItem: () => {} }
		});
		const desk = startPresenterLink(presenter, { onState() {} });
		teardown.push(desk.close);
		presenter.callFrom(copy, 'ph-stage-' + TOKEN);
		await vi.advanceTimersByTimeAsync(LINK_TIMING.retryMs);
		expect([original.offers, copy.offers]).toEqual([0, 0]);
		presenter.callFrom(stage, name);
		await vi.advanceTimersByTimeAsync(LINK_TIMING.retryMs);
		expect([original.offers, copy.offers, stage.offers]).toEqual([0, 0, 1]);
	});

	it('토큰이 다른 제안은 포트를 받지 않고 닫는다', async () => {
		const stage = fakeWindow();
		const linked: unknown[] = [];
		const token = SessionToken.parse(TOKEN);
		const other = SessionToken.parse(OTHER);
		if (token instanceof InvalidToken || other instanceof InvalidToken) throw new Error('토큰이 아니다');
		teardown.push(acceptPresenter(stage, token, { link: (l) => linked.push(l), unlink: () => {}, message: () => {}, beat: () => null }));

		const wrong = new MessageChannel();
		const received: unknown[] = [];
		let closed = false;
		wrong.port1.addEventListener('close', () => (closed = true));
		wrong.port1.onmessage = (e) => received.push(e.data);
		stage.postMessage(serializeOffer(other), '*', [wrong.port2]);
		await vi.advanceTimersByTimeAsync(5000);
		await settle();
		expect(received).toEqual([]);
		expect(linked).toEqual([]);
		expect(closed).toBe(true);
		wrong.port1.close();

		const right = new MessageChannel();
		const answers: unknown[] = [];
		right.port1.onmessage = (e) => answers.push(e.data);
		stage.postMessage(serializeOffer(token), '*', [right.port2]);
		await settle();
		expect(answers).toEqual([serializeMessage(new Ack())]);
		right.port1.close();
	});

	it('발표자 보기가 아닌 형식의 제안은 받지 않고 포트를 닫는다', async () => {
		const stage = fakeWindow();
		const token = SessionToken.parse(TOKEN);
		if (token instanceof InvalidToken) throw new Error('토큰이 아니다');
		teardown.push(acceptPresenter(stage, token, { link: () => {}, unlink: () => {}, message: () => {}, beat: () => null }));
		for (const data of [{ ph: 'presenter-link', v: 2, token: TOKEN }, { ph: 'other', v: 1, token: TOKEN }]) {
			const ch = new MessageChannel();
			const received: unknown[] = [];
			let closed = false;
			ch.port1.addEventListener('close', () => (closed = true));
			ch.port1.onmessage = (e) => received.push(e.data);
			stage.postMessage(data, '*', [ch.port2]);
			await settle();
			expect(received).toEqual([]);
			expect(closed).toBe(true);
			ch.port1.close();
		}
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
				unlink: () => {},
				message: () => {},
				beat: () => message
			})
		);
		const ch = new MessageChannel();
		const received: unknown[] = [];
		ch.port1.onmessage = (e) => received.push(e.data);
		stage.postMessage(serializeOffer(token), '*', [ch.port2]);
		await settle();
		await vi.advanceTimersByTimeAsync(LINK_TIMING.quietMs - 1);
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

	it('둘째 ack 가 quietMs 안에 오지 않으면 포트를 닫고 늦은 ack 로도 잇지 않는다', async () => {
		const { stage, linked } = stageOnly();
		const { port1, port2 } = new MessageChannel();
		teardown.push(() => port1.close());
		let closed = false;
		port1.addEventListener('close', () => (closed = true));
		port1.onmessage = () => {};
		stage.postMessage(serializeOffer(sessionToken()), '*', [port2]);
		await settle();
		await vi.advanceTimersByTimeAsync(LINK_TIMING.quietMs - 1);
		expect(closed).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		await settle();
		expect(closed).toBe(true);
		port1.postMessage(serializeMessage(new Ack()));
		await settle();
		expect(linked).toHaveLength(0);
	});

	it('둘째 ack 를 기다리는 제안이 한도를 넘겨도 이미 이은 창은 지킨다', async () => {
		const { stage, linked, unlinked, offer } = stageOnly();
		const active = await offer();
		for (let i = 0; i <= MAX_PORTS; i++) {
			const { port1, port2 } = new MessageChannel();
			teardown.push(() => port1.close());
			stage.postMessage(serializeOffer(sessionToken()), '*', [port2]);
		}
		await settle();
		expect(active.closed()).toBe(false);
		expect(linked).toHaveLength(1);
		expect(unlinked).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(LINK_TIMING.quietMs);
		await settle();
		expect(active.closed()).toBe(false);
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

	it('한 토큰의 발표자 보기 둘이 저마다 연결을 쥐어 번갈아 끊기지 않고, 둘의 명령을 모두 처리한다', async () => {
		const { link, orders, presenter, setAt } = rig();
		link.publish();
		const one = presenter();
		const two = presenter();
		for (let i = 0; i < 100; i++) {
			await vi.advanceTimersByTimeAsync(100);
			await settle();
		}
		expect(one.shown.length).toBeGreaterThan(5);
		expect(two.shown.length).toBeGreaterThan(5);
		expect(one.shown.every((s) => s.connected)).toBe(true);
		expect(two.shown.every((s) => s.connected)).toBe(true);

		one.p.send('next');
		await settle();
		two.p.send('prev');
		await settle();
		expect(orders).toEqual([{ action: 'next' }, { action: 'prev' }]);
		// 처리마다 보낸 상태를 두 창이 함께 받는다
		setAt(3);
		link.publish();
		await settle();
		expect(one.shown.at(-1)?.at).toBe(3);
		expect(two.shown.at(-1)?.at).toBe(3);
	});

	it('발표자 보기가 떠난다고 알리면 발표 화면이 그 연결을 닫고 unlink 한다', async () => {
		const { linked, unlinked, offer } = stageOnly();
		const one = await offer();
		expect(linked).toHaveLength(1);
		one.port.postMessage(serializeMessage(new Bye(WindowId.random())));
		await settle();
		expect(unlinked).toEqual(linked);
		expect(one.closed()).toBe(true);
	});

	it('발표자 보기에게서 quietMs 넘게 아무것도 오지 않으면 그 연결을 닫고, 살아 있다는 알림이 오는 동안은 쥔다', async () => {
		const { linked, unlinked, left, offer } = stageOnly();
		const silent = await offer();
		const me = WindowId.random();
		silent.port.postMessage(serializeMessage(new Hello(me)));
		await settle();
		const alive = await offer();
		expect(linked).toHaveLength(2);
		for (let i = 0; i < 10; i++) {
			alive.port.postMessage(serializeMessage(new Hello(WindowId.random())));
			await vi.advanceTimersByTimeAsync(LINK_TIMING.heartbeatMs);
			await settle();
		}
		expect(unlinked).toEqual([linked[0]]);
		expect(left).toEqual([me.value]);
		expect(silent.closed()).toBe(true);
		expect(alive.closed()).toBe(false);
	});

	it(`발표 화면은 포트를 ${MAX_PORTS} 개까지만 쥐고, 넘으면 가장 먼저 맺은 연결을 닫는다`, async () => {
		const { linked, unlinked, offer } = stageOnly();
		const ports = [];
		for (let i = 0; i <= MAX_PORTS; i++) ports.push(await offer());
		expect(linked).toHaveLength(MAX_PORTS + 1);
		expect(unlinked).toEqual([linked[0]]);
		expect(ports[0]?.closed()).toBe(true);
		expect(ports.slice(1).every((p) => !p.closed())).toBe(true);
	});

	it('발표 화면의 문서가 떠나면 발표자 보기가 조용함을 기다리지 않고 끊긴 것으로 보고, 다시 뜬 발표 화면에 다시 붙는다', async () => {
		const first = rig();
		const { p, shown } = first.presenter();
		first.link.publish();
		await vi.advanceTimersByTimeAsync(1500);
		await settle();
		expect(shown.at(-1)?.connected).toBe(true);
		first.stage.fire('pagehide');
		await settle();
		expect(shown.at(-1)?.connected).toBe(false);
		first.link.close();

		const orders: Order[] = [];
		const again = startStageLink(first.stage, { state: () => ({ at: 2, total: 5, time: 0, elapsedMs: 0 }), onCommand: (c) => orders.push(c) });
		teardown.push(again.close);
		again.publish();
		await vi.advanceTimersByTimeAsync(LINK_TIMING.retryMs + 500);
		await settle();
		expect(shown.at(-1)).toEqual({ at: 2, total: 5, time: 0, elapsedMs: 0, connected: true });
		p.send('next');
		await settle();
		expect(orders).toEqual([{ action: 'next' }]);
	});

	it('발표자 보기의 문서가 떠나면 떠난다고 알리고 connected 가 거짓이 된다', async () => {
		const { link, presenter } = rig();
		const { shown, win } = presenter();
		link.publish();
		await vi.advanceTimersByTimeAsync(1500);
		await settle();
		expect(shown.at(-1)?.connected).toBe(true);
		win.fire('pagehide');
		expect(shown.at(-1)?.connected).toBe(false);
	});

	it('발표자 보기 쪽 운반을 멈추면 발표 화면이 그 연결을 바로 잊는다', async () => {
		const { stage, linked, unlinked } = stageOnly();
		const win = fakeWindow(`#presenter&s=${TOKEN}`);
		win.opener = stage;
		const transport = connectToOpener(win, sessionToken(), WindowId.random(), { open: () => {}, message: () => {}, lost: () => {} });
		await settle();
		await vi.advanceTimersByTimeAsync(100);
		await settle();
		expect(linked).toHaveLength(1);
		transport.stop();
		await settle();
		expect(unlinked).toEqual(linked);
	});
});

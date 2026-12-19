import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINK_TIMING, startPresenterLink, startStageLink } from './index.ts';
import type { Channel, ChannelEvent } from './broadcast-transport.client.ts';
import { channelName, parseMessage, serializeMessage } from './link.wire.ts';
import { Bye, CommandMessage, Hello, StageGone, StateMessage } from './message.model.ts';
import type { LinkWindow } from './opener.client.ts';
import type { OfferEvent } from './port-transport.client.ts';
import { Command, Next } from './command.model.ts';
import { CommandSeq, InvalidNumber, InvalidToken, RestartId, SessionToken, WindowId } from './session.values.ts';

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const OTHER = '00000000000000000000000000000001';

// 같은 출처의 창들이 함께 쓰는 가짜 BroadcastChannel. 같은 이름의 다른 채널에만, 보낸 차례대로 늦게 닿는다.
// 보낸 메시지를 모두 적어 둔다. 창은 생성자를 넘기므로, 생성자의 꼴은 진짜 BroadcastChannel 에서 빌리고 만드는 것만 가짜 채널로 바꾼다.
type Sent = { name: string; data: unknown };
type Entry = { name: string; listeners: Set<(e: ChannelEvent) => void>; closed: boolean };
function fakeBus() {
	const open = new Set<Entry>();
	const sent: Sent[] = [];
	const channel = (name: string): Channel => {
		const entry: Entry = { name, listeners: new Set(), closed: false };
		open.add(entry);
		return {
			postMessage: (data) => {
				if (entry.closed) throw new Error('닫힌 채널에 보냈다');
				sent.push({ name, data });
				queueMicrotask(() => {
					for (const other of open) {
						if (other === entry || other.closed || other.name !== name) continue;
						for (const l of other.listeners) l({ data });
					}
				});
			},
			close: () => {
				entry.closed = true;
				open.delete(entry);
			},
			addEventListener: (_type, listener) => {
				entry.listeners.add(listener);
			}
		};
	};
	const FakeChannel = new Proxy(BroadcastChannel, { construct: (_target, args) => channel(String(args[0])) });
	/** 채널 밖에서 한 메시지를 보낸다(같은 메시지가 두 번 닿는 것을 흉내 낸다) */
	const inject = (name: string, data: unknown): void => {
		for (const other of open) {
			if (other.name !== name) continue;
			for (const l of other.listeners) l({ data });
		}
	};
	return { FakeChannel, sent, inject, openCount: () => open.size };
}

type Bus = ReturnType<typeof fakeBus>;

type FakeWindow = LinkWindow & { fire(type: 'pagehide'): void; location: { href: string; hash: string } };

// 허브의 창. 주소가 https 이고 BroadcastChannel 이 있다. opener 는 없다(채널로만 잇는다)
function hubWindow(bus: Bus, hash: string): FakeWindow {
	const byType = new Map<string, Set<(e: OfferEvent) => void>>();
	const listenersOf = (type: string): Set<(e: OfferEvent) => void> => {
		const found = byType.get(type);
		if (found !== undefined) return found;
		const made = new Set<(e: OfferEvent) => void>();
		byType.set(type, made);
		return made;
	};
	const page = 'https://hub.test/decks/demo/present';
	const location = { href: `${page}${hash}`, hash };
	return {
		opener: null,
		location,
		history: {
			replaceState: (_data, _unused, url) => {
				const resolved = new URL(url, page);
				location.hash = resolved.hash;
				location.href = resolved.href;
			}
		},
		open: () => ({}),
		BroadcastChannel: bus.FakeChannel,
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
}

const settle = async (): Promise<void> => {
	for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(0);
};

// 가짜 시계를 조금씩 돌려 박동과 전달이 함께 가게 한다
const run = async (ms: number): Promise<void> => {
	for (let t = 0; t < ms; t += 100) {
		await vi.advanceTimersByTimeAsync(100);
		await settle();
	}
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

// 발표 화면 하나. 받은 명령대로 자리를 옮긴다
function stage(bus: Bus, token = TOKEN) {
	const win = hubWindow(bus, `#s=${token}&at=0`);
	const orders: Order[] = [];
	let at = 0;
	let base = Date.now();
	const link = startStageLink(win, {
		state: () => ({ at, total: 9, time: 0, elapsedMs: Date.now() - base }),
		onCommand: (c) => {
			orders.push(c);
			if (c.action === 'next') at = Math.min(8, at + 1);
			if (c.action === 'prev') at = Math.max(0, at - 1);
			if (c.action === 'goto' && c.at !== undefined) at = c.at;
			if (c.action === 'resetClock') base = Date.now();
		}
	});
	teardown.push(link.close);
	return { win, link, orders, at: () => at, key: () => ((at = Math.min(8, at + 1)), link.publish()) };
}

function presenter(bus: Bus, token = TOKEN) {
	const win = hubWindow(bus, `#presenter&s=${token}`);
	const shown: Shown[] = [];
	const p = startPresenterLink(win, { onState: (s) => shown.push(s) });
	teardown.push(p.close);
	return { win, p, shown, last: () => shown.at(-1) };
}

const sentBy = (bus: Bus, kind: string): number =>
	bus.sent.filter((m) => {
		const parsed = parseMessage(m.data);
		if (kind === 'state') return parsed instanceof StateMessage;
		if (kind === 'hello') return parsed instanceof Hello;
		if (kind === 'bye') return parsed instanceof Bye;
		return parsed instanceof CommandMessage;
	}).length;

describe('허브의 채널 운반', () => {
	it('두 창이 세션 토큰을 이름에 넣은 채널을 함께 연다', () => {
		const bus = fakeBus();
		stage(bus);
		presenter(bus);
		const token = SessionToken.parse(TOKEN);
		if (token instanceof InvalidToken) throw new Error('토큰이 아니다');
		expect(new Set(bus.sent.map((m) => m.name))).toEqual(new Set([channelName(token)]));
	});

	it('발표자 보기는 열리자마자 살아 있다고 알리고, 첫 publish 뒤에 받은 첫 상태로 connected 가 참이 된다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		const v = presenter(bus);
		await run(1500);
		expect(sentBy(bus, 'hello')).toBeGreaterThan(0);
		expect(v.shown).toEqual([]);
		s.link.publish();
		await settle();
		expect(v.last()).toEqual({ at: 0, total: 9, time: 0, elapsedMs: expect.any(Number), connected: true });
	});

	it('명령 넷이 발표 화면에 닿고, 처리마다 상태가 박동을 기다리지 않고 온다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		const v = presenter(bus);
		await run(300);
		v.p.send('next');
		await settle();
		expect(v.last()?.at).toBe(1);
		v.p.send('goto', 5);
		await settle();
		v.p.send('prev');
		await settle();
		v.p.send('resetClock');
		await settle();
		expect(s.orders).toEqual([{ action: 'next' }, { action: 'goto', at: 5 }, { action: 'prev' }, { action: 'resetClock' }]);
		expect(v.last()?.at).toBe(4);
	});

	it('두 창에서 번갈아 넘겨도 두 창이 늘 같은 자리를 가리킨다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		const v = presenter(bus);
		await run(300);
		for (let i = 0; i < 4; i++) {
			v.p.send('next');
			await settle();
			expect(v.last()?.at).toBe(s.at());
			s.key();
			await settle();
			expect(v.last()?.at).toBe(s.at());
		}
		expect(s.at()).toBe(8);
	});

	it('두 창에서 거의 함께 누른 입력은 저마다 한 번씩 처리되고, 끝에 같은 자리를 가리킨다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		const v = presenter(bus);
		await run(300);
		// 같은 틱에 두 창이 누른다
		v.p.send('next');
		s.key();
		await settle();
		expect(s.orders).toEqual([{ action: 'next' }]);
		expect(s.at()).toBe(2);
		expect(v.last()?.at).toBe(2);
	});

	it('같은 명령이 두 번 닿아도 한 번만 처리한다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		const v = presenter(bus);
		await run(300);
		v.p.send('next');
		await settle();
		const command = bus.sent.find((m) => parseMessage(m.data) instanceof CommandMessage);
		if (command === undefined) throw new Error('명령이 나가지 않았다');
		bus.inject(command.name, command.data);
		bus.inject(command.name, command.data);
		await settle();
		expect(s.orders).toEqual([{ action: 'next' }]);
		expect(s.at()).toBe(1);
	});

	it('늦게 연 발표자 보기가 받은 첫 상태에 지금 자리와 그때까지의 경과 시간이 있다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		s.key();
		s.key();
		await run(6000);
		const v = presenter(bus);
		await settle();
		expect(v.shown[0]?.at).toBe(2);
		expect(v.shown[0]?.elapsedMs).toBeGreaterThanOrEqual(6000);
	});

	it('연결된 동안 박동이 이어져 10초 동안 끊기지 않는다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		const v = presenter(bus);
		await run(10_000);
		expect(v.shown.length).toBeGreaterThan(8);
		expect(v.shown.every((x) => x.connected)).toBe(true);
	});

	it('한 토큰의 발표자 보기 둘이 함께 붙어 번갈아 끊기지 않고, 둘의 명령을 모두 처리한다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		const one = presenter(bus);
		const two = presenter(bus);
		await run(10_000);
		expect(one.shown.every((x) => x.connected)).toBe(true);
		expect(two.shown.every((x) => x.connected)).toBe(true);
		one.p.send('next');
		await settle();
		two.p.send('next');
		await settle();
		expect(s.orders).toEqual([{ action: 'next' }, { action: 'next' }]);
		expect(one.last()?.at).toBe(2);
		expect(two.last()?.at).toBe(2);
	});

	it('발표 화면을 다시 불러오면 발표자 보기가 앞 상태를 버리고 새 화면에 저절로 다시 붙으며, 앞 화면을 보고 보낸 명령은 버려진다', async () => {
		const bus = fakeBus();
		const first = stage(bus);
		first.link.publish();
		first.key();
		first.key();
		first.key();
		const v = presenter(bus);
		await run(300);
		expect(v.last()?.at).toBe(3);
		first.link.close();

		const again = stage(bus);
		again.link.publish(); // 새 restart 의 rev 는 1 부터다
		await run(1500);
		expect(v.last()).toEqual({ at: 0, total: 9, time: 0, elapsedMs: expect.any(Number), connected: true });
		v.p.send('next');
		await settle();
		expect(again.orders).toEqual([{ action: 'next' }]);
	});

	it('발표자 보기를 다시 불러오면 떠난다고 알리고, 새 창이 같은 세션에 다시 붙는다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		s.key();
		const v = presenter(bus);
		await run(300);
		v.win.fire('pagehide');
		v.p.close();
		expect(sentBy(bus, 'bye')).toBeGreaterThan(0);

		const reloaded = presenter(bus);
		await settle();
		expect(reloaded.last()).toEqual({ at: 1, total: 9, time: 0, elapsedMs: expect.any(Number), connected: true });
		reloaded.p.send('next');
		await settle();
		expect(s.at()).toBe(2);
	});

	it('발표자 보기가 모두 떠나면 발표 화면이 박동을 멈춘다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		const v = presenter(bus);
		await run(2000);
		v.p.close();
		await settle();
		const states = sentBy(bus, 'state');
		await run(5000);
		expect(sentBy(bus, 'state')).toBe(states);
	});

	it('떠난다는 알림 없이 사라진 발표자 보기는 quietMs 뒤에 잊고 박동을 멈춘다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		// 살아 있다는 알림을 한 번만 보내고 사라진 창
		const token = SessionToken.parse(TOKEN);
		if (token instanceof InvalidToken) throw new Error('토큰이 아니다');
		bus.inject(channelName(token), serializeMessage(new Hello(WindowId.random())));
		await run(500);
		expect(sentBy(bus, 'state')).toBeGreaterThan(0);
		await run(LINK_TIMING.quietMs + LINK_TIMING.heartbeatMs);
		const states = sentBy(bus, 'state');
		await run(5000);
		expect(sentBy(bus, 'state')).toBe(states);
	});

	it('발표 화면이 사라지면 quietMs 뒤에 connected 가 거짓이 되고, 끊긴 동안 누른 것은 버린다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		const v = presenter(bus);
		await run(300);
		s.link.close();
		await run(LINK_TIMING.quietMs + 200);
		expect(v.last()?.connected).toBe(false);
		const before = sentBy(bus, 'cmd');
		v.p.send('next');
		await settle();
		expect(sentBy(bus, 'cmd')).toBe(before);
	});

	it('발표 화면의 문서가 떠나면 발표자 보기가 박동을 기다리지 않고 끊긴 것으로 보고, 끊긴 동안 누른 것은 보내지 않는다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		const v = presenter(bus);
		await run(300);
		s.win.fire('pagehide');
		await settle();
		expect(v.last()?.connected).toBe(false);
		const before = sentBy(bus, 'cmd');
		v.p.send('next');
		await settle();
		expect(sentBy(bus, 'cmd')).toBe(before);
	});

	it('다시 불러온 발표 화면의 첫 상태가 발표자 보기의 다음 알림을 기다리지 않고 닿는다', async () => {
		const bus = fakeBus();
		const first = stage(bus);
		first.link.publish();
		const v = presenter(bus);
		await run(300);
		first.win.fire('pagehide');
		first.link.close();
		await settle();
		expect(v.last()?.connected).toBe(false);
		const again = stage(bus);
		again.link.publish();
		await settle();
		expect(v.last()?.connected).toBe(true);
		v.p.send('next');
		await settle();
		expect(again.orders).toEqual([{ action: 'next' }]);
	});

	it('다시 불러온 발표 화면의 첫 상태로 이은 발표자 보기는 다음 박동을 기다리지 않고 살아 있다고 알린다', async () => {
		const bus = fakeBus();
		const first = stage(bus);
		first.link.publish();
		const v = presenter(bus);
		await run(300);
		first.win.fire('pagehide');
		first.link.close();
		await settle();
		const again = stage(bus);
		const hellos = sentBy(bus, 'hello');
		again.link.publish();
		await settle();
		expect(v.last()?.connected).toBe(true);
		expect(sentBy(bus, 'hello')).toBe(hellos + 1);
		// 그 알림으로 발표 화면이 이 창을 알므로, 곧바로 떠나도 떠남 알림이 닿는다
		again.win.fire('pagehide');
		await settle();
		expect(v.last()?.connected).toBe(false);
	});

	it('앞 발표 화면의 떠남 알림을 놓친 채 새 화면의 상태를 받으면, 다음 박동을 기다리지 않고 살아 있다고 알린다', async () => {
		const bus = fakeBus();
		const first = stage(bus);
		first.link.publish();
		const v = presenter(bus);
		await run(300);
		first.link.close(); // pagehide 없이 사라진다: 떠남 알림이 없다
		const again = stage(bus);
		const hellos = sentBy(bus, 'hello');
		again.link.publish();
		await settle();
		expect(v.last()).toEqual({ at: 0, total: 9, time: 0, elapsedMs: expect.any(Number), connected: true });
		expect(sentBy(bus, 'hello')).toBe(hellos + 1);
	});

	it('아직 아무 창도 살아 있다고 알리지 않은 발표 화면이 떠나도 떠남 알림을 채널에 한 번 보낸다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		await settle();
		const announced = bus.sent.map((m) => parseMessage(m.data)).find((m) => m instanceof StateMessage);
		if (!(announced instanceof StateMessage)) throw new Error('첫 상태가 없다');
		s.win.fire('pagehide');
		await settle();
		const gone = bus.sent.map((m) => parseMessage(m.data)).filter((m) => m instanceof StageGone);
		expect(gone.map((m) => m.restart.equals(announced.state.restart))).toEqual([true]);
	});

	it('살아 있다고 알리기 전에 명령부터 보낸 발표자 보기도 붙여, 처리한 뒤의 상태와 떠남 알림을 보낸다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish(); // 붙은 창이 없어도 첫 상태 하나는 채널에 나간다
		await settle();
		const announced = bus.sent.map((m) => parseMessage(m.data)).find((m) => m instanceof StateMessage);
		const token = SessionToken.parse(TOKEN);
		const seq = CommandSeq.parse(1);
		if (!(announced instanceof StateMessage) || token instanceof InvalidToken || seq instanceof InvalidNumber) throw new Error('값이 아니다');
		const states = sentBy(bus, 'state');
		const command = new Command(WindowId.random(), seq, announced.state.restart, new Next());
		bus.inject(channelName(token), serializeMessage(new CommandMessage(command)));
		await settle();
		expect(s.orders).toEqual([{ action: 'next' }]);
		const after = bus.sent.slice(-1).map((m) => parseMessage(m.data));
		expect(sentBy(bus, 'state')).toBeGreaterThan(states);
		expect(after[0] instanceof StateMessage ? after[0].state.at.value : null).toBe(1);
		s.win.fire('pagehide');
		await settle();
		expect(bus.sent.some((m) => parseMessage(m.data) instanceof StageGone)).toBe(true);
	});

	it('같은 토큰의 다른 발표 화면이 떠난다고 알려도 이어진 연결은 그대로다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		const v = presenter(bus);
		await run(300);
		const token = SessionToken.parse(TOKEN);
		if (token instanceof InvalidToken) throw new Error('토큰이 아니다');
		bus.inject(channelName(token), serializeMessage(new StageGone(RestartId.random())));
		await settle();
		expect(v.last()?.connected).toBe(true);
	});

	it('같은 덱을 두 세션으로 띄우면 서로의 상태와 명령이 섞이지 않는다', async () => {
		const bus = fakeBus();
		const a = stage(bus, TOKEN);
		const b = stage(bus, OTHER);
		a.link.publish();
		b.link.publish();
		const va = presenter(bus, TOKEN);
		const vb = presenter(bus, OTHER);
		await run(300);
		va.p.send('next');
		va.p.send('next');
		vb.p.send('goto', 6);
		await settle();
		expect(a.orders).toEqual([{ action: 'next' }, { action: 'next' }]);
		expect(b.orders).toEqual([{ action: 'goto', at: 6 }]);
		await run(2000);
		expect(va.last()?.at).toBe(2);
		expect(vb.last()?.at).toBe(6);
	});

	it('같은 토큰의 다른 발표 화면이 보낸 옛 restart 의 명령은 처리하지 않는다', async () => {
		const bus = fakeBus();
		const s = stage(bus);
		s.link.publish();
		await settle();
		const token = SessionToken.parse(TOKEN);
		const seq = CommandSeq.parse(1);
		if (token instanceof InvalidToken || seq instanceof InvalidNumber) throw new Error('값이 아니다');
		const stale = new Command(WindowId.random(), seq, RestartId.random(), new Next());
		bus.inject(channelName(token), serializeMessage(new CommandMessage(stale)));
		await settle();
		expect(s.orders).toEqual([]);
	});

	it('발표자 보기를 닫으면 채널을 닫는다', async () => {
		const bus = fakeBus();
		const v = presenter(bus);
		expect(bus.openCount()).toBe(1);
		v.p.close();
		expect(bus.openCount()).toBe(0);
	});

	it('구운 파일(file://)에서는 채널이 있어도 포트로 잇는다', () => {
		const bus = fakeBus();
		const win = hubWindow(bus, `#presenter&s=${TOKEN}`);
		win.location.href = `file:///deck/index.html#presenter&s=${TOKEN}`;
		const p = startPresenterLink(win, { onState: () => {} });
		teardown.push(p.close);
		expect(bus.openCount()).toBe(0);
	});
});

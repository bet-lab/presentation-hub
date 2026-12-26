import type { Channel, ChannelEvent } from './broadcast-transport.client.ts';
import type { LinkWindow } from './opener.client.ts';
import type { OfferEvent } from './port-transport.client.ts';

// 허브에서 두 창을 잇는 시험이 함께 쓰는 가짜 채널과 창.

// 같은 출처의 창들이 함께 쓰는 가짜 BroadcastChannel. 같은 이름의 다른 채널에만, 보낸 차례대로 늦게 닿는다.
// 보낸 메시지를 모두 적어 둔다. 창은 생성자를 넘기므로, 생성자의 꼴은 진짜 BroadcastChannel 에서 빌리고 만드는 것만 가짜 채널로 바꾼다.
type Sent = { name: string; data: unknown };
type Entry = { name: string; listeners: Set<(e: ChannelEvent) => void>; closed: boolean };
export function fakeBus() {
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

export type Bus = ReturnType<typeof fakeBus>;

export type FakeWindow = LinkWindow & { fire(type: 'hashchange' | 'pagehide'): void; location: { href: string; hash: string } };

// 허브의 창. 주소가 https 이고 BroadcastChannel 이 있다. opener 는 없다(채널로만 잇는다)
export function hubWindow(bus: Bus, hash: string, page = 'https://hub.test/decks/demo/present'): FakeWindow {
	const byType = new Map<string, Set<(e: OfferEvent) => void>>();
	const listenersOf = (type: string): Set<(e: OfferEvent) => void> => {
		const found = byType.get(type);
		if (found !== undefined) return found;
		const made = new Set<(e: OfferEvent) => void>();
		byType.set(type, made);
		return made;
	};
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

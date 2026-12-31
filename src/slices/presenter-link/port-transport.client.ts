// file:// 에서 서버 없이 두 창을 잇는다. 발표자 보기가 MessageChannel 의 한쪽 포트를 window.opener 에 보내고,
// 그 포트로 ack → ack → state 를 주고받은 뒤에만 상태와 명령이 오간다. 연결된 발표자 보기는 박동마다 살아 있다고 알리고,
// 떠날 때 떠난다고 알린다. 타이머와 포트는 여기에만 있다.
import { parseMessage, parseOffer, serializeMessage, serializeOffer } from './link.wire.ts';
import { Ack, Bye, CommandMessage, Hello, InvalidMessage, StageGone, StateMessage, TraceMessage } from './message.model.ts';
import type { RestartId, SessionToken, WindowId } from './session.values.ts';
import {
	LINK_TIMING,
	type PresenterEnd,
	type PresenterListener,
	type PresenterTransport,
	type StageEnd,
	type StageListener,
	type Timing
} from './transport.client.ts';

// 창에서 쓰는 면만 적는다. 실제 Window 가 그대로 들어가고, 시험은 이 모양의 가짜를 쓴다.
export type OfferEvent = { readonly source?: unknown; readonly data: unknown; readonly ports: readonly MessagePort[] };
export type PostTarget = {
	postMessage(message: unknown, targetOrigin: string, transfer: MessagePort[]): void;
};
export type TransportWindow = {
	readonly opener: PostTarget | null;
	addEventListener(type: 'message', listener: (e: OfferEvent) => void): void;
	removeEventListener(type: 'message', listener: (e: OfferEvent) => void): void;
};

/** 연결과 둘째 ack 를 기다리는 제안의 한도다. 두 무리는 따로 세고 각자 가장 오래된 것부터 닫는다 */
export const MAX_PORTS = 8;

/**
 * 발표 화면 쪽. 제안을 받아 포트를 잡고, 둘째 ack 를 받으면 연결을 내준다. 한 토큰의 발표자 보기 여럿이 저마다 연결을 쥔다.
 * 연결마다 박동이 beat() 가 준 상태를 보낸다. 발표자 보기가 떠난다고 알리거나 quietMs 동안 아무것도 보내지 않으면 그 연결을 닫는다.
 * 형식이나 토큰이 맞지 않거나 제안 후 quietMs 안에 둘째 ack 가 오지 않으면 그 포트를 닫는다. 돌려주는 함수가 듣기를 멈추고 모든 연결을 닫는다.
 */
export function acceptPresenter(win: TransportWindow, token: SessionToken, on: StageListener, t: Partial<Timing> = {}): () => void {
	const timing = { ...LINK_TIMING, ...t };
	const pending = new Set<() => void>();
	const links = new Set<() => void>();

	const onOffer = (e: OfferEvent): void => {
		const port = e.ports[0];
		if (port === undefined) return;
		const offer = parseOffer(e.data);
		if (e.ports.length !== 1 || offer instanceof InvalidMessage || !offer.token.equals(token)) {
			for (const offered of e.ports) offered.close();
			return;
		}
		if (pending.size >= MAX_PORTS) pending.values().next().value?.();
		let opened = false;
		let alive = true;
		// 발표자 보기에게서 아무것도 오지 않은 박동의 수
		let silent = 0;
		let presenter: string | undefined;
		let timer: ReturnType<typeof setInterval> | null = null;
		const end: StageEnd = {
			send(m) {
				if (alive && opened) port.postMessage(serializeMessage(m));
			}
		};
		/** 거절·만료·정상 종료 모두에서 대기와 박동을 함께 거둔다. */
		const drop = (): void => {
			if (!alive) return;
			alive = false;
			clearTimeout(deadline);
			if (timer !== null) clearInterval(timer);
			timer = null;
			port.close();
			pending.delete(drop);
			links.delete(drop);
			if (opened) on.unlink(end);
			if (presenter) on.left?.(presenter);
		};
		pending.add(drop);
		const deadline = setTimeout(drop, timing.quietMs);
		port.onmessage = (ev: MessageEvent) => {
			if (!alive) return;
			const m = parseMessage(ev.data);
			if (m instanceof Bye) {
				if (opened) presenter = m.win.value;
				drop();
				return;
			}
			if (!opened) {
				// 둘째 ack 가 오기 전에는 아무것도 열지 않는다
				if (!(m instanceof Ack)) return;
				clearTimeout(deadline);
				pending.delete(drop);
				if (links.size >= MAX_PORTS) links.values().next().value?.();
				links.add(drop);
				opened = true;
				timer = setInterval(() => {
					silent += 1;
					if (silent * timing.heartbeatMs > timing.quietMs) {
						drop();
						return;
					}
					const beat = on.beat();
					if (beat !== null) end.send(beat);
				}, timing.heartbeatMs);
				on.link(end);
				return;
			}
			if (m instanceof Hello) { presenter = m.win.value; silent = 0; }
			if (m instanceof TraceMessage && m.win) on.trace?.(m);
			if (m instanceof CommandMessage) {
				presenter = m.command.win.value;
				silent = 0;
				on.message(m);
			}
		};
		port.postMessage(serializeMessage(new Ack()));
	};

	win.addEventListener('message', onOffer);
	return () => {
		win.removeEventListener('message', onOffer);
		for (const drop of [...pending, ...links]) drop();
	};
}

/**
 * 발표자 보기 쪽. 연결되지 않은 동안 retryMs 마다 새 채널로 제안하고, ack 를 주고받은 뒤 첫 상태를 받으면 open, quietMs 동안
 * 상태가 없거나 이어진 발표 화면이 떠난다고 알리면 lost 를 부른다. 연결된 동안 heartbeatMs 마다 살아 있다고 알린다. 포트를 놓을 때는
 * 떠난다고 알리고 닫는다.
 */
export function connectToOpener(win: Pick<TransportWindow, 'opener'>, token: SessionToken, me: WindowId, on: PresenterListener, t: Partial<Timing> = {}): PresenterTransport {
	const timing = { ...LINK_TIMING, ...t };
	let port: MessagePort | null = null;
	let link: { end: PresenterEnd; kill(): void } | null = null;
	// 이어진 발표 화면의 재시작 번호. 마지막으로 받은 상태의 것이다
	let restart: RestartId | null = null;
	let quiet: ReturnType<typeof setTimeout> | null = null;
	let stopped = false;

	const clearQuiet = (): void => {
		if (quiet !== null) clearTimeout(quiet);
		quiet = null;
	};

	// 포트를 놓는다. 발표 화면이 그 연결을 바로 닫도록 떠난다고 알린 뒤 닫는다
	const release = (): void => {
		clearQuiet();
		link?.kill();
		link = null;
		port?.postMessage(serializeMessage(new Bye(me)));
		port?.close();
		port = null;
	};

	const armQuiet = (): void => {
		clearQuiet();
		quiet = setTimeout(() => {
			quiet = null;
			if (link === null) return;
			release();
			on.lost();
		}, timing.quietMs);
	};

	const offer = (): void => {
		if (stopped || link !== null) return;
		release();
		const channel = new MessageChannel();
		const mine = channel.port1;
		port = mine;
		// 이 포트에서 발표 화면의 첫 ack 를 받아 답했는가. 그 전에 온 상태와 명령은 버린다.
		let acked = false;
		mine.onmessage = (ev: MessageEvent) => {
			if (stopped || port !== mine) return;
			const m = parseMessage(ev.data);
			if (m instanceof Ack) {
				if (link === null) {
					mine.postMessage(serializeMessage(new Ack()));
					acked = true;
				}
				return;
			}
			if (m instanceof StageGone) {
				if (link === null || restart === null || !restart.equals(m.restart)) return;
				release();
				on.lost();
				return;
			}
			if (m instanceof TraceMessage && !m.win && link) on.trace?.(m);
			if (!(m instanceof StateMessage)) return;
			restart = m.state.restart;
			if (link === null) {
				if (!acked) return;
				let alive = true;
				const end: PresenterEnd = {
					send(msg) {
						if (alive) mine.postMessage(serializeMessage(msg));
					}
				};
				link = {
					end,
					kill() {
						alive = false;
					}
				};
				armQuiet();
				on.open(end, m.state);
				return;
			}
			armQuiet();
			on.message(m);
		};
		win.opener?.postMessage(serializeOffer(token), '*', [channel.port2]);
	};

	const hello = (): void => {
		if (link !== null) port?.postMessage(serializeMessage(new Hello(me)));
	};

	offer();
	const retry = setInterval(offer, timing.retryMs);
	const beat = setInterval(hello, timing.heartbeatMs);
	return {
		leave() {
			if (stopped) return;
			const had = link !== null;
			release();
			if (had) on.lost();
		},
		stop() {
			if (stopped) return;
			stopped = true;
			clearInterval(retry);
			clearInterval(beat);
			release();
		}
	};
}

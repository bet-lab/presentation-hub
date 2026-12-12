// file:// 에서 서버 없이 두 창을 잇는다. 발표자 보기가 MessageChannel 의 한쪽 포트를 window.opener 에 보내고,
// 그 포트로 ack → ack → state 를 주고받은 뒤에만 상태와 명령이 오간다. 타이머와 포트는 여기에만 있다.
import { parseMessage, parseOffer, serializeMessage, serializeOffer } from './link.wire.ts';
import { Ack, CommandMessage, InvalidMessage, PresenterState, StateMessage } from './message.model.ts';
import type { SessionToken } from './session.values.ts';

export type Timing = { heartbeatMs: number; quietMs: number; retryMs: number };
export const LINK_TIMING: Timing = { heartbeatMs: 1000, quietMs: 3000, retryMs: 1000 };

// 창에서 쓰는 면만 적는다. 실제 Window 가 그대로 들어가고, 시험은 이 모양의 가짜를 쓴다.
export type OfferEvent = { readonly data: unknown; readonly ports: readonly MessagePort[] };
export type PostTarget = {
	postMessage(message: unknown, targetOrigin: string, transfer: MessagePort[]): void;
};
export type TransportWindow = {
	readonly opener: PostTarget | null;
	addEventListener(type: 'message', listener: (e: OfferEvent) => void): void;
	removeEventListener(type: 'message', listener: (e: OfferEvent) => void): void;
};

// 발표 화면 쪽 연결의 끝. 상태를 보낸다.
export type StageEnd = { send(m: StateMessage): void; close(): void };
// 발표자 보기 쪽 연결의 끝. 명령을 보낸다.
export type PresenterEnd = { send(m: CommandMessage): void; close(): void };

/**
 * 발표 화면 쪽. 제안을 받아 포트를 잡고, 둘째 ack 를 받으면 연결을 내준다.
 * 박동마다 beat() 가 준 상태를 보내고, 새 제안은 앞 연결을 바꾼다. 앞 포트로 늦게 온 명령은 처리하지 않는다.
 * 돌려주는 함수가 듣기를 멈추고 연결을 닫는다.
 */
export function acceptPresenter(
	win: TransportWindow,
	token: SessionToken,
	on: {
		link(l: StageEnd): void;
		message(m: CommandMessage): void;
		beat(): StateMessage | null;
	},
	t: Partial<Timing> = {}
): () => void {
	const timing = { ...LINK_TIMING, ...t };
	let current: { port: MessagePort; stop(): void } | null = null;

	const drop = (): void => {
		current?.stop();
		current = null;
	};

	const onOffer = (e: OfferEvent): void => {
		const port = e.ports[0];
		if (port === undefined) return;
		const offer = parseOffer(e.data);
		if (offer instanceof InvalidMessage || !offer.token.equals(token)) return;
		drop(); // 새 제안은 앞 연결을 바꾼다
		let opened = false;
		let alive = true;
		let timer: ReturnType<typeof setInterval> | null = null;
		const stop = (): void => {
			alive = false;
			if (timer !== null) clearInterval(timer);
			timer = null;
			port.close();
		};
		const end: StageEnd = {
			send(m) {
				if (alive && opened) port.postMessage(serializeMessage(m));
			},
			close() {
				if (current?.port === port) current = null;
				stop();
			}
		};
		current = { port, stop };
		port.onmessage = (ev: MessageEvent) => {
			if (!alive) return;
			const m = parseMessage(ev.data);
			if (!opened) {
				// 둘째 ack 가 오기 전에는 아무것도 열지 않는다
				if (!(m instanceof Ack)) return;
				opened = true;
				timer = setInterval(() => {
					const beat = on.beat();
					if (beat !== null) end.send(beat);
				}, timing.heartbeatMs);
				on.link(end);
				return;
			}
			if (m instanceof CommandMessage) on.message(m);
		};
		port.postMessage(serializeMessage(new Ack()));
	};

	win.addEventListener('message', onOffer);
	return () => {
		win.removeEventListener('message', onOffer);
		drop();
	};
}

/**
 * 발표자 보기 쪽. 연결되지 않은 동안 retryMs 마다 새 채널로 제안하고,
 * ack 를 주고받은 뒤 첫 상태를 받으면 open, quietMs 동안 상태가 없으면 lost 를 부른다.
 * 돌려주는 함수가 모두 멈추고 포트를 닫는다.
 */
export function connectToOpener(
	win: TransportWindow,
	token: SessionToken,
	on: {
		open(l: PresenterEnd, first: PresenterState): void;
		message(m: StateMessage): void;
		lost(): void;
	},
	t: Partial<Timing> = {}
): () => void {
	const timing = { ...LINK_TIMING, ...t };
	let port: MessagePort | null = null;
	let link: { end: PresenterEnd; kill(): void } | null = null;
	let quiet: ReturnType<typeof setTimeout> | null = null;
	let stopped = false;

	const clearQuiet = (): void => {
		if (quiet !== null) clearTimeout(quiet);
		quiet = null;
	};

	const release = (): void => {
		clearQuiet();
		link?.kill();
		link = null;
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
		port?.close();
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
			if (!(m instanceof StateMessage)) return;
			if (link === null) {
				if (!acked) return;
				let alive = true;
				const end: PresenterEnd = {
					send(msg) {
						if (alive) mine.postMessage(serializeMessage(msg));
					},
					// 부탁해서 닫는 것은 잃은 것이 아니다. 포트와 조용함 시계를 놓고 다시 제안하는 길을 연다.
					close() {
						if (link?.end === end) release();
						alive = false;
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

	offer();
	const retry = setInterval(offer, timing.retryMs);
	return () => {
		stopped = true;
		clearInterval(retry);
		release();
	};
}

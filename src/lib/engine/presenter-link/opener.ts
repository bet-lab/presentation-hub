// file:// 에서 서버 없이 두 창을 잇는다. 발표자 보기가 MessageChannel 의 한쪽 포트를 window.opener 에 보내고,
// 그 포트로 ack → ack → state 를 주고받은 뒤에만 상태와 명령이 오간다(설계 9.1절).
import {
	LINK_TIMING,
	isLinkMessage,
	isOpenerOffer,
	type LinkMessage,
	type LinkTiming,
	type OpenerOffer,
	type PresenterState
} from './protocol.ts';

export type Link = { send(m: LinkMessage): void; close(): void; readonly open: boolean };

// 발표 화면 쪽. 제안을 받아 포트를 잡고, 둘째 ack 를 받으면 link 를 내준다.
// 상태는 link.send 로 앱이 보낸다. 마지막으로 보낸 상태를 heartbeatMs 마다 다시 보낸다.
//
// 앱이 지킬 것: on.link 에서 곧바로 link.send({ t: 'state', state }) 로 지금 상태를 보낸다. 발표자 보기는 첫 상태를
// 받아야 열리므로(connectToOpener 의 open), 보내지 않으면 보기가 끝내 열리지 않는다. 상태는 바뀌지 않는 값으로 보낸다
// (보낼 때마다 새로 만든 평범한 객체나 $state.snapshot 의 결과). 박동이 마지막으로 보낸 그 객체를 그대로 다시 보낸다.
export function acceptPresenter(
	win: Window,
	token: string,
	on: {
		// 연결이 열렸다. 여기서 곧바로 지금 상태를 l.send 로 보낸다(위 '앱이 지킬 것').
		link(l: Link): void;
		message(m: LinkMessage): void;
	},
	t: Partial<LinkTiming> = {}
): () => void {
	const timing = { ...LINK_TIMING, ...t };
	let current: { port: MessagePort; link: Link; stop(): void } | null = null;

	const drop = () => {
		current?.stop();
		current = null;
	};

	const onWindowMessage = (event: Event) => {
		const e = event as MessageEvent;
		const port = e.ports?.[0];
		if (!port || !isOpenerOffer(e.data, token)) return;
		drop(); // 새 제안은 앞 연결을 바꾼다
		let opened = false;
		let alive = true;
		let last: LinkMessage | null = null;
		let timer: ReturnType<typeof setInterval> | null = null;
		const stop = () => {
			alive = false;
			if (timer !== null) clearInterval(timer);
			timer = null;
			port.close();
		};
		const link: Link = {
			get open() {
				return alive && opened;
			},
			send(m) {
				if (!alive || !opened) return;
				if (m.t === 'state') last = m;
				port.postMessage(m);
			},
			close() {
				if (current?.port === port) current = null;
				stop();
			}
		};
		current = { port, link, stop };
		port.onmessage = (ev: MessageEvent) => {
			if (!alive || !isLinkMessage(ev.data)) return;
			if (!opened) {
				// 둘째 ack 가 오기 전에는 아무것도 열지 않는다
				if (ev.data.t !== 'ack') return;
				opened = true;
				timer = setInterval(() => {
					if (last) port.postMessage(last);
				}, timing.heartbeatMs);
				on.link(link);
				return;
			}
			if (ev.data.t !== 'ack') on.message(ev.data);
		};
		port.postMessage({ t: 'ack' } satisfies LinkMessage);
	};

	win.addEventListener('message', onWindowMessage);
	return () => {
		win.removeEventListener('message', onWindowMessage);
		drop();
	};
}

// 발표자 보기 쪽. 연결되지 않은 동안 retryMs 마다 새 채널로 제안하고,
// 첫 상태를 받으면 open, quietMs 동안 상태가 없으면 lost 를 부른다.
export function connectToOpener(
	win: Window,
	token: string,
	on: { open(l: Link, first: PresenterState): void; message(m: LinkMessage): void; lost(): void },
	t: Partial<LinkTiming> = {}
): () => void {
	const timing = { ...LINK_TIMING, ...t };
	let port: MessagePort | null = null;
	let link: (Link & { kill(): void }) | null = null;
	let quiet: ReturnType<typeof setTimeout> | null = null;
	let stopped = false;

	const clearQuiet = () => {
		if (quiet !== null) clearTimeout(quiet);
		quiet = null;
	};

	const offer = () => {
		if (stopped || link) return;
		port?.close();
		const ch = new MessageChannel();
		const mine = ch.port1;
		port = mine;
		// 이 포트에서 발표 화면의 첫 ack 를 받아 답했는가. 그 전에 온 상태와 명령은 버린다. 상태로 열리는 것도,
		// 명령이 오가는 것도 ack 를 주고받은 뒤다(설계 9.1절).
		let acked = false;
		mine.onmessage = (ev: MessageEvent) => {
			if (stopped || port !== mine || !isLinkMessage(ev.data)) return;
			const m = ev.data;
			if (m.t === 'ack') {
				if (!link) {
					mine.postMessage({ t: 'ack' } satisfies LinkMessage);
					acked = true;
				}
				return;
			}
			if (!link) {
				// 열리기 전에는 ack 를 주고받은 뒤에 온 상태만 받는다. 그 밖의 것(먼저 온 상태, 명령)은 버린다.
				if (m.t !== 'state' || !acked) return;
				let alive = true;
				const l = {
					get open() {
						return alive;
					},
					send(msg: LinkMessage) {
						if (alive) mine.postMessage(msg);
					},
					// 부탁해서 닫는 것은 잃은 것이 아니다. 포트·조용함 시계·link 를 놓아 다시 제안하는 길을 연다.
					close() {
						if (link === l) release();
						alive = false;
					},
					kill() {
						alive = false;
					}
				};
				link = l;
				armQuiet();
				on.open(l, m.state);
				return;
			}
			if (m.t === 'state') armQuiet();
			on.message(m);
		};
		const opener = win.opener as Window | null;
		opener?.postMessage({ ph: 'presenter-link', v: 1, token } satisfies OpenerOffer, '*', [ch.port2]);
	};

	const release = () => {
		clearQuiet();
		link?.kill();
		link = null;
		port?.close();
		port = null;
	};

	const armQuiet = () => {
		clearQuiet();
		quiet = setTimeout(() => {
			quiet = null;
			if (!link) return;
			link.kill();
			link = null;
			port?.close();
			port = null;
			on.lost();
		}, timing.quietMs);
	};

	offer();
	const retry = setInterval(offer, timing.retryMs);
	return () => {
		stopped = true;
		clearInterval(retry);
		clearQuiet();
		link?.kill();
		link = null;
		port?.close();
		port = null;
	};
}

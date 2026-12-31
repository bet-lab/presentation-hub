// 허브에서 두 창을 잇는다. 두 창이 세션 토큰을 이름에 넣은 BroadcastChannel 을 함께 열고, 발표자 보기는 박동마다 살아 있다고
// 알린다(처음 알림이 연결을 청하는 것이기도 하다). 발표 화면은 살아 있다고 알린 발표자 보기가 있는 동안 박동마다 상태를 보낸다.
// 첫 메시지를 주고받는 차례(ack)가 없다: 채널은 같은 출처의 창끼리만 닿고, 상태는 늘 전체를 보낸다. 타이머와 채널은 여기에만 있다.
import { channelName, parseMessage, serializeMessage } from './link.wire.ts';
import { Bye, CommandMessage, Hello, StageGone, StateMessage, TraceMessage } from './message.model.ts';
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

// 채널에서 쓰는 면만 적는다. 실제 BroadcastChannel 이 그대로 들어가고, 시험은 이 모양의 가짜를 쓴다.
export type ChannelEvent = { readonly data: unknown };
export type Channel = {
	postMessage(message: unknown): void;
	close(): void;
	addEventListener(type: 'message', listener: (e: ChannelEvent) => void): void;
};
export type OpenChannel = (name: string) => Channel;

/**
 * 발표 화면 쪽 운반의 손잡이. announce 와 leave 는 붙은 발표자 보기가 없을 때만 상태 하나, 떠남 알림 하나를 채널에 보낸다(있으면 붙은
 * 끝이 보낸다). stop 은 박동을 멈추고 채널을 닫는다
 */
export type StageBroadcast = { announce(m: StateMessage): void; leave(m: StageGone): void; stop(): void };

/**
 * 발표 화면 쪽. 처음 보는 발표자 보기가 살아 있다고 알리거나 명령을 보내면 link 를 부른다. 그 발표자 보기가 떠난다고 알리거나 quietMs 동안
 * 아무것도 보내지 않으면 잊고, 모두 잊으면 unlink 를 부른다. 한 채널에 붙은 발표자 보기 모두가 같은 상태를 받는다.
 */
export function acceptBroadcast(open: OpenChannel, token: SessionToken, on: StageListener, t: Partial<Timing> = {}): StageBroadcast {
	const timing = { ...LINK_TIMING, ...t };
	const channel = open(channelName(token));
	// 붙은 발표자 보기의 창 id 와, 그 창에게서 아무것도 오지 않은 박동의 수
	const presenters = new Map<string, number>();
	let timer: ReturnType<typeof setInterval> | null = null;
	let closed = false;

	const end: StageEnd = {
		send(m) {
			if (!closed && presenters.size > 0) channel.postMessage(serializeMessage(m));
		}
	};

	const forget = (win: string): void => {
		if (!presenters.delete(win)) return;
		on.left?.(win);
		if (presenters.size > 0) return;
		if (timer !== null) clearInterval(timer);
		timer = null;
		on.unlink(end);
	};

	const tick = (): void => {
		for (const [win, silent] of [...presenters]) {
			if ((silent + 1) * timing.heartbeatMs > timing.quietMs) forget(win);
			else presenters.set(win, silent + 1);
		}
		if (presenters.size === 0) return;
		const beat = on.beat();
		if (beat !== null) end.send(beat);
	};

	// 그 창이 살아 있다고 센다. 처음 보는 창이면 붙이고 link 를 부른다
	const alive = (win: string): void => {
		const known = presenters.has(win);
		presenters.set(win, 0);
		if (known) return;
		timer ??= setInterval(tick, timing.heartbeatMs);
		on.link(end);
	};

	channel.addEventListener('message', (e) => {
		if (closed) return;
		const m = parseMessage(e.data);
		if (m instanceof Hello) {
			alive(m.win.value);
			return;
		}
		if (m instanceof Bye) {
			forget(m.win.value);
			return;
		}
		if (m instanceof TraceMessage && m.win && presenters.has(m.win.value)) on.trace?.(m);
		if (m instanceof CommandMessage) {
			// 다시 불러온 발표 화면의 첫 상태(announce)로 이은 발표자 보기는 다음 알림 전에 명령부터 보낼 수 있다. 명령을 보낸 창도
			// 살아 있는 창으로 붙여, 처리한 뒤의 상태와 떠남 알림이 그 창에 닿게 한다
			alive(m.command.win.value);
			on.message(m);
		}
		// 다른 창이 보낸 상태(같은 토큰의 발표 화면이 또 있을 때)는 듣지 않는다
	});

	return {
		// 다시 불러온 발표 화면의 첫 상태. 앞 문서와 이어져 있던 발표자 보기가 다음 알림을 기다리지 않고 새 문서에 붙는다
		announce(m) {
			if (!closed && presenters.size === 0) channel.postMessage(serializeMessage(m));
		},
		// 떠남 알림. 붙은 창이 있으면 그 끝(end)이 이미 보냈다. 첫 상태(announce)로만 이은 발표자 보기가 아직 살아 있다고 알리기 전에
		// 떠나도 그 창이 박동을 기다리지 않고 끊긴 것을 알게 채널에 한 번 보낸다
		leave(m) {
			if (!closed && presenters.size === 0) channel.postMessage(serializeMessage(m));
		},
		stop() {
			closed = true;
			if (timer !== null) clearInterval(timer);
			timer = null;
			presenters.clear();
			channel.close();
		}
	};
}

/**
 * 발표자 보기 쪽. 곧바로, 그 뒤 heartbeatMs 마다 살아 있다고 알린다. 첫 상태를 받으면 open, quietMs 동안 상태가 없거나 이어진 발표
 * 화면이 떠난다고 알리면 lost 를 부른다. 끊긴 동안에도 알림은 이어지므로 발표 화면이 다시 뜨면 저절로 다시 잇는다.
 */
export function connectBroadcast(open: OpenChannel, token: SessionToken, me: WindowId, on: PresenterListener, t: Partial<Timing> = {}): PresenterTransport {
	const timing = { ...LINK_TIMING, ...t };
	const channel = open(channelName(token));
	let link: { end: PresenterEnd; kill(): void } | null = null;
	// 이어진 발표 화면의 재시작 번호. 마지막으로 받은 상태의 것이다
	let restart: RestartId | null = null;
	let quiet: ReturnType<typeof setTimeout> | null = null;
	let stopped = false;

	const clearQuiet = (): void => {
		if (quiet !== null) clearTimeout(quiet);
		quiet = null;
	};

	const drop = (): void => {
		clearQuiet();
		link?.kill();
		link = null;
	};

	const armQuiet = (): void => {
		clearQuiet();
		quiet = setTimeout(() => {
			quiet = null;
			if (link === null) return;
			bye();
			drop();
			on.lost();
		}, timing.quietMs);
	};

	channel.addEventListener('message', (e) => {
		if (stopped) return;
		const m = parseMessage(e.data);
		// 같은 토큰의 다른 발표 화면이 떠난 것은 이 연결과 상관없다
		if (m instanceof StageGone) {
			if (link === null || restart === null || !restart.equals(m.restart)) return;
			drop();
			on.lost();
			return;
		}
		// 다른 발표자 보기의 알림과 명령은 듣지 않는다
		if (m instanceof TraceMessage && !m.win && link) on.trace?.(m);
		if (!(m instanceof StateMessage)) return;
		// 처음 보는 재시작 번호면 그 발표 화면은 아직 이 창을 모른다(다시 불러온 화면의 첫 상태). 다음 박동을 기다리지 않고 알린다
		const fresh = restart === null || !restart.equals(m.state.restart);
		restart = m.state.restart;
		if (link === null) {
			let alive = true;
			const end: PresenterEnd = {
				send(msg) {
					if (alive && !stopped) channel.postMessage(serializeMessage(msg));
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
			// 끊긴 뒤 다시 이었으면 그 화면이 이 창을 잊었을 수 있다
			hello();
			return;
		}
		armQuiet();
		on.message(m);
		// 앞 화면의 떠남 알림을 놓쳐 연결이 남은 채 새 화면의 상태를 받은 때다
		if (fresh) hello();
	});

	const hello = (): void => {
		if (!stopped) channel.postMessage(serializeMessage(new Hello(me)));
	};
	const bye = (): void => channel.postMessage(serializeMessage(new Bye(me)));

	hello();
	const beat = setInterval(hello, timing.heartbeatMs);
	return {
		leave() {
			if (stopped) return;
			bye();
			const had = link !== null;
			drop();
			if (had) on.lost();
		},
		stop() {
			if (stopped) return;
			bye();
			stopped = true;
			clearInterval(beat);
			drop();
			channel.close();
		}
	};
}

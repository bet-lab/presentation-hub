// 두 창이 주고받는 메시지의 모양. 운반(MessageChannel)과 무관하다.
export type PresenterState = {
	restart: string;
	rev: number;
	at: number;
	// 지금은 앱이 이 상태를 보낸 시각이다(발표 화면의 Date.now(), ms). 박동이 같은 상태를 다시 보낼 때는 바뀌지 않는다.
	// 받는 쪽은 아직 읽지 않는다. 설계 9.1절의 기준 시각(장면의 시각)은 4단계가 따로 더한다.
	time: number;
	elapsedMs: number;
	total: number;
};

export type Command = { win: string; seq: number; restart: string } & (
	| { kind: 'next' }
	| { kind: 'prev' }
	| { kind: 'goto'; at: number }
	| { kind: 'resetClock' }
);

export type LinkMessage = { t: 'ack' } | { t: 'state'; state: PresenterState } | { t: 'cmd'; cmd: Command };

// event.ports[0] 와 함께 온다
export type OpenerOffer = { ph: 'presenter-link'; v: 1; token: string };

export type LinkTiming = { heartbeatMs: number; quietMs: number; retryMs: number };
export const LINK_TIMING: LinkTiming = { heartbeatMs: 1000, quietMs: 3000, retryMs: 1000 };

function isRecord(x: unknown): x is Record<string, unknown> {
	return typeof x === 'object' && x !== null;
}

export function isOpenerOffer(data: unknown, token: string): data is OpenerOffer {
	return isRecord(data) && data.ph === 'presenter-link' && data.v === 1 && data.token === token;
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function isState(x: unknown): x is PresenterState {
	return (
		isRecord(x) &&
		typeof x.restart === 'string' &&
		num(x.rev) &&
		num(x.at) &&
		num(x.time) &&
		num(x.elapsedMs) &&
		num(x.total)
	);
}

function isCommand(x: unknown): x is Command {
	if (!isRecord(x) || typeof x.win !== 'string' || !num(x.seq) || typeof x.restart !== 'string') return false;
	switch (x.kind) {
		case 'next':
		case 'prev':
		case 'resetClock':
			return true;
		case 'goto':
			return num(x.at);
		default:
			return false;
	}
}

export function isLinkMessage(data: unknown): data is LinkMessage {
	if (!isRecord(data)) return false;
	if (data.t === 'ack') return true;
	if (data.t === 'state') return isState(data.state);
	if (data.t === 'cmd') return isCommand(data.cmd);
	return false;
}

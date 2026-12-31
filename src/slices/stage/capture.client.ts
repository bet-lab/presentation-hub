import { DeckFileProblem, type PlayerFault } from './deck.model.ts';
import { issuesText } from './error-screen.client.ts';
import type { MissingValueJson } from './message.wire.ts';
import type { ObjectStage } from './object.client.ts';
import { SETTLE_TIMEOUT_MS } from './ready.client.ts';
import { SettleFailed, type SettleTimedOut } from './ready.model.ts';

// 캡처 창구. 문서의 창에 두는 window.__deck 이고, 캡처(화면을 찍는 쪽)와 시험이 같은 창구로 덱을 몬다. 세 모드 모두에 둔다.
// - stops(): 연 덱의 정지 자리 수. 연 덱이 없으면 0 이다. 자리 번호는 0 부터다.
// - seek(at): 그 자리의 기준 화면으로 건너뛴다(재생의 seek. 이동 번호가 오른다). 그 이동이 화면을 둔 뒤 끝난다. 준비됨은 기다리지
//   않는다(ready 가 기다린다).
// - ready(): 지금 이동의 준비됨을 기다린다. 그 이동이 닿으면 끝나고, 이미 닿았으면 바로 끝난다. 기다리는 사이 더 새 이동이 오면 그
//   이동을 이어 기다린다(앞 이동의 준비됨은 취소되어 답이 없다).
// - missing(): 지금 구간의 화면에서 걸지 못한 덧씌운 값. 다 걸었거나 연 덱이 없으면 비어 있다.
// 거절은 모두 Error 이고 name 이 까닭의 이름, message 가 한국어 글이다:
// - no-deck: 연 덱이 없다(아직 열지 않았다, load 가 덱을 내렸다, 플레이어를 닫았다). embed 문서에서 허브가 다른 deck 을 보내 덱을
//   갈아 끼워도 앞 덱을 내린 것이라, 그때 기다리던 seek·ready 는 이 이름으로 끝난다.
// - deck-rejected: 덱을 펴지 못했거나 재생과 어긋나 덱을 내렸다. message 는 그 까닭이다. 덱 파일에서 찾은 것이면 서버가 열지 못한
//   덱이든 플레이어가 펴지 못한 덱이든 같은 꼴(찾은 것마다 [규칙] 자리 말, 오류 화면의 차례)이다.
// - seek-out-of-range: at 이 0 이상의 정수가 아니거나 덱의 정지 자리 밖이다. 재생에 넣지 않는다.
// - seek-superseded: 그 seek 의 이동이 화면을 두기 전에 더 새 이동이 왔다.
// - ready-timeout: 그 이동의 준비됨이 15초 한도를 넘었다. 그린 화면은 그대로다.
// - ready-failed: 그 이동이 준비되지 못했다(장면이나 앞뒤 구간의 실패, 불러오지 못함). message 는 그 까닭이다. seek 도 그 이동이
//   화면을 두지 못하고 실패하면 이것으로 거절한다: 지금 구간을 불러오지 못했다, 그 장면의 mount 나 update 가 던졌다. 숨겨 띄운
//   앞뒤 구간만 실패했으면 seek 는 끝나고 ready 가 그 실패를 받는다.
// 덱과 이동에 생긴 일은 재생 구동(deck-player.client.ts)이 DeckWatch 로 알린다.

/** 문서의 창에 두는 캡처 창구(window.__deck) */
export type DeckWindow = {
	stops(): number;
	seek(at: number): Promise<void>;
	ready(): Promise<void>;
	missing(): readonly MissingValueJson[];
};

/** 재생 구동이 지금 덱과 그 이동에 생긴 일을 알리는 곳. 알림은 늘 지금 덱과 가장 새 이동의 것이다 */
export type DeckWatch = {
	/** 창이나 요청 목록의 크기가 바뀌어 무대를 다시 놓았다 */
	fitted?(): void;
	/** 덱을 열었다. 곧 첫 이동이 시작한다 */
	opened(): void;
	/** 발표 화면만 첫 그림에서 안내한다. 캡처와 편집기에는 그리지 않는다. */
	missingScenes?(slides: { number: number; scene: string }[]): void;
	/** 새 이동을 시작했다(앞 이동의 일은 그만뒀다). again 은 숨었던 문서가 다시 보여 같은 자리를 다시 그리는 것이다 */
	began(move: number, again: boolean): void;
	/** 그 이동이 화면을 두었다(지금 구간까지 프레임 하나를 다 그렸다). 이동마다 많아야 한 번이다 */
	placed(move: number): void;
	/** 청중이 보는 자리가 바뀌었다: 가는 자리의 그림이 나오기 시작했다(닿기 전이다) */
	appeared(): void;
	/** 가장 새 이동이 at 에 닿았다(허브에는 stop 으로 답한다) */
	arrived(at: number, stage?: ObjectStage | null): void;
	/** 가장 새 이동이 at 에서 준비되지 못했다(허브에는 stop-failed 로 답한다) */
	failed(at: number, outcome: SettleTimedOut | SettleFailed): void;
	/**
	 * 덱을 펴지 못했거나 재생과 어긋나 덱을 내렸다(허브에는 deck-rejected 로 답한다). 덱 파일의 문제인지 무대의 문제인지를 까닭의
	 * 꼴로 가른다
	 */
	rejected(cause: DeckFileProblem | PlayerFault): void;
	/** 덱을 내렸다(load 가 왔다, 읽지 못한 메시지가 왔다, 닫았다) */
	forgotten(): void;
};

export type CaptureOptions = {
	/** 연 덱의 정지 자리 수. 없으면 0 */
	stops(): number;
	/** 덱 안의 자리 at 으로 건너뛰게 한다. 재생에 넣었으면 true 다 */
	seek(at: number): boolean;
	/** 지금 구간의 화면에서 걸지 못한 덧씌운 값 */
	missing(): readonly MissingValueJson[];
};

type Waiter = { resolve(): void; reject(error: Error): void };

/** name 이 까닭의 이름인 오류. 문서 밖(Playwright)으로 나가도 이름과 글이 남는다 */
const failure = (name: string, message: string): Error => {
	const error = new Error(message);
	error.name = name;
	return error;
};

const NO_DECK = '연 덱이 없다';

/**
 * deck-rejected 의 글. 덱 파일에서 찾은 것이 있으면 찾은 길(서버가 덱을 열지 못했다, 펴는 함수가 거절했다)과 상관없이 같은 꼴로
 * 잇는다. 찾은 것이 없으면(정지 자리가 하나도 없는 덱, 무대의 문제) 그 까닭 한 줄이다
 */
const rejectionText = (cause: DeckFileProblem | PlayerFault): string =>
	cause instanceof DeckFileProblem && cause.issues.length > 0 ? issuesText(cause.issues) : cause.detail.text;

export function createCaptureWindow(o: CaptureOptions): { window: DeckWindow; watch: DeckWatch } {
	/** 덱이 없는 까닭. 덱이 있으면 null 이다 */
	let none: Error | null = failure('no-deck', NO_DECK);
	/** 가장 새 이동 번호 */
	let move = 0;
	/** 가장 새 이동이 화면을 두었다 */
	let placed = false;
	/** 가장 새 이동의 끝: 아직(null), 닿았다(true), 준비되지 못했다(그 오류) */
	let ended: true | Error | null = null;
	/** ready 를 기다리는 쪽. 더 새 이동이 와도 남아 그 이동의 끝을 받는다 */
	let waiting: Waiter[] = [];
	/** 화면을 두기를 기다리는 seek 와 그 이동 번호 */
	let seeking: (Waiter & { readonly move: number }) | null = null;

	const settle = (end: true | Error): void => {
		const waiters = waiting;
		waiting = [];
		for (const waiter of waiters) {
			if (end === true) waiter.resolve();
			else waiter.reject(end);
		}
	};

	const endSeek = (error: Error | null): void => {
		const sought = seeking;
		if (sought === null) return;
		seeking = null;
		if (error === null) sought.resolve();
		else sought.reject(error);
	};

	const dropped = (why: Error): void => {
		none = why;
		ended = null;
		placed = false;
		endSeek(why);
		settle(why);
	};

	return {
		window: {
			stops: () => o.stops(),
			seek: (at) =>
				new Promise<void>((resolve, reject) => {
					if (none !== null) {
						reject(none);
						return;
					}
					const total = o.stops();
					if (!Number.isSafeInteger(at) || at < 0 || at >= total) {
						reject(failure('seek-out-of-range', `자리 ${String(at)} 은 이 덱의 정지 자리(0–${total - 1}) 밖이다`));
						return;
					}
					const before = move;
					// 재생에 넣으면 그 차례 안에 새 이동이 시작한다(began). 기다릴 것이 없으면 화면도 그 차례 안에 놓인다
					const fed = o.seek(at);
					// 그 차례 안에 재생과 어긋나 덱을 내렸으면(이동을 시작하기 전이든 뒤든) 그 까닭으로 거절한다
					if (none !== null) {
						reject(none);
						return;
					}
					if (!fed || move === before) {
						reject(failure('seek-out-of-range', `자리 ${at} 으로 건너뛰지 못했다`));
						return;
					}
					if (placed) resolve();
					else if (ended instanceof Error) reject(ended);
					else seeking = { move, resolve, reject };
				}),
			ready: () =>
				new Promise<void>((resolve, reject) => {
					if (none !== null) reject(none);
					else if (ended === true) resolve();
					else if (ended !== null) reject(ended);
					else waiting.push({ resolve, reject });
				}),
			missing: () => (none === null ? o.missing() : [])
		},
		watch: {
			opened: () => {
				none = null;
				ended = null;
				placed = false;
			},
			began: (number) => {
				move = number;
				ended = null;
				placed = false;
				if (seeking !== null) endSeek(failure('seek-superseded', '화면을 두기 전에 더 새 이동이 왔다'));
			},
			placed: (number) => {
				if (number !== move) return;
				placed = true;
				if (seeking?.move === number) endSeek(null);
			},
			appeared: () => {},
			arrived: () => {
				ended = true;
				endSeek(null);
				settle(true);
			},
			failed: (_at, outcome) => {
				const error = outcome instanceof SettleFailed
					? failure('ready-failed', outcome.captureDetail.text)
					: failure('ready-timeout', `${SETTLE_TIMEOUT_MS / 1000}초 안에 준비되지 않았다(${outcome.waiting.text})`);
				const detail = outcome instanceof SettleFailed ? outcome.captureDetail : outcome.waiting;
				if (detail.segmentId !== undefined) Object.assign(error, { segmentId: detail.segmentId });
				ended = error;
				// 화면을 두지 못하고 끝난 이동의 seek 는 그 까닭으로 거절한다
				endSeek(error);
				settle(error);
			},
			rejected: (cause) => dropped(failure('deck-rejected', rejectionText(cause))),
			forgotten: () => dropped(failure('no-deck', NO_DECK))
		}
	};
}

/** 캡처 창구를 창의 __deck 에 둔다 */
export function installDeckWindow(win: object, deck: DeckWindow): void {
	Object.defineProperty(win, '__deck', { value: deck, configurable: true, enumerable: true, writable: false });
}

// 플레이어를 넣은 화면이 플레이어와 주고받는 일. deck·key·theme 을 보내고, 지금 덱의 답만 읽어 지금 자리·거절·알림·실패로 적는다.
// key·theme 의 답도 지금 덱의 seq 로 오므로 seq 로는 그 deck 의 답인지만 가린다. 같은 seq 의 stop 이 여럿이면 마지막 것이 지금 자리다.
// 그만두어진 key(빠르게 이어 누른 앞 키)는 답이 없다.
// 보내는 것은 화면의 글을 지우지 않는다. 실패는 deck 을 보낼 때와 새 stop 이 올 때 지운다. 알림은 보낸 동작의 첫 알림이 오면 그것으로
// 바꾸고, 알림 없이 그 동작의 끝 답(stop·stop-failed·deck-rejected)이 오면 걷는다. 그래서 방향키 한 번에 아직 맞는 알림이 사라지지
// 않고 같은 알림이 쌓이지도 않는다. 덱이 거절됐거나 없는 동안(clear 뒤)은 key·theme 을 보내지 않는다(플레이어는 덱이 없으면 답 없이
// 버린다). 화면은 그리는 중(대기), 그린 자리, 거절, 그리지 못함 넷 가운데 하나를 보인다.
import {
	deckMessage,
	readEmbedReply,
	themeMessage,
	type EmbedGenerationJson,
	type DeckFileJson,
	type KeyMessageJson
} from './embed.wire.ts';

export type EmbedNotice = { kind: 'theme-unavailable' | 'font-unavailable'; text: string };

/**
 * 화면에 적는 것. at 은 마지막 stop 의 정지 자리(0부터), 아직 없으면 null 이다. rejected 는 플레이어가 지금 덱을 거절했다는 것이다
 * (까닭은 failure 에 있다). 그리는 중인지는 drawing 이 가린다
 */
export type EmbedView = { at: number | null; rejected: boolean; notices: EmbedNotice[]; failure: string | null };

/**
 * 그리는 중(대기): 그린 자리도 거절도 실패도 없다. 첫 deck 의 첫 자리를 그리지 못했으면(stop-failed, 자리 없음) 플레이어는 이미
 * 그리기를 멈췄으므로 그리는 중이 아니다
 */
export function drawing(view: EmbedView): boolean {
	return view.at === null && !view.rejected && view.failure === null;
}

export type EmbedPlayer = {
	readonly view: EmbedView;
	/** 덱을 새 번호로 보내 정지 자리 at 을 그리게 한다 */
	deck(generation: EmbedGenerationJson, deck: DeckFileJson, at: number): void;
	key(message: KeyMessageJson): void;
	/** 덱의 테마를 바꾸게 한다. 보냈으면 참이다(덱이 없거나 거절된 동안은 보내지 않는다) */
	theme(theme: string): boolean;
	/**
	 * 덱이 없는 상태(그리는 중)로 돌린다. 서버가 덱을 열지 못했거나, 띄우려는 플레이어 문서가 아직 다 읽히지 않았을 때 부른다.
	 * 앞 덱의 답은 더 읽지 않고, 다음 deck 까지 key·theme 을 보내지 않는다
	 */
	clear(): void;
	/** 플레이어 문서가 보낸 메시지 하나 */
	receive(data: unknown): void;
};

export function createEmbedPlayer(o: { post(message: unknown): void }): EmbedPlayer {
	let seq = 0;
	// 지금 덱이 key·theme 을 받는다(보낸 deck 이 거절되지 않았다)
	let accepting = false;
	// 마지막으로 보낸 동작의 알림이 아직 하나도 오지 않았다
	let fresh = false;
	const view = $state<EmbedView>({ at: null, rejected: false, notices: [], failure: null });

	const send = (message: unknown): void => {
		fresh = true;
		o.post(message);
	};
	const notice = (next: EmbedNotice): void => {
		if (fresh) {
			fresh = false;
			view.notices = [next];
		} else if (!view.notices.some((n) => n.kind === next.kind && n.text === next.text)) {
			view.notices.push(next);
		}
	};
	// 보낸 동작이 끝났다. 그 동작의 알림이 없었으면 앞 동작의 알림을 걷는다
	const settle = (): void => {
		if (fresh) view.notices = [];
		fresh = false;
	};

	return {
		view,
		deck: (generation, deck, at) => {
			seq += 1;
			accepting = true;
			view.at = null;
			view.rejected = false;
			view.failure = null;
			send(deckMessage(seq, generation, deck, at));
		},
		key: (message) => {
			if (accepting) send(message);
		},
		theme: (theme) => {
			if (!accepting) return false;
			send(themeMessage(theme));
			return true;
		},
		clear: () => {
			seq += 1;
			accepting = false;
			fresh = false;
			view.at = null;
			view.rejected = false;
			view.notices = [];
			view.failure = null;
		},
		receive: (data) => {
			const reply = readEmbedReply(data);
			if (reply === null || reply.seq !== seq) return;
			if (reply.type === 'stop') {
				view.at = reply.at;
				view.failure = null;
				settle();
			} else if (reply.type === 'theme-unavailable') {
				notice({ kind: reply.type, text: `테마 ${reply.theme} 를 걸지 못해 기본 테마로 그린다` });
			} else if (reply.type === 'font-unavailable') {
				notice({ kind: reply.type, text: `테마 ${reply.theme} 의 글꼴 파일 ${reply.fonts.length}개를 받지 못해 다음 글꼴로 그린다` });
			} else if (reply.type === 'stop-failed') {
				view.failure = `정지 자리 ${reply.at + 1} 을 그리지 못했다. ${reply.message}`;
				settle();
			} else if (reply.type === 'deck-rejected') {
				// 플레이어가 지금 덱을 없앴다. 다음 deck 까지 key·theme 을 보내지 않는다
				accepting = false;
				view.at = null;
				view.rejected = true;
				view.failure = `덱을 그리지 못했다. ${reply.message}`;
				settle();
			} else {
				const unreachable: never = reply;
				return unreachable;
			}
		}
	};
}

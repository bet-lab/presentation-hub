// 플레이어를 넣은 화면이 플레이어와 주고받는 일. deck·key·theme 을 보내고, 지금 덱의 답만 읽어 지금 자리·알림·실패로 적는다.
// key·theme 의 답도 지금 덱의 seq 로 오므로 seq 로는 그 deck 의 답인지만 가린다. 같은 seq 의 stop 이 여럿이면 마지막 것이 지금 자리다.
// 그만두어진 key(빠르게 이어 누른 앞 키)는 답이 없다.
import {
	deckMessage,
	readEmbedReply,
	themeMessage,
	type EmbedGenerationJson,
	type DeckFileJson,
	type KeyMessageJson
} from './embed.wire.ts';

export type EmbedNotice = { kind: 'theme-unavailable' | 'font-unavailable'; text: string };

/** 화면에 적는 것. at 은 마지막 stop 의 정지 자리(0부터), 아직 없으면 null 이다 */
export type EmbedView = { at: number | null; notices: EmbedNotice[]; failure: string | null };

export type EmbedPlayer = {
	readonly view: EmbedView;
	/** 덱을 새 번호로 보내 정지 자리 at 을 그리게 한다 */
	deck(generation: EmbedGenerationJson, deck: DeckFileJson, at: number): void;
	key(message: KeyMessageJson): void;
	theme(theme: string): void;
	/** 플레이어 문서가 보낸 메시지 하나 */
	receive(data: unknown): void;
};

export function createEmbedPlayer(o: { post(message: unknown): void }): EmbedPlayer {
	let seq = 0;
	const view = $state<EmbedView>({ at: null, notices: [], failure: null });

	// 새로 보내는 메시지는 앞 동작의 알림과 실패를 지운다. 그 메시지의 답이 다시 적는다
	const send = (message: unknown): void => {
		view.notices = [];
		view.failure = null;
		o.post(message);
	};

	return {
		view,
		deck: (generation, deck, at) => {
			seq += 1;
			view.at = null;
			send(deckMessage(seq, generation, deck, at));
		},
		key: (message) => send(message),
		theme: (theme) => send(themeMessage(theme)),
		receive: (data) => {
			const reply = readEmbedReply(data);
			if (reply === null || reply.seq !== seq) return;
			if (reply.type === 'stop') {
				view.at = reply.at;
			} else if (reply.type === 'theme-unavailable') {
				view.notices.push({ kind: reply.type, text: `테마 ${reply.theme} 를 걸지 못해 기본 테마로 그린다` });
			} else if (reply.type === 'font-unavailable') {
				view.notices.push({
					kind: reply.type,
					text: `테마 ${reply.theme} 의 글꼴 파일 ${reply.fonts.length}개를 받지 못해 다음 글꼴로 그린다`
				});
			} else if (reply.type === 'stop-failed') {
				view.failure = `정지 자리 ${reply.at + 1} 을 그리지 못했다. ${reply.message}`;
			} else if (reply.type === 'deck-rejected') {
				// 플레이어가 지금 덱을 없앴다
				view.at = null;
				view.failure = `덱을 그리지 못했다. ${reply.message}`;
			} else {
				const unreachable: never = reply;
				return unreachable;
			}
		}
	};
}

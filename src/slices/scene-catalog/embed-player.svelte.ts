// 플레이어를 넣은 화면이 플레이어와 주고받는 일. deck·key·theme 을 보내고, 지금 덱의 답만 읽어 지금 자리·거절·알림·실패로 적는다.
// key·theme 의 답도 지금 덱의 seq 로 오므로 seq 로는 그 deck 의 답인지만 가린다. 같은 seq 의 stop 이 여럿이면 마지막 것이 지금 자리다.
// 그만두어진 key(빠르게 이어 누른 앞 키)는 답이 없다.
// 보내는 것은 화면의 글을 지우지 않는다. 실패는 deck 을 보낼 때와 새 stop 이 올 때 지운다. 알림은 끝 답(stop·stop-failed·
// deck-rejected)마다 바꾼다: 플레이어는 끝 답(stop·stop-failed)마다 그 바로 앞에 그때 유효한 알림을 모두 보내므로, 끝 답과 끝 답
// 사이에 받은 알림을 모았다가 끝 답이 올 때 화면의 알림을 그 모음으로 바꾼다(빈 모음이면 비운다). 무엇을 보냈는지와 무관해서, 앞
// 동작의 답을 받기 전에 다음 동작을 보내도 어긋나지 않고, 답 없는 키나 자동 진행에도 맞는 알림이 남으며, 같은 알림이 쌓이지 않는다.
// 덱이 거절됐거나 없는 동안(clear 뒤)은 key·theme 을 보내지 않는다(플레이어는 덱이 없으면 답 없이 버린다).
// 화면은 그리는 중(대기), 그린 자리, 거절, 준비 실패 넷 가운데 하나를 보인다. 준비 실패(stop-failed)는 그 자리의 준비됨이 실패했다는
// 것이고, 화면은 그 자리로 그려져 있을 수 있다(숨겨 미리 띄운 앞뒤 구간의 실패, 그린 뒤의 시간 넘김). 지금 자리(at)는 stop 에서만
// 옮긴다(마지막으로 준비된 자리).
import {
	deckMessage,
	readEmbedReply,
	themeMessage,
	type EmbedGenerationJson,
	type DeckFileJson,
	type KeyMessageJson,
	type TransitionJson
} from './embed.wire.ts';

export type EmbedNotice = { kind: 'theme-unavailable' | 'font-unavailable'; text: string };

/**
 * 화면에 적는 것. at 은 마지막 stop 의 정지 자리(0부터), 아직 없으면 null 이다. rejected 는 플레이어가 지금 덱을 거절했다는 것이다
 * (까닭은 failure 에 있다). 그리는 중인지는 drawing 이 가린다
 */
export type EmbedView = { at: number | null; rejected: boolean; notices: EmbedNotice[]; failure: string | null };

/**
 * 그리는 중(대기): 그린 자리도 거절도 실패도 없다. 첫 deck 의 첫 자리의 준비됨이 실패했으면(stop-failed, 자리 없음) 플레이어는 이미
 * 답했으므로 그리는 중이 아니다
 */
export function drawing(view: EmbedView): boolean {
	return view.at === null && !view.rejected && view.failure === null;
}

export type EmbedPlayer = {
	readonly view: EmbedView;
	/** 지금 덱의 마지막 전환 판정이다. 자리나 알림을 바꾸지 않는다. */
	readonly transition: TransitionJson | null;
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
	let transition = $state.raw<TransitionJson | null>(null);
	// 지금 덱이 key·theme 을 받는다(보낸 deck 이 거절되지 않았다)
	let accepting = false;
	// 마지막 끝 답 뒤에 받은 알림. 다음 끝 답이 올 때 화면의 알림이 된다
	let gathered: EmbedNotice[] = [];
	const view = $state<EmbedView>({ at: null, rejected: false, notices: [], failure: null });

	const notice = (next: EmbedNotice): void => {
		if (!gathered.some((n) => n.kind === next.kind && n.text === next.text)) gathered.push(next);
	};
	// 끝 답이 왔다. 화면의 알림을 그 앞에 받은 알림들로 바꾼다(없었으면 비운다)
	const settle = (): void => {
		view.notices = gathered;
		gathered = [];
	};

	return {
		view,
		get transition() { return transition; },
		deck: (generation, deck, at) => {
			seq += 1;
			transition = null;
			accepting = true;
			gathered = [];
			view.at = null;
			view.rejected = false;
			view.failure = null;
			o.post(deckMessage(seq, generation, deck, at));
		},
		key: (message) => {
			if (accepting) o.post(message);
		},
		theme: (theme) => {
			if (!accepting) return false;
			o.post(themeMessage(theme));
			return true;
		},
		clear: () => {
			seq += 1;
			transition = null;
			accepting = false;
			gathered = [];
			view.at = null;
			view.rejected = false;
			view.notices = [];
			view.failure = null;
		},
		receive: (data) => {
			const reply = readEmbedReply(data);
			if (reply === null || reply.seq !== seq) return;
			if (reply.type === 'transition') {
				if (accepting && (transition === null || transition.move < reply.move)) transition = reply;
			} else if (reply.type === 'stop') {
				view.at = reply.at;
				view.failure = null;
				settle();
			} else if (reply.type === 'theme-unavailable') {
				notice({ kind: reply.type, text: `${reply.theme} 테마를 적용하지 못해 기본 테마로 그립니다.` });
			} else if (reply.type === 'font-unavailable') {
				notice({ kind: reply.type, text: `테마 ${reply.theme} 의 글꼴 파일 ${reply.fonts.length}개를 받지 못해 다음 글꼴로 그린다` });
			} else if (reply.type === 'stop-failed') {
				// 그 자리의 준비됨이 실패했다. 화면은 그려져 있을 수 있어 글이 그렸는지를 단정하지 않는다. 지금 자리는 옮기지 않는다
				view.failure = `${reply.at + 1}번째 화면을 준비하지 못했습니다. ${reply.message}`;
				settle();
			} else if (reply.type === 'deck-rejected') {
				transition = null;
				// 플레이어가 지금 덱을 없앴다. 다음 deck 까지 key·theme 을 보내지 않는다
				accepting = false;
				view.at = null;
				view.rejected = true;
				view.failure = `덱을 그리지 못했습니다. ${reply.message}`;
				settle();
			} else {
				const unreachable: never = reply;
				return unreachable;
			}
		}
	};
}

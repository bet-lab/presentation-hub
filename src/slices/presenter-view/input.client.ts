/** 라이브 발표자 보기만 덱별 입력 판을 지켜본다. 화면과 노트는 열었을 때의 문서에 그대로 둔다. */
import type { FrameAddress } from './boot.values.ts';
import { isDeckNotice, readDeckInput } from './input.wire.ts';

/**
 * 같은 출처의 라이브 카드와 짝인 최상위 발표자 문서에서만 구독한다.
 * 카드 주소의 input 은 문서를 만들 때의 판이다. 없으면 첫 정상 목록을 기준으로 삼는다. 저장하기 전의 덱으로 연 문서(copy)는 목록보다
 * 새것이므로, 그 덱이 저장된 것을 본 뒤부터 대조한다.
 * 돌려준 함수는 연결과 진행 중인 읽기를 모두 거둔다.
 */
export function watchDeckInput(win: Window, frame: FrameAddress, notify: (different: boolean) => void): () => void {
	const card = new URL(frame.href);
	const id = /^\/decks\/([a-z0-9]+(?:-[a-z0-9]+)*)\/card$/.exec(card.pathname)?.[1];
	if (win.top !== win || !id || card.origin !== win.location.origin || !['http:', 'https:'].includes(card.protocol)
		|| win.location.pathname !== `/decks/${id}/presenter` || typeof EventSource === 'undefined') return () => {};

	let opened = card.searchParams.get('input') || null;
	let saved = !card.searchParams.has('copy');
	let source: EventSource | null = null;
	let pending: AbortController | null = null;
	let again = false;

	/** 첫 판이 없으면 먼저 받은 요청으로 기준을 잡고 그 사이 들어온 알림을 한 번 더 확인한다. */
	const refresh = async (): Promise<void> => {
		if (opened === null && pending !== null) {
			again = true;
			return;
		}
		pending?.abort();
		const request = new AbortController();
		pending = request;
		try {
			const response = await win.fetch('/decks.json', { cache: 'no-store', signal: request.signal });
			if (!response.ok) return;
			const input = readDeckInput(await response.json(), id);
			if (request.signal.aborted || input === null) return;
			opened ??= input;
			saved ||= input === opened;
			if (saved) notify(input !== opened);
		} catch {
			// 끊겼거나 목록을 읽지 못했다. 발표를 계속하고 다음 알림이나 재접속 인사에서 다시 읽는다.
		} finally {
			if (pending === request) {
				pending = null;
				if (again) {
					again = false;
					void refresh();
				}
			}
		}
	};

	/** 처음 붙거나 다시 붙을 때 서버가 보내는 현재 판도 저장 알림과 똑같이 처리한다. */
	const connect = (): void => {
		if (source !== null) return;
		source = new EventSource('/events');
		source.addEventListener('decks', (event: MessageEvent<string>) => {
			if (source === event.currentTarget && isDeckNotice(event.data)) void refresh();
		});
	};

	/** 뒤로 가기로 돌아올 수도 있으므로 입력 기준과 현재 안내는 보존한다. */
	const disconnect = (): void => {
		source?.close();
		source = null;
		pending?.abort();
		pending = null;
		again = false;
	};

	connect();
	win.addEventListener('pagehide', disconnect);
	win.addEventListener('pageshow', connect);
	return () => {
		win.removeEventListener('pagehide', disconnect);
		win.removeEventListener('pageshow', connect);
		disconnect();
	};
}

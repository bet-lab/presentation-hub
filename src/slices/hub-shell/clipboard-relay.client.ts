/**
 * 허브의 화면이 클립보드를 바꾼 것을 창의 `hub-clipboard` 이벤트로 모아 같은 브라우저의 다른 탭과 주고받는다. 담은 것이 클립보드에
 * 남아 있어야 하는 일(그림의 저장을 기다리는 잘라내기)이 그 이벤트를 듣는다. 클립보드를 읽는 권한을 묻지 않으려고 바꾼 쪽이 알리며,
 * 담은 내용은 싣지 않는다. 알림은 늦게 닿을 수 있어 담기 시작하고 마친 시각(ms)을 detail의 `from`과 `to`로 함께 전한다. 허브 밖의 앱이 바꾼 것은 알 수 없다.
 */
const CHANGED = 'hub-clipboard';

/** 돌려준 함수가 그친다 */
export function relayClipboard(): () => void {
	const channel = new BroadcastChannel(CHANGED);
	const events = new AbortController();
	const { signal } = events;
	let relaying = false;
	channel.onmessage = ({ data }: MessageEvent<unknown>) => {
		relaying = true;
		try { window.dispatchEvent(new CustomEvent(CHANGED, { detail: data })); } finally { relaying = false; }
	};
	window.addEventListener(CHANGED, (event) => {
		if (!relaying && event instanceof CustomEvent) channel.postMessage(event.detail);
	}, { signal });
	/** 사용자가 글을 골라 브라우저의 복사나 잘라내기를 썼다. 고른 글이 없으면 클립보드는 그대로고, 직접 담는 처리기는 스스로 알린다 */
	const copied = (event: ClipboardEvent) => {
		const at = event.target;
		const field = (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) && at.selectionStart !== at.selectionEnd;
		if (!event.defaultPrevented && (field || window.getSelection()?.toString())) {
			const now = Date.now();
			window.dispatchEvent(new CustomEvent(CHANGED, { detail: { from: now, to: now } }));
		}
	};
	window.addEventListener('copy', copied, { signal });
	window.addEventListener('cut', copied, { signal });
	return () => {
		events.abort();
		channel.close();
	};
}

// 덱 카드의 iframe 에 초점이 머물지 않게 한다. iframe 은 tabindex="-1" 이라 키보드로는 들어가지 않고 포인터도 받지 않지만, 그 안의
// 플레이어 문서가 스스로 요소에 focus() 를 부르면(오류 화면이 그렇다) 초점이 문서째 iframe 으로 넘어간다(iframe 의 inert 도 막지
// 못한다). 그러면 허브 화면에 친 키가 그 문서로 간다. 그래서 iframe 의 문서가 초점을 받으면 허브 화면에서 마지막으로 초점을 가졌던
// 요소로 돌려준다(그런 요소가 없으면 iframe 에서 초점을 뺀다). 문서가 load 전에 이미 초점을 가져갔으면 load 때 돌려준다.
// 사용자가 초점을 놓아 초점이 문서 몸으로 가면 돌려줄 요소가 없는 것으로 본다. 그래야 그 뒤에 문서가 초점을 가져갔을 때 오래전에 초점을
// 가졌던 요소로 초점이 튀지 않는다.
// 다른 출처의 문서를 띄운 창에 듣기를 걸거나 걷다가 던져도 허브 문서 쪽의 듣기와 되돌리기는 이어진다.

/** frame 은 카드의 iframe, defer 는 초점 옮기기가 끝난 뒤로 일을 미룬다(브라우저에서는 queueMicrotask) */
export function keepFocusOut(frame: HTMLIFrameElement, defer: (run: () => void) => void): () => void {
	const doc = frame.ownerDocument;
	/** 초점을 돌려줄 수 있는 허브 화면의 요소다(iframe 과 문서 몸은 아니다) */
	const usable = (el: EventTarget | null): el is HTMLElement => el instanceof HTMLElement && el !== frame && el !== doc.body;
	/** 허브 화면에서 마지막으로 초점을 받은 요소 */
	let last: HTMLElement | null = usable(doc.activeElement) ? doc.activeElement : null;
	let inner: Window | null = null;
	let stopped = false;

	const noted = (event: FocusEvent): void => {
		if (usable(event.target)) last = event.target;
	};
	// 초점이 떠난 직후에는 어디로 가든 activeElement 가 문서 몸이다. 옮기기가 끝난 뒤에도 문서 몸이면(iframe 이나 다른 요소가 아니면)
	// 사용자가 초점을 놓은 것이다
	const released = (): void => {
		if (doc.activeElement === null || doc.activeElement === doc.body) last = null;
	};
	const left = (): void => defer(released);
	const giveBack = (): void => {
		if (stopped) return;
		if (last !== null && last.isConnected) last.focus({ preventScroll: true });
		// 돌려줄 요소가 없으면 허브의 창에 초점을 준다. 그러면 초점이 iframe 의 문서에서 허브 문서의 몸으로 온다.
		// iframe 의 blur() 는 Chrome 에서만 초점을 옮기고 WebKit 에서는 옮기지 않는다
		else doc.defaultView?.focus();
	};
	// focus 사건은 초점을 옮기는 도중에 온다. 옮기기가 끝난 뒤에 돌려주어야 브라우저가 키를 보내는 문서도 돌아온다
	const taken = (): void => defer(giveBack);
	// 다른 출처의 문서(브라우저의 연결 오류 문서 등)를 띄운 창은 듣기를 걸거나 걷으면 던진다. 그 창은 듣지 못하고 지나가며, 허브 문서
	// 쪽의 듣기와 되돌리기는 그대로 이어진다
	const unlisten = (): void => {
		try {
			inner?.removeEventListener('focus', taken, true);
		} catch {
			// 걷지 못한 창은 이미 다른 문서로 바뀌었다
		}
		inner = null;
	};
	const loaded = (): void => {
		unlisten();
		const next = frame.contentWindow;
		try {
			next?.addEventListener('focus', taken, true);
			inner = next;
		} catch {
			inner = null;
		}
		if (doc.activeElement === frame) giveBack();
	};

	doc.addEventListener('focusin', noted, true);
	doc.addEventListener('focusout', left, true);
	frame.addEventListener('load', loaded);
	return () => {
		stopped = true;
		doc.removeEventListener('focusin', noted, true);
		doc.removeEventListener('focusout', left, true);
		frame.removeEventListener('load', loaded);
		unlisten();
	};
}

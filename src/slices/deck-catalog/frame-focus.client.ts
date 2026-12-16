// 덱 카드의 iframe 에 초점이 머물지 않게 한다. iframe 은 tabindex="-1" 이라 키보드로는 들어가지 않고 포인터도 받지 않지만, 그 안의
// 플레이어 문서가 스스로 요소에 focus() 를 부르면(오류 화면이 그렇다) 초점이 문서째 iframe 으로 넘어간다(iframe 의 inert 도 막지
// 못한다). 그러면 허브 화면에 친 키가 그 문서로 간다. 그래서 iframe 의 문서가 초점을 받으면 허브 화면에서 마지막으로 초점을 가졌던
// 요소로 돌려준다(그런 요소가 없으면 iframe 에서 초점을 뺀다). 문서가 load 전에 이미 초점을 가져갔으면 load 때 돌려준다.

export function keepFocusOut(frame: HTMLIFrameElement): () => void {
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
	const giveBack = (): void => {
		if (stopped) return;
		if (last !== null && last.isConnected) last.focus({ preventScroll: true });
		else frame.blur();
	};
	// focus 사건은 초점을 옮기는 도중에 온다. 옮기기가 끝난 뒤에 돌려주어야 브라우저가 키를 보내는 문서도 돌아온다
	const taken = (): void => queueMicrotask(giveBack);
	const loaded = (): void => {
		inner?.removeEventListener('focus', taken, true);
		inner = frame.contentWindow;
		inner?.addEventListener('focus', taken, true);
		if (doc.activeElement === frame) giveBack();
	};

	doc.addEventListener('focusin', noted, true);
	frame.addEventListener('load', loaded);
	return () => {
		stopped = true;
		doc.removeEventListener('focusin', noted, true);
		frame.removeEventListener('load', loaded);
		inner?.removeEventListener('focus', taken, true);
		inner = null;
	};
}

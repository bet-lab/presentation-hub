// 발표자 보기의 키. 발표 화면과 같은 키로 넘긴다: 다음은 오른쪽·아래 방향키, PageDown, 스페이스, 이전은 왼쪽·위 방향키, PageUp 이다.
// Home 과 End 는 처음과 마지막 자리로 간다. 물리 키(code)로 읽으므로 한글 입력 상태에서도 같은 키다.
// 눌러 둔 채 되풀이되는 누름(repeat)과 놓기 전에 다시 온 누름은 버린다(클리커를 누른 채로 두어도 한 칸만 간다). Cmd 를 놓거나 창이
// 초점을 잃으면 누른 키의 기록을 비운다(macOS 는 Cmd 를 누른 동안 놓은 키의 keyup 을 보내지 않는다).
// Ctrl·Meta·Alt 가 붙은 누름은 브라우저의 단축키라 건드리지 않는다. 단추에 초점이 있을 때 스페이스와 엔터는 그 단추의 것이다.
// 방향키는 단추에 초점이 있어도 덱을 넘긴다(자리 띠의 단추를 누른 뒤에도 방향키로 이어 넘긴다).

export type ViewKeys = { next(): void; prev(): void; first(): void; last(): void };

const NEXT = new Set(['ArrowRight', 'ArrowDown', 'PageDown', 'Space']);
const PREV = new Set(['ArrowLeft', 'ArrowUp', 'PageUp']);
const CONTROL_KEYS = new Set(['Space', 'Enter', 'NumpadEnter']);
const OWN_KEYS = 'input, textarea, select, button, a[href], [contenteditable]:not([contenteditable="false"])';

const fromControl = (target: EventTarget | null): boolean => target instanceof Element && target.closest(OWN_KEYS) !== null;

const actionOf = (code: string, o: ViewKeys): (() => void) | null => {
	if (NEXT.has(code)) return o.next;
	if (PREV.has(code)) return o.prev;
	if (code === 'Home') return o.first;
	if (code === 'End') return o.last;
	return null;
};

/** 문서의 키를 듣기 시작한다. 돌려준 함수는 듣기를 그만둔다 */
export function listenViewKeys(doc: Document, o: ViewKeys): () => void {
	const held = new Set<string>();
	const down = (event: KeyboardEvent): void => {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (CONTROL_KEYS.has(event.code) && fromControl(event.target)) return;
		const action = actionOf(event.code, o);
		if (action === null) return;
		// 받는 키의 기본 동작(쪽 굴리기)은 되풀이되는 누름에서도 막는다
		event.preventDefault();
		if (event.repeat || held.has(event.code)) return;
		held.add(event.code);
		action();
	};
	const up = (event: KeyboardEvent): void => {
		if (event.key === 'Meta') held.clear();
		else held.delete(event.code);
	};
	const blur = (): void => held.clear();
	const view = doc.defaultView;
	doc.addEventListener('keydown', down);
	doc.addEventListener('keyup', up);
	view?.addEventListener('blur', blur);
	return () => {
		doc.removeEventListener('keydown', down);
		doc.removeEventListener('keyup', up);
		view?.removeEventListener('blur', blur);
	};
}

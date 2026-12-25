/** 발표 문서에서 마우스 왼쪽 단추를 누르면 다음으로 간다. 터치는 present-touch.client.ts 가 받는다. */
import type { DeckPlayer } from './deck-player.client.ts';
import { CONTROLS } from './present-touch.client.ts';

/** 누른 자리에서 이보다 멀리 떼면 끈 것이다(px) */
const DRAG_PX = 6;
/** 브라우저의 주석 도구가 켜져 있는 동안 html 에 붙는 속성(annotation.client.ts). 그동안의 누름은 고칠 물체를 고르는 것이다 */
const TOOL = 'data-t3code-annotation-tool';
/** 창이 초점을 얻고 이 안에 온 누름은 창을 앞으로 가져온 것이다(ms) */
const FOCUS_MS = 300;

/**
 * 장면이 쓰는 누름은 넘기지 않는다: 단추·링크·입력 칸·영상 조작에서 시작했거나, 장면이 기본 동작을 막았거나, 누를 수 있다는 커서(pointer)를
 * 건 곳이다. 주석 도구로 물체를 고르는 누름도 넘기지 않는다. 반환한 함수로 문서의 감시를 모두 거둔다.
 */
export function listenPresentClick(doc: Document, decks: Pick<DeckPlayer, 'next'>): () => void {
	const view = doc.defaultView;
	let start: PointerEvent | null = null;
	let focused = true;
	let focusedAt = -Infinity;
	const blur = (): void => {
		focused = false;
		start = null;
	};
	const focus = (event: Event): void => {
		focused = true;
		focusedAt = event.timeStamp;
	};
	const ofScene = (event: Event): boolean => {
		if (event.composedPath().some((node) => node instanceof Element && node.matches(CONTROLS))) return true;
		return event.target instanceof Element && view?.getComputedStyle(event.target).cursor === 'pointer';
	};
	const down = (event: PointerEvent): void => {
		start = null;
		if (doc.documentElement.hasAttribute(TOOL)) return;
		if (event.pointerType !== 'mouse' || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		if (!focused || event.timeStamp - focusedAt < FOCUS_MS) return;
		start = event;
	};
	const click = (event: MouseEvent): void => {
		const from = start;
		start = null;
		if (from === null || event.defaultPrevented || from.defaultPrevented || ofScene(event)) return;
		if (Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY) <= DRAG_PX) decks.next();
	};
	doc.addEventListener('pointerdown', down);
	doc.addEventListener('click', click);
	view?.addEventListener('blur', blur);
	view?.addEventListener('focus', focus);
	return () => {
		doc.removeEventListener('pointerdown', down);
		doc.removeEventListener('click', click);
		view?.removeEventListener('blur', blur);
		view?.removeEventListener('focus', focus);
	};
}

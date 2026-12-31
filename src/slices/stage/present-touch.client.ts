/**
 * 발표 문서에서 한 손가락을 뗄 때만 넘긴다. 마우스와 트랙패드 입력은 받지 않는다. 무대가 쓰는 폭의 오른쪽 3분의 1 을 누르면 다음, 왼쪽
 * 3분의 1 을 누르면 이전이다. 가운데를 누르면 넘기지 않고 middle 을 부른다(화면의 단추를 보인다). 쓸기는 어디서 시작해도 넘긴다.
 */
import type { DeckPlayer } from './deck-player.client.ts';

const CONTROLS = 'button, a[href], input, select, textarea, label, summary, video[controls], audio[controls], [contenteditable], [role="button"], [role="link"]:not([data-ph-link]), [role="slider"], .ph-request-dock, .ph-pointing, .ph-zoom-pick, .ph-drawing';
const TAP_RADIUS = 12;
const TAP_MS = 500;
const SWIPE_DISTANCE = 40;

// 그림이 무대를 거의 채우면 링크를 누르지 않고 넘길 수 있는 여백이 없다.
function fillsStage(link: Element): boolean {
	const stage = link.closest('.ph-stage')?.getBoundingClientRect();
	if (!stage || !stage.width || !stage.height) return false;
	const box = link.getBoundingClientRect();
	const width = Math.min(box.right, stage.right) - Math.max(box.left, stage.left);
	const height = Math.min(box.bottom, stage.bottom) - Math.max(box.top, stage.top);
	return width >= stage.width * 0.8 && height >= stage.height * 0.8;
}

/** 단추 등에서 시작한 동작과 확대·세로 이동은 브라우저에 맡긴다. 반환한 함수로 문서의 감시를 모두 거둔다. */
export function listenPresentTouch(doc: Document, decks: Pick<DeckPlayer, 'next' | 'prev'> & {
	middle(): void;
	/** 요소의 링크. 손가락이 작은 링크의 가장자리에 닿았으면(near) 넘김보다 먼저 받고, 막힌 동안(blocked)에는 링크가 없는 것으로 본다. */
	links?: { near(x: number, y: number): boolean; blocked(): boolean };
	/** 무대가 쓰는 폭(px). 옆에 탭이 열려 있으면 화면보다 좁다 */
	width(): number;
	/** 방금 뗀 손가락이 확대한 그림을 끌었다 */
	dragged(): boolean;
}): () => void {
	let start: TouchEvent | null = null;
	/** 여러 손가락이 닿거나 브라우저가 동작을 가져가면 남은 손가락도 무시한다. */
	const cancel = (): void => { start = null; };
	/** 장면이 먼저 처리한 터치는 넘김으로 쓰지 않는다. */
	const down = (event: TouchEvent): void => {
		cancel();
		if (event.touches.length !== 1 || event.defaultPrevented || (doc.defaultView?.visualViewport?.scale ?? 1) > 1) return;
		if (event.composedPath().some((node) => node instanceof Element && node.matches(CONTROLS))) return;
		start = event;
	};
	/** 끝점을 기준으로 탭과 가로 쓸기를 구분하고, 넘긴 자리에서 클릭이 다시 일어나지 않게 한다. */
	const up = (event: TouchEvent): void => {
		const first = start;
		cancel();
		if (!first || decks.dragged() || event.defaultPrevented || event.touches.length !== 0 || event.changedTouches.length !== 1) return;
		const from = first.touches[0];
		const to = event.changedTouches[0];
		if (from.identifier !== to.identifier) return;
		const dx = to.clientX - from.clientX;
		const dy = to.clientY - from.clientY;
		const tap = Math.hypot(dx, dy) <= TAP_RADIUS && event.timeStamp - first.timeStamp < TAP_MS;
		const link = first.target instanceof Element && !decks.links?.blocked() && first.target.closest('[data-ph-link]');
		const width = decks.width();
		const middle = from.clientX >= width / 3 && from.clientX < (width * 2) / 3;
		// 직접 누른 링크는 브라우저의 클릭 한 번만 받는다. 쓸거나 오래 눌렀으면 뒤따르는 클릭을 막는다.
		if (tap && link && (middle || !fillsStage(link))) return;
		const swipe = Math.abs(dx) >= SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.5;
		if (tap || swipe || link) event.preventDefault();
		if (!tap && !swipe) return;
		if (tap && !link && decks.links?.near(from.clientX, from.clientY)) return;
		if (tap && middle) decks.middle();
		else if (tap ? from.clientX >= width / 2 : dx < 0) decks.next();
		else decks.prev();
	};

	doc.addEventListener('touchstart', down, { passive: true });
	doc.addEventListener('touchend', up, { passive: false });
	doc.addEventListener('touchcancel', cancel);
	doc.defaultView?.addEventListener('blur', cancel);
	return () => {
		doc.removeEventListener('touchstart', down);
		doc.removeEventListener('touchend', up);
		doc.removeEventListener('touchcancel', cancel);
		doc.defaultView?.removeEventListener('blur', cancel);
	};
}

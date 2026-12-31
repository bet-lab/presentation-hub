/**
 * 손가락으로 끌어 쓰는 곳(펜, 확대한 그림, 분할선처럼 CSS 가 화면 밀기를 막은 자리)의 끌기를 브라우저의 쓸기로 세지 않게 한다. Chrome 은
 * 빠르게 끌고 떼면 화면이 밀리지 않는 자리에서도 관성이 돈다고 보고, 1초 안의 첫 누름을 누름(click)으로 만들지 않는다. 그러면 선을 긋자마자
 * 누른 단추가 듣지 않는다. 밀거나 확대할 수 있는 자리의 손짓은 그대로 브라우저의 것이다.
 */
export function ownTouchDrags(doc: Document): void {
	/** 지금 닿은 손가락이 화면 밀기를 막은 자리에서 시작했다 */
	let own = false;
	doc.addEventListener('touchstart', (event) => {
		own = event.composedPath().some((node) => node instanceof Element && ['none', 'pinch-zoom'].includes(getComputedStyle(node).getPropertyValue('touch-action')));
	}, { capture: true, passive: true });
	doc.addEventListener('touchmove', (event) => {
		if (own && event.touches.length === 1 && event.cancelable) event.preventDefault();
	}, { capture: true, passive: false });
}

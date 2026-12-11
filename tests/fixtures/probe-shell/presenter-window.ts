// 발표자 보기를 여는 window.open 의 기능 문자열을 정한다.
//
// 'popup' 을 넣어 탭이 아니라 따로 된 창을 청한다(HTML 의 "popup window is requested"). 기능 문자열이 비면 Safari 는
// 발표자 보기를 발표 화면과 같은 창의 새 탭으로 열고, 그러면 발표 화면 탭이 가려져(hidden) Safari 가 그 탭의 시계를 늦춘다.
// 창은 발표 화면 창 옆, 화면에 더 넓게 남은 쪽에 붙여 두어 두 창이 서로 가리지 않게 한다. 남은 폭이 MIN_W 보다 좁으면
// (발표 화면이 화면을 거의 다 차지하면) 겹치더라도 화면의 왼쪽 끝에 둔다. 발표하는 사람이 다른 화면으로 옮긴다.

export type Box = { x: number; y: number; w: number; h: number };

const SIZE = { w: 800, h: 600 };
const MIN_W = 480;

// opener 는 발표 화면 창(screenX·screenY·outerWidth·outerHeight), screen 은 그 창이 있는 화면의 쓸 수 있는 영역이다.
export function presenterFeatures(opener: Box, screen: Box): string {
	const right = screen.x + screen.w - (opener.x + opener.w);
	const left = opener.x - screen.x;
	const h = Math.min(SIZE.h, screen.h);
	let x: number;
	let w: number;
	if (Math.max(left, right) >= MIN_W) {
		w = Math.min(SIZE.w, Math.max(left, right));
		x = right >= left ? opener.x + opener.w : opener.x - w;
	} else {
		w = Math.min(MIN_W, screen.w);
		x = screen.x;
	}
	return `popup,left=${x},top=${screen.y},width=${w},height=${h}`;
}

// 지금 창과 화면에서 기능 문자열을 만든다
export function presenterFeaturesHere(): string {
	const s = screen as Screen & { availLeft?: number; availTop?: number };
	return presenterFeatures(
		{ x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight },
		{ x: s.availLeft ?? 0, y: s.availTop ?? 0, w: s.availWidth, h: s.availHeight }
	);
}

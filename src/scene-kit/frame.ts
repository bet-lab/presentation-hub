// 숨은 문서에서 프레임 대신 기다리는 시간(60Hz 의 한 프레임)
const HIDDEN_FRAME_MS = 16;

// 다음 프레임이 그려진 뒤 끝난다. 장면은 rAF 를 직접 부르지 못하므로 이것을 쓴다.
// rAF 콜백은 그리기 직전에 돌아서, 한 번 더 한 턴 미뤄야 그려진 뒤가 된다.
//
// 숨은 문서(뒤로 간 탭, 접힌 창)에서는 브라우저가 rAF 를 부르지 않는다. 그대로 기다리면 준비 신호가
// 끝나지 않으므로, 부를 때 문서가 숨어 있으면 짧게 기다렸다 끝내고, 기다리는 사이에 숨으면 그때 끝낸다.
export function nextFrame(): Promise<void> {
	return new Promise((resolve) => {
		if (document.visibilityState === 'hidden') {
			setTimeout(resolve, HIDDEN_FRAME_MS);
			return;
		}
		const onVisibility = (): void => {
			if (document.visibilityState !== 'hidden') return;
			document.removeEventListener('visibilitychange', onVisibility);
			cancelAnimationFrame(frame);
			resolve();
		};
		const frame = requestAnimationFrame(() => {
			document.removeEventListener('visibilitychange', onVisibility);
			setTimeout(resolve, 0);
		});
		document.addEventListener('visibilitychange', onVisibility);
	});
}

// 다음 프레임이 그려진 뒤 끝난다. 장면은 rAF 를 직접 부르지 못하므로 이것을 쓴다.
// rAF 콜백은 그리기 직전에 돌아서, 한 번 더 한 턴 미뤄야 그려진 뒤가 된다.
export function nextFrame(): Promise<void> {
	return new Promise((resolve) => {
		requestAnimationFrame(() => setTimeout(resolve, 0));
	});
}

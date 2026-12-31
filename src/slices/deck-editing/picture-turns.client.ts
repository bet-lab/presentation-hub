/** 한 칸에 새 그림을 잇달아 고를 때 나중 것만 남긴다. 속성의 칸과 무대가 저마다 자르기 창을 두므로 차례는 여기서 함께 센다. */

const turns = new Map<string, number>();
let shown: (() => void) | undefined;

/** 새 그림을 묻는 창을 띄운 동안 그 창을 닫는 법을 맡긴다 */
export function showSwap(close: () => void) {
	shown = close;
}

/** 새 그림을 묻고 있는 창을 닫는다. 나중 그림이 창 없이 들어가도 앞 그림의 창이 남지 않게 한다 */
export function closeSwap() {
	const close = shown;
	shown = undefined;
	close?.();
}

/** 창이 스스로 닫혔다 */
export function swapClosed(close: () => void) {
	if (shown === close) shown = undefined;
}

/** 그 칸의 그림을 고른 때에 부른다. 돌려준 함수는 그 뒤에 같은 칸의 그림을 다시 고르지 않았는지 답한다 */
export function takeTurn(at: string): () => boolean {
	const mine = (turns.get(at) ?? 0) + 1;
	turns.set(at, mine);
	closeSwap();
	return () => turns.get(at) === mine;
}

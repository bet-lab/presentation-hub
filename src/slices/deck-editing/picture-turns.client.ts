/**
 * 그림을 잇달아 고를 때 나중 것만 남기고, 자르기 창을 한 번에 하나만 둔다. 속성의 칸마다, 그리고 무대가 저마다 창을
 * 두므로 차례는 여기서 함께 센다.
 */

/** 그림을 고른 차례. latest 는 그 뒤에 같은 칸의 그림을 다시 고르지 않았는지 답한다 */
export type Turn = { readonly order: number; latest(): boolean };

/** 먼저 고른 그림이 늦게 읽혀, 그 뒤에 연 창에 자리를 내준 까닭 */
export const OUTRUN = '자르기 창에서 구도를 정하는 중이라 이 그림은 넣지 않았습니다. 다시 넣으세요.';

let count = 0;
const last = new Map<string, number>();
let asking: { order: number; close(): void } | undefined;

function dismiss() {
	const window = asking;
	asking = undefined;
	window?.close();
}

/** 그림을 고르거나 자르기 창을 연 때에 부른다. at 은 새 그림을 고른 칸의 자리다. 구도가 없는 칸은 차례로 넣어도 되므로 null 이다 */
export function takeTurn(at: string | null): Turn {
	const order = ++count;
	if (at === null) return { order, latest: () => true };
	last.set(at, order);
	dismiss();
	return { order, latest: () => last.get(at) === order };
}

/** 덱을 바꾸거나 창을 띄우기 직전에 부른다. 먼저 뜬 창은 닫고, 나중에 연 창이 떠 있으면 거짓이다 */
export function claim({ order }: Turn): boolean {
	if (asking && asking.order > order) return false;
	dismiss();
	return true;
}

/** 자르기 창을 띄웠다. 돌려준 함수는 창이 스스로 닫힐 때 부른다 */
export function ask({ order }: Turn, close: () => void): () => void {
	const mine = { order, close };
	asking = mine;
	return () => { if (asking === mine) asking = undefined; };
}

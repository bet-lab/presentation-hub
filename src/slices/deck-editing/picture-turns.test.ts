import { expect, it, vi } from 'vitest';
import { closeSwap, showSwap, swapClosed, takeTurn } from './picture-turns.client.ts';

it('같은 칸의 그림을 다시 고르면 앞의 차례는 끝나고, 다른 칸의 차례는 그대로다', () => {
	const first = takeTurn('/image'), other = takeTurn('/second');
	expect([first(), other()]).toEqual([true, true]);
	const last = takeTurn('/image');
	expect([first(), other(), last()]).toEqual([false, true, true]);
});

it('새 그림을 고르면 묻고 있던 창을 한 번 닫는다. 스스로 닫힌 창은 다시 닫지 않고, 나중에 뜬 창은 남긴다', () => {
	const early = vi.fn(), late = vi.fn();
	showSwap(early);
	takeTurn('/image');
	closeSwap();
	expect(early).toHaveBeenCalledOnce();
	showSwap(early);
	showSwap(late);
	swapClosed(early);
	closeSwap();
	expect(early).toHaveBeenCalledOnce();
	expect(late).toHaveBeenCalledOnce();
	showSwap(late);
	swapClosed(late);
	closeSwap();
	expect(late).toHaveBeenCalledOnce();
});

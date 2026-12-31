import { expect, it, vi } from 'vitest';
import { ask, claim, takeTurn } from './picture-turns.client.ts';

it('같은 칸의 그림을 다시 고르면 앞의 차례는 끝나고, 다른 칸과 구도가 없는 칸의 차례는 그대로다', () => {
	const first = takeTurn('/image'), other = takeTurn('/second'), plain = takeTurn(null);
	const last = takeTurn('/image');
	takeTurn(null);
	expect([first, other, plain, last].map((turn) => turn.latest())).toEqual([false, true, true, true]);
});

it('묻는 창은 하나만 남는다. 나중 그림은 앞 창을 닫고, 먼저 고른 그림은 늦게 와도 나중 창을 닫지 못한다', () => {
	const first = takeTurn('/left'), last = takeTurn('/right'), early = vi.fn(), late = vi.fn();
	expect(claim(first)).toBe(true);
	ask(first, early);
	expect(claim(last)).toBe(true);
	expect(early).toHaveBeenCalledOnce();
	ask(last, late);
	expect(claim(first)).toBe(false);
	expect(late).not.toHaveBeenCalled();
	takeTurn('/left');
	expect(late).toHaveBeenCalledOnce();
	expect(claim(first)).toBe(true);
});

it('스스로 닫힌 창은 다시 닫지 않고, 그 뒤에 뜬 창을 지우지도 않는다', () => {
	const close = vi.fn(), next = vi.fn();
	const closed = ask(takeTurn('/image'), close);
	closed();
	ask(takeTurn('/image'), next);
	closed();
	takeTurn('/image');
	expect(close).not.toHaveBeenCalled();
	expect(next).toHaveBeenCalledOnce();
});

import { describe, expect, it } from 'vitest';
import { touchChoice } from './touch-choice.svelte.ts';

const at = (...chosen: string[]) => ({ chosen });
const click = { detail: 1 };
/** 손가락으로 누른 상태로 시작한다 */
function finger() {
	const fingers = touchChoice();
	fingers.press({ pointerType: 'touch' });
	return fingers;
}

describe('손가락으로 여러 장 고르기', () => {
	it('길게 눌렀다 그대로 떼면 고른 것이고, 이어 온 누르기는 받지 않는다', () => {
		const fingers = finger();
		fingers.lift();
		expect(fingers.still).toBe(true);
		fingers.travel({ x: 100, y: 100 }, { x: 104, y: 107 });
		expect(fingers.release(false)).toBe(true);
		expect(fingers.still).toBe(false);
		expect(fingers.tap(at('a'), click)).toBe('ignore');
		// 키보드로 누른 것은 손가락의 누르기가 아니다
		expect(fingers.tap(at('a'), { detail: 0 })).toBe('go');
		fingers.press({ pointerType: 'touch' });
		expect(fingers.tap(at('a'), click)).toBe('go');
	});

	it('움직였다가 제자리로 돌아오거나 끊기면 고르지 않는다', () => {
		const moved = finger();
		moved.lift();
		moved.travel({ x: 0, y: 0 }, { x: 0, y: 40 });
		moved.travel({ x: 0, y: 0 }, { x: 0, y: 0 });
		expect(moved.release(false)).toBe(false);
		const cut = finger();
		cut.lift();
		expect(cut.release(true)).toBe(false);
	});

	it('마우스로 집은 것은 움직이지 않아도 고르기가 아니고, 여러 장을 골라 두어도 누르기는 하나를 고른다', () => {
		const mouse = touchChoice();
		mouse.press({ pointerType: 'mouse' });
		mouse.lift();
		expect(mouse.still).toBe(false);
		expect(mouse.release(false)).toBe(false);
		expect(mouse.tap(at('a', 'b'), click)).toBe('go');
	});

	it('하나만 골랐을 때도 고르는 중이고, 그 줄을 다시 누르면 끝난다', () => {
		const fingers = finger();
		expect(fingers.active(at('a'))).toBe(false);
		fingers.chose(at('a'));
		expect(fingers.active(at('a'))).toBe(true);
		expect(fingers.tap(at('a'), click)).toBe('toggle');
		expect(fingers.ends(at('a'), 'b')).toBe(false);
		expect(fingers.ends(at('a'), 'a')).toBe(true);
		fingers.chose(at('a', 'b'));
		expect(fingers.active(at('a', 'b'))).toBe(true);
		expect(fingers.ends(at('a', 'b'), 'a')).toBe(false);
		fingers.end();
		expect(fingers.active(at('a'))).toBe(false);
	});

	it('다른 일로 고른 것이 바뀌면 끝나고, 나중에 그 줄로 돌아와도 다시 시작하지 않는다', () => {
		const fingers = finger();
		fingers.chose(at('a'));
		fingers.follow(at('a'));
		expect(fingers.active(at('a'))).toBe(true);
		fingers.follow(at('b'));
		expect(fingers.active(at('a'))).toBe(false);
	});
});

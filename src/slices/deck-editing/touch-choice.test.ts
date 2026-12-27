import { describe, expect, it } from 'vitest';
import { touchChoice } from './touch-choice.svelte.ts';

const at = (...chosen: string[]) => ({ chosen });
const click = { detail: 1 };
const touch = (x: number, y: number, more: { pointerType?: string; pointerId?: number; isPrimary?: boolean } = {}) =>
	({ pointerType: 'touch', pointerId: 1, isPrimary: true, clientX: x, clientY: y, ...more });
/** 손가락으로 누른 상태로 시작한다 */
function finger() {
	const fingers = touchChoice();
	fingers.press(touch(100, 100));
	return fingers;
}

describe('손가락으로 여러 장 고르기', () => {
	it('길게 눌렀다 그대로 떼면 고른 것이고, 이어 온 누르기는 받지 않는다', () => {
		const fingers = finger();
		fingers.lift();
		expect(fingers.still).toBe(true);
		fingers.move(touch(104, 107));
		expect(fingers.release(false)).toBe(true);
		expect(fingers.still).toBe(false);
		expect(fingers.tap(at('a'), click)).toBe('ignore');
		// 스크린 리더는 누른 기록 없이 누르기만 보낸다
		fingers.chose(at('a'));
		expect(fingers.tap(at('a'), { detail: 0 })).toBe('toggle');
		fingers.press(touch(100, 100));
		expect(fingers.tap(at('a'), click)).toBe('toggle');
	});

	it('움직였다가 제자리로 돌아오거나 끊기면 고르지 않는다', () => {
		const moved = finger();
		moved.lift();
		moved.move(touch(100, 111));
		moved.move(touch(100, 100));
		expect(moved.release(false)).toBe(false);
		const cut = finger();
		cut.lift();
		expect(cut.release(true)).toBe(false);
	});

	it('집은 뒤에 닿은 다른 손가락은 보지 않는다', () => {
		const fingers = finger();
		fingers.lift();
		fingers.press(touch(300, 300, { pointerId: 2, isPrimary: false }));
		fingers.move(touch(300, 400, { pointerId: 2 }));
		expect(fingers.release(false)).toBe(true);
	});

	it('키보드를 쓰면 하나만 고른 고르기가 끝나고, 누르기는 그 줄로 가는 것이다', () => {
		const fingers = finger();
		fingers.chose(at('a'));
		fingers.type({ key: 'Shift' });
		expect(fingers.active(at('a'))).toBe(false);
		// 보조키만 눌렀으면 그 뒤의 누르기는 스크린 리더의 것이다
		expect(fingers.tap(at('a', 'b'), { detail: 0 })).toBe('toggle');
		fingers.type({ key: 'Enter' });
		expect(fingers.tap(at('a', 'b'), { detail: 0 })).toBe('go');
	});

	it('마우스로 집은 것은 움직이지 않아도 고르기가 아니고, 여러 장을 골라 두어도 누르기는 하나를 고른다', () => {
		const mouse = touchChoice();
		mouse.press(touch(100, 100, { pointerType: 'mouse' }));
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

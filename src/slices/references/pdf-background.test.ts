import { describe, expect, it } from 'vitest';
import { laid, seenBackground, type Cover } from './pdf-background.decide.ts';

const cover = (color: string, alpha = 1, sure = true): Cover => ({ color, alpha, sure });

describe('쪽을 덮은 칠 얹기', () => {
	it('불투명한 칠은 아래를 가리고, 반투명한 칠은 아래와 섞인다', () => {
		expect(laid(cover('#ffffff'), cover('#102030'))).toEqual(cover('#102030'));
		expect(laid(cover('#ffffff'), cover('#000000', 0.2))).toEqual(cover('#cccccc'));
	});

	it('빈 종이에 얹은 칠은 색과 불투명도를 그대로 둔다', () => {
		const group = laid(cover('#ffffff', 0), cover('#000000', 0.5));
		expect(group).toEqual(cover('#000000', 0.5));
		// 절반 불투명한 검은색 위의 절반 불투명한 흰색은 셋 가운데 둘이 흰색이다.
		expect(laid(group, cover('#ffffff', 0.5))).toEqual(cover('#aaaaaa', 0.75));
		expect(laid(cover('#ffffff', 0), cover('#123456', 0))).toEqual(cover('#123456', 0));
	});

	it('셈하지 않은 칠은 그 위를 불투명한 칠이 덮어야 사라진다', () => {
		const unsure = cover('#ffffff', 1, false);
		expect(laid(unsure, cover('#000000', 0.5)).sure).toBe(false);
		expect(laid(unsure, cover('#000000')).sure).toBe(true);
		expect(laid(cover('#ffffff'), cover('#000000', 1, false)).sure).toBe(false);
	});
});

describe('그린 쪽에서 확인한 바탕색', () => {
	const WHITE = [255, 255, 255], RED = [200, 0, 0], NAVY = [0, 0, 102];
	/** 100×50 쪽. 자리마다 색을 고른다. */
	const page = (color: (x: number, y: number) => number[]) => ({
		width: 100, height: 50,
		data: Array.from({ length: 5000 }, (_, i) => [...color(i % 100, Math.floor(i / 100)), 255]).flat()
	});
	const inside = (margin: number) => (x: number, y: number) => x >= margin && y >= margin && x < 100 - margin && y < 50 - margin;

	it('셈한 색이 둘레에 보이면 안쪽의 큰 카드와 상관없이 그대로 둔다', () => {
		expect(seenBackground(cover('#ffffff'), page((x, y) => inside(2)(x, y) ? RED : WHITE))).toBe('#ffffff');
		expect(seenBackground(cover('#ffffff', 1, false), page((x, y) => inside(2)(x, y) ? RED : [253, 252, 251]))).toBe('#ffffff');
	});

	it('테두리를 두른 쪽은 안쪽에 보이는 셈한 색을 둔다', () => {
		const framed = page((x, y) => inside(3)(x, y) ? WHITE : RED);
		expect(seenBackground(cover('#ffffff'), framed)).toBe('#ffffff');
		expect(seenBackground(cover('#ffffff', 1, false), framed)).toBe('#ffffff');
	});

	it('셈하지 않은 면이 있으면 안쪽에만 보이는 같은 색은 카드로 보고 둘레의 색을 적는다', () => {
		const card = page((x, y) => x >= 10 && x < 50 && y >= 10 && y < 40 ? WHITE : NAVY);
		expect(seenBackground(cover('#ffffff', 1, false), card)).toBe('#000066');
		expect(seenBackground(cover('#ffffff'), card)).toBe('#ffffff');
	});

	it('셈한 색이 보이지 않으면 둘레에서 가장 흔한 색을 적는다', () => {
		expect(seenBackground(cover('#ffffff'), page((x) => x < 60 ? NAVY : RED))).toBe('#000066');
		// 사진처럼 둘레의 절반을 차지한 색이 없어도 쪽에 보이는 색을 적는다.
		expect(seenBackground(cover('#ffffff'), page((x, y) => x % 3 === 1 ? NAVY : [(x * 5) % 200, (y * 9) % 200, 90]))).toBe('#000066');
	});
});

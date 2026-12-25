import { expect, it } from 'vitest';
import { cardAfter, scrollToCard } from './card-keys.client.ts';

/** 첫 줄은 카드 셋, 둘째 줄은 두 칸을 쓰는 묶음의 카드 둘과 좁은 카드 하나다 */
const boxes = [
	{ left: 0, right: 100, top: 0 }, { left: 110, right: 210, top: 0 }, { left: 220, right: 320, top: 0.4 },
	{ left: 0, right: 104, top: 90 }, { left: 106, right: 210, top: 90 }, { left: 220, right: 320, top: 90 },
	{ left: 0, right: 100, top: 180 }
];

it.each([
	['ArrowRight', 1, 2], ['ArrowRight', 2, 3], ['ArrowLeft', 3, 2], ['Home', 4, 0], ['End', 1, 6],
	['ArrowDown', 1, 4], ['ArrowDown', 2, 5], ['ArrowDown', 5, 6], ['ArrowUp', 5, 2], ['ArrowUp', 6, 3]
] as const)('%s 를 %i번 카드에서 누르면 %i번 카드로 간다', (key, at, to) => {
	expect(cardAfter(key, at, boxes)).toBe(to);
});

it.each([['ArrowLeft', 0], ['ArrowRight', 6], ['ArrowUp', 1], ['ArrowDown', 6], ['Enter', 1], ['a', 1]] as const)(
	'%s 를 %i번 카드에서 누르면 초점을 옮기지 않는다', (key, at) => {
		expect(cardAfter(key, at, boxes)).toBeNull();
	}
);

it('온전히 보이는 카드에는 목록을 움직이지 않고, 가려진 카드는 목록 창의 가운데로 옮긴다', () => {
	const list = { top: 100, bottom: 500 };
	expect(scrollToCard(list, { top: 100, bottom: 200 })).toBe(0);
	expect(scrollToCard(list, { top: 900, bottom: 1000 })).toBe(650);
	expect(scrollToCard(list, { top: 60, bottom: 160 })).toBe(-190);
	expect(scrollToCard(list, { top: 450, bottom: 550 })).toBe(200);
});

import { expect, it } from 'vitest';
import { cardAfter } from './card-keys.client.ts';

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

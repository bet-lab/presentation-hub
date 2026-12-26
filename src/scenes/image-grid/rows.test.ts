import { describe, expect, it } from 'vitest';
import { columnsFor } from './rows.ts';

// 그림 여러 장 장면이 고르는 한 줄의 장 수. 16:9 화면에서 제목과 여백을 뺀 자리로 본다.

const room = { width: 1120, height: 460, gap: 32, caption: 48 };
const same = (count: number, ratio: number) => Array.from({ length: count }, () => ratio);

describe('columnsFor', () => {
	it('두 장은 나란히 놓고, 아주 긴 띠 두 장만 위아래로 놓는다', () => {
		expect(columnsFor(same(2, 4 / 3), room)).toBe(2);
		expect(columnsFor(same(2, 5), room)).toBe(1);
	});

	it('세 장은 한 줄로 놓는다', () => {
		expect(columnsFor(same(3, 1), room)).toBe(3);
		expect(columnsFor(same(3, 16 / 9), room)).toBe(3);
	});

	it('네 장은 정사각이면 한 줄, 가로로 길면 두 줄로 놓고 3+1 로 나누지 않는다', () => {
		expect(columnsFor(same(4, 1), room)).toBe(4);
		expect(columnsFor(same(4, 2), room)).toBe(2);
		for (const ratio of [0.5, 0.8, 1, 1.3, 1.6, 2, 3, 6]) expect(columnsFor(same(4, ratio), room), String(ratio)).not.toBe(3);
	});

	it('그림이 없거나 한 장이면 한 칸이다', () => {
		expect(columnsFor([], room)).toBe(1);
		expect(columnsFor([1], room)).toBe(1);
	});
});

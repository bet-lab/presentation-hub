import { expect, it } from 'vitest';
import { handoutGrid } from './handout.wire.ts';

it('필기 여백이 있으면 한 열, 없으면 네 장부터 두 열로 나누고 마지막 용지도 센다', () => {
	for (const perPage of [2, 3, 4, 6] as const) {
		const sheets = perPage === 2 ? 3 : perPage === 6 ? 1 : 2;
		expect(handoutGrid(5, perPage, true)).toEqual({ sheets, columns: 1, rows: perPage });
		const columns = perPage < 4 ? 1 : 2;
		expect(handoutGrid(5, perPage, false)).toEqual({ sheets, columns, rows: perPage / columns });
		expect(handoutGrid(2 * perPage, perPage, true).sheets).toBe(2);
	}
});

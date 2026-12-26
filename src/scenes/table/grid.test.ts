import { describe, expect, it } from 'vitest';
import { gridOf, numericColumns, sizeOf } from './grid.ts';

// 표 장면의 셈. 모자란 칸 채우기, 수만 있는 열 가리기, 글자 크기를 정할 표의 어림 크기를 값으로 본다.

describe('gridOf', () => {
	it('머리와 행 가운데 가장 긴 것에 맞춰 모자란 칸을 빈 글로 채운다', () => {
		expect(gridOf(['가'], [['1', '2'], [], ['3']])).toEqual({ columns: ['가', ''], rows: [['1', '2'], ['', ''], ['3', '']] });
	});

	it('목록이 아니거나 글이 아닌 값은 빈 표와 빈 칸으로 본다', () => {
		expect(gridOf(undefined, null)).toEqual({ columns: [], rows: [] });
		expect(gridOf(['가'], [[3], 'x'])).toEqual({ columns: ['가'], rows: [[''], ['']] });
	});
});

describe('numericColumns', () => {
	const column = (...cells: string[]) => numericColumns({ columns: ['이름'], rows: cells.map((cell) => [cell]) })[0];

	it('부호, 쉼표, 소수, 오차, 범위, 짧은 단위가 붙은 수의 열을 가린다', () => {
		expect(column('1,234', '-0.5', '−3', '12.3%', '4.1 ± 0.2', '10–20', '35 kWh', '1.2e-9', '<5')).toBe(true);
	});

	it('빈 칸과 줄표는 보지 않고, 수가 하나도 없으면 글로 본다', () => {
		expect(column('12', '', '–')).toBe(true);
		expect(column('', '-')).toBe(false);
	});

	it('곱하고 나눈 단위, 통화 기호, 괄호로 묶은 값도 수로 본다', () => {
		expect(column('12.3 kWh/m²', '0.45 W/(m·K)', '3 m³')).toBe(true);
		expect(column('$1,200', '-$35', '₩9,900', '1,200원')).toBe(true);
		expect(column('(3.2)', '(−0.4)', '12')).toBe(true);
	});

	it('차례나 날짜를 적은 열은 글로 본다', () => {
		expect(column('1단계', '2단계')).toBe(false);
		expect(column('2025년', '2026년')).toBe(false);
		expect(column('11월', '12월')).toBe(false);
		expect(column('1층', '12층')).toBe(false);
		expect(column('(1단계)', '(2단계)')).toBe(false);
		expect(column('2026-12-26')).toBe(false);
	});

	it('글이 하나라도 섞이면 글로 본다', () => {
		expect(column('12', '규칙 30')).toBe(false);
		expect(column('12', '측정하지 않음')).toBe(false);
	});
});

describe('sizeOf', () => {
	const table = (rows: number, columns: number, cell: string) => gridOf(Array.from({ length: columns }, () => cell), Array.from({ length: rows }, () => Array.from({ length: columns }, () => cell)));

	it('행과 열이 늘면 커지고, 8행 6열의 짧은 칸은 두 비율의 남은 자리에서 20px 이상으로 든다', () => {
		const small = sizeOf(table(3, 3, '12.3%'));
		const large = sizeOf(table(8, 6, '12.3%'));
		expect(large.width).toBeGreaterThan(small.width);
		expect(large.height).toBeGreaterThan(small.height);
		// 기본 테마에서 제목 한 줄, 설명 한 줄, 여백을 뺀 자리
		expect(Math.min(1120 / large.width, 420 / large.height)).toBeGreaterThanOrEqual(20);
	});

	it('아주 긴 칸은 줄이 바뀐다고 보고 너비 대신 높이를 늘린다', () => {
		const long = sizeOf(gridOf(['설명'], [['가'.repeat(30)]]));
		expect(long.width).toBeLessThan(16);
		expect(long.height).toBeGreaterThan(sizeOf(gridOf(['설명'], [['가']])).height + 2);
	});

	it('영문 대문자와 숫자는 테마의 본문 글꼴에서 잰 너비보다 좁게 세지 않는다', () => {
		const widthOf = (text: string) => sizeOf(gridOf([text], [])).width - 1.2;
		// 테마 여덟 가운데 가장 넓은 글꼴(betlab 한국어)의 값이다
		for (const [text, widest] of [['RMSE CVRMSE NMBE', 11.13], ['MAPE', 3.11], ['0123456789', 6.67], ['12.3%', 3.18], ['Transfer learning', 8.72]] as const) {
			expect(widthOf(text), text).toBeGreaterThanOrEqual(widest);
			expect(widthOf(text), text).toBeLessThan(widest * 1.2);
		}
	});

	it('짧은 열은 줄을 바꾸지 않되, 열이 너무 많아 자리가 모자라면 바꿀 수 있게 둔다', () => {
		expect(sizeOf(gridOf(['방법', '설명'], [['처음부터 배우기', '가'.repeat(30)]])).unbroken).toEqual([true, false]);
		expect(sizeOf(table(3, 9, '처음부터 배우기')).unbroken).not.toContain(true);
	});
});

// 표 장면의 셈. 칸을 네모반듯하게 채우고, 수만 있는 열을 가리고, 글자 크기를 정할 표의 어림 크기를 글자 크기의 배수로 구한다.

/** 표의 칸. 머리와 행의 칸 수가 모두 같다. 모자란 칸은 빈 글이다 */
export type Grid = { readonly columns: readonly string[]; readonly rows: readonly (readonly string[])[] };

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** props 의 열 이름과 행에서 칸을 만든다. 열의 수는 머리와 행 가운데 가장 긴 것을 따른다 */
export function gridOf(columns: unknown, rows: unknown): Grid {
	const head = listOf(columns);
	const body = listOf(rows).map(listOf);
	const width = Math.max(head.length, ...body.map((row) => row.length), 0);
	const filled = (row: readonly unknown[]): string[] => Array.from({ length: width }, (_, i) => textOf(row[i]));
	return { columns: filled(head), rows: body.map(filled) };
}

// 부호, 통화 기호, 천 단위 쉼표, 소수, 지수와 뒤에 붙는 단위(%, 배, kWh 처럼 네 글자까지이거나 kWh/m² 처럼 나누고 곱한 것). 범위와
// 오차(±)도 수로 본다
const NUMBER = /^[<>≤≥≈~+\-−±]?\s?[$€£¥₩]?\d[\d,]*(\.\d+)?(e[+-]?\d+)?(\s?[±–~-]\s?\d[\d,]*(\.\d+)?)?\s?([^\d\s]{0,4}|[^\d\s]*[/·²³][^\d\s]*)$/i;
// 차례나 때를 적은 칸. 수의 크기를 견주는 열이 아니다
const ORDER = /\d\s?(년|월|분기|주차|단계|층|차|번|호|위|장|절|학년)$/;
const isNumber = (cell: string): boolean => {
	const inside = cell.replace(/^\((.*)\)$/, '$1');
	return NUMBER.test(inside) && !ORDER.test(inside);
};
// 값이 없다고 적은 칸
const BLANK = /^[-–—]?$/;

/** 열마다 수만 있는지. 빈 칸과 줄표는 보지 않으며, 수가 하나도 없으면 글로 본다 */
export function numericColumns({ columns, rows }: Grid): boolean[] {
	return columns.map((_, i) => {
		const cells = rows.map((row) => row[i] ?? '').filter((cell) => !BLANK.test(cell));
		return cells.length > 0 && cells.every(isNumber);
	});
}

const WIDE = /[ᄀ-ᇿ⺀-鿿ꥠ-꥿가-힣豈-﫿＀-｠]/;
/** 글자 하나의 어림 너비. 글자 크기를 1 로 본다. 테마 여덟의 본문 글꼴에서 굵은 글자까지 재어, 표가 자리를 넘지 않게 그보다 넓게 센다 */
const letterWidth = (letter: string): number => (WIDE.test(letter) ? 1 : /[MW%]/.test(letter) ? 0.92 : /[A-Z]/.test(letter) ? 0.78 : /\d/.test(letter) ? 0.68 : /[\s.,:;()]/.test(letter) ? 0.35 : 0.6);
const widthOf = (text: string): number => Array.from(text).reduce((sum, letter) => sum + letterWidth(letter), 0);

/** 한 열이 줄을 바꾸지 않고 차지하는 가장 큰 너비. 더 긴 글은 이 너비에서 줄이 바뀐다고 본다 */
const WIDEST = 14;
/** 칸 좌우의 빈 곳과, 줄 높이, 행 위아래의 빈 곳. Scene.svelte 의 여백과 같은 값이다 */
export const CELL = { side: 0.6, line: 1.35, block: 0.42 } as const;

/** 이보다 넓은 표는 자리에 들게 줄여도 글자가 너무 작아져, 짧은 칸도 줄을 바꿀 수 있게 둔다 */
const CROWDED = 60;

/**
 * 표의 어림 크기. 글자 크기의 배수다. 표의 자리를 이 값으로 나누면 그 자리에 드는 글자 크기가 된다. unbroken 은 줄을 바꾸지 않을 열이다:
 * 옆의 긴 글에 밀려 짧은 칸이 두 줄이 되지 않게 한다
 */
export function sizeOf({ columns, rows }: Grid): { width: number; height: number; unbroken: boolean[] } {
	const all = [columns, ...rows];
	const natural = columns.map((_, i) => Math.max(1, ...all.map((row) => widthOf(row[i] ?? ''))));
	const widths = natural.map((width) => Math.min(WIDEST, width));
	const width = widths.reduce((sum, one) => sum + one + 2 * CELL.side, 0);
	const lines = all.map((row) => Math.max(1, ...row.map((cell, i) => Math.ceil(widthOf(cell) / (widths[i] ?? 1) - 0.01))));
	return {
		width,
		height: lines.reduce((sum, count) => sum + count * CELL.line + 2 * CELL.block, 0),
		unbroken: natural.map((one) => one <= WIDEST && width <= CROWDED)
	};
}

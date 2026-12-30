import type { JsonObject, JsonValue } from './format.wire.ts';
import { initialValue, numericInput, propAt, replace, type FieldPath } from './inspector.client.ts';
import { CELL_LIMIT, pastedNumber, readCells, TOO_MANY_CELLS } from './paste.values.ts';
import type { FieldJson } from './ports.ts';
import { isJsonObject } from './props.values.ts';
import { fitsRequest } from './save-api.wire.ts';
import { TOO_LARGE } from './save.client.ts';

export type CellField = Extract<FieldJson, { kind: 'text' | 'number' }>;

/** 목록 안의 목록만 행과 열로 본다. 갈래 안의 목록도 그 앞의 묶음과 다른 칸은 건드리지 않는다. */
export function pasteCells(props: JsonObject, path: FieldPath, field: CellField, raw: string): JsonObject | string {
	const last = path.at(-1);
	const parent = path.at(-2);
	const grid = typeof parent === 'number';
	const base = path.slice(0, grid ? -2 : -1);
	const list = propAt(props, base);
	if (!Array.isArray(list) || typeof last !== 'number' || propAt(props, path) === undefined) return '편집하던 칸이 바뀌었습니다.';
	if (!fitsRequest(raw)) return TOO_LARGE;
	const cells = readCells(raw);
	if (typeof cells === 'string') return cells;
	const rows = grid ? cells : [cells.flat()];
	const next = [...list];
	let count = 0;
	for (const [i, values] of rows.entries()) {
		const at = grid ? parent + i : 0;
		const old = next[at];
		const row: JsonValue[] = grid ? (Array.isArray(old) ? [...old] : []) : next;
		// 새 행에서 첫 열 앞을 채우는 칸도 센다.
		count += Math.max(0, last - row.length) + values.length;
		if (count > CELL_LIMIT) return TOO_MANY_CELLS;
		while (row.length < last) row.push(initialValue(field));
		for (const [j, cell] of values.entries()) {
			const column = last + j;
			if (field.kind === 'text') row[column] = cell;
			else {
				const value = pastedNumber(cell);
				const checked = value === null ? null : numericInput(String(value), field);
				if (typeof checked !== 'number') {
					const where = grid ? `${at + 1}행 ${column + 1}열` : `${column + 1}번째 항목`;
					return where + ' · ' + (checked ?? '수로 읽을 수 없어 붙여넣지 않았습니다.');
				}
				row[column] = checked;
			}
		}
		if (grid) next[at] = row;
	}
	if (JSON.stringify(list) === JSON.stringify(next)) return props;
	const result = replace(props, base, next);
	return isJsonObject(result) ? result : '슬라이드의 내용을 확인하세요.';
}

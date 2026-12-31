import type { TextSteps } from './emphasis.values.ts';
import type { ListShift } from './edit.client.ts';
import type { JsonObject, JsonValue } from './format.wire.ts';
import { numericInput, propAt, replace, type FieldPath } from './inspector.client.ts';
import { pointerOf } from './overlay.values.ts';
import type { CopiedCells } from './paste-table.client.ts';
import { CELL_LIMIT, pastedNumber, TOO_MANY_CELLS } from './paste.values.ts';
import type { FieldJson } from './ports.ts';
import { isJsonObject } from './props.values.ts';

export type CellField = Extract<FieldJson, { kind: 'text' | 'number' }>;
export type PasteSelection = { before: string; after: string };
type Plan = { edits?: TextSteps; props: JsonObject; list?: ListShift; message: string; caret: number };

/** 목록 안의 목록만 행과 열로 본다. 갈래와 다른 디자인의 값은 기존 setProps가 맡는다. */
export function planPaste(
	props: JsonObject, path: FieldPath, field: CellField, cells: CopiedCells, selection: PasteSelection
): Plan | string {
	const last = path.at(-1);
	const parent = path.at(-2);
	const grid = typeof parent === 'number';
	const base = path.slice(0, grid ? -2 : -1);
	const list = propAt(props, base);
	if (!Array.isArray(list) || typeof last !== 'number' || propAt(props, path) === undefined) return '편집하던 칸이 바뀌었습니다.';
	const next = [...list];
	const rows = grid ? cells.rows : [cells.rows.flat()];
	let shift: ListShift | undefined;
	let edits: TextSteps | undefined;
	let caret = rows[0][0].length;
	if (!grid && field.kind === 'text' && !cells.table) {
		const lines = rows[0];
		if (list.length + lines.length - 1 > CELL_LIMIT) return '글 목록은 1,000개까지 붙여넣을 수 있습니다.';
		const original = list[last];
		if (typeof original === 'string') {
			edits = {
				at: pointerOf(path), tail: pointerOf([...base, last + lines.length - 1]),
				steps: [{ start: selection.before.length, end: original.length - selection.after.length, insert: lines.join('\n') }]
			};
		}
		lines[0] = selection.before + lines[0];
		caret = lines[0].length;
		lines[lines.length - 1] += selection.after;
		next.splice(last, 1, ...lines);
		// 문장 맨 앞에 끼우면 원래 글과 그 서식은 마지막 줄에 남는다.
		const insert = !selection.before && selection.after ? last : last + 1;
		if (lines.length > 1) shift = { at: pointerOf(base), insert, count: lines.length - 1 };
	} else {
		const error = fill(next, rows, grid ? parent : null, last, field);
		if (error) return error;
		if (!grid && next.length > CELL_LIMIT && next.length > list.length) return '목록은 1,000개까지 붙여넣을 수 있습니다.';
	}
	const result = JSON.stringify(list) === JSON.stringify(next) ? props : replace(props, base, next);
	if (!isJsonObject(result)) return '슬라이드의 내용을 확인하세요.';
	const count = cells.rows.reduce((sum, row) => sum + row.length, 0);
	let message = count + '칸을 채웠습니다.';
	// 범주가 없는 열의 값도 저장된다. 값 목록과 범주 목록이 한 묶음일 때만 알린다.
	const group = propAt(props, base.slice(0, -1));
	const categories = isJsonObject(group) && base.at(-1) === 'values' ? group.categories : null;
	if (grid && field.kind === 'number' && Array.isArray(categories) && rows.some((row) => last + row.length > categories.length)) {
		message += ` 범주가 ${categories.length}개라 ${categories.length + 1}번째 값부터는 차트에 보이지 않습니다.`;
	}
	return { props: result, ...(edits && { edits }), ...(shift && { list: shift }), message, caret };
}

function fill(next: JsonValue[], rows: string[][], start: number | null, last: number, field: CellField) {
	let count = 0;
	for (const [i, values] of rows.entries()) {
		const at = (start ?? 0) + i;
		const old = next[at];
		const row: JsonValue[] = start === null ? next : Array.isArray(old) ? [...old] : [];
		// 새 행에서 첫 열 앞을 채우는 칸도 센다. 수 칸은 빈자리를 0으로 채워 그릴 수 없다.
		if (field.kind === 'number' && row.length < last) return `${at + 1}행 ${row.length + 1}열 값이 비게 됩니다. 첫 열부터 붙여넣으세요.`;
		count += Math.max(0, last - row.length) + values.length;
		if (count > CELL_LIMIT) return TOO_MANY_CELLS;
		while (row.length < last) row.push('');
		for (const [j, cell] of values.entries()) {
			const column = last + j;
			if (field.kind === 'text') row[column] = cell;
			else {
				const value = pastedNumber(cell);
				const checked = value === null ? null : numericInput(String(value), field);
				if (typeof checked !== 'number') {
					const where = start === null ? `${column + 1}번째 항목` : `${at + 1}행 ${column + 1}열`;
					return where + ' · ' + (checked ?? '수로 읽을 수 없어 붙여넣지 않았습니다.');
				}
				row[column] = checked;
			}
		}
		if (start !== null) next[at] = row;
	}
	return '';
}

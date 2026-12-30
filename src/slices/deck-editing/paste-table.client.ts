import { CELL_LIMIT, readCells, TOO_MANY_CELLS } from './paste.values.ts';
import { fitsRequest } from './save-api.wire.ts';
import { TOO_LARGE } from './save.client.ts';

export type CopiedCells = { rows: string[][]; table: boolean };

/** 문단 사이에는 줄바꿈을 하나 놓는다. 문단 끝과 다음 문단 시작에서 두 번 넣지 않는다. */
function cellText(cell: Element): string {
	let text = '';
	let paragraph = false;
	function visit(node: Node) {
		if (node.nodeType === Node.TEXT_NODE) {
			const value = node.textContent ?? '';
			if (paragraph && !value.trim()) return;
			if (paragraph) text += '\n';
			paragraph = false;
			text += value;
			return;
		}
		if (node.nodeName === 'BR') {
			text += '\n';
			paragraph = false;
			return;
		}
		const block = node.nodeName === 'P' || node.nodeName === 'DIV';
		if (block && text && !text.endsWith('\n')) paragraph = true;
		node.childNodes.forEach(visit);
		if (block && !text.endsWith('\n')) paragraph = true;
	}
	visit(cell);
	return text;
}

/** 복사한 문서는 화면에 붙이지 않는다. 표 밖의 글이나 둘째 표가 있으면 일반 글로 읽어 빠뜨리지 않는다. */
function webTable(html: string): string[][] | string | null {
	if (!/<table[\s>]/i.test(html)) return null;
	const doc = new DOMParser().parseFromString(html, 'text/html');
	const tables = doc.querySelectorAll('table');
	if (tables.length !== 1) return null;
	doc.querySelectorAll('script,style,template,noscript').forEach((node) => node.remove());
	const table = tables[0];
	table.remove();
	if (doc.body.textContent.trim() || !table.rows.length) return null;
	if (table.rows.length > CELL_LIMIT) return TOO_MANY_CELLS;
	const rows: string[][] = Array.from(table.rows, () => []);
	let count = 0;
	for (const [i, row] of Array.from(table.rows).entries()) {
		let column = 0;
		for (const cell of row.cells) {
			while (rows[i][column] !== undefined) column++;
			// rowspan=0은 같은 행 묶음의 마지막까지다.
			const group = row.parentElement;
			const left = group instanceof HTMLTableSectionElement ? group.rows.length - row.sectionRowIndex : rows.length - i;
			const height = Math.min(cell.rowSpan || left, left);
			count += height * cell.colSpan;
			if (count > CELL_LIMIT || column + cell.colSpan > CELL_LIMIT) return TOO_MANY_CELLS;
			for (let y = i; y < i + height; y++) {
				for (let x = column; x < column + cell.colSpan; x++) rows[y][x] = '';
			}
			rows[i][column] = cellText(cell);
			column += cell.colSpan;
		}
	}
	const width = Math.max(...rows.map((row) => row.length));
	if (!width) return null;
	if (width * rows.length > CELL_LIMIT) return TOO_MANY_CELLS;
	return rows.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ''));
}

export function readPaste(raw: string, html = ''): CopiedCells | string {
	const table = webTable(html);
	if (table !== null) return typeof table === 'string' ? table : { rows: table, table: true };
	if (!fitsRequest(raw)) return TOO_LARGE;
	const rows = readCells(raw);
	return typeof rows === 'string' ? rows : { rows, table: raw.includes('\t') };
}

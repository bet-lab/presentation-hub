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
			// 엑셀이 소스에서 접은 줄은 공백이다. 줄바꿈 없는 공백(&nbsp;)은 그대로 둔다.
			const value = (node.textContent ?? '').replace(/[ \t\r\n\f]+/g, ' ');
			if ((!text || paragraph || text.endsWith('\n')) && (!value || value === ' ')) return;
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
		if (block && text && !text.endsWith('\n')) paragraph = true;
	}
	visit(cell);
	return text.replace(/ +/g, ' ').replace(/^ | $/gm, '');
}

function hidden(node: HTMLElement): boolean {
	if (node.hidden || node.style.display.toLowerCase() === 'none') return true;
	return /(?:^|;)\s*mso-hide\s*:\s*all\s*(?:!important\s*)?(?:;|$)/i.test(node.getAttribute('style') ?? '');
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
	// 엑셀의 열 너비용 행과 사용자가 숨긴 행은 똑같이 건너뛴다. 병합 범위는 숨기기 전 행 번호로 잰다.
	const source = Array.from(table.rows);
	const offset = [0];
	for (const row of source) {
		const visible = !hidden(row) && (!row.cells.length || Array.from(row.cells).some((cell) => !hidden(cell)));
		const next = offset[offset.length - 1] + (visible ? 1 : 0);
		if (next > CELL_LIMIT) return TOO_MANY_CELLS;
		offset.push(next);
	}
	const length = offset[source.length];
	const rows: string[][] = Array.from({ length }, () => []);
	let count = 0;
	for (const [index, row] of source.entries()) {
		const i = offset[index];
		if (i === offset[index + 1]) continue;
		let column = 0;
		for (const cell of row.cells) {
			if (hidden(cell)) continue;
			while (rows[i][column] !== undefined) column++;
			// rowspan=0은 같은 행 묶음의 마지막까지다.
			const group = row.parentElement;
			const left = group instanceof HTMLTableSectionElement ? group.rows.length - row.sectionRowIndex : source.length - index;
			const height = offset[index + Math.min(cell.rowSpan || left, left)] - i;
			count += height * cell.colSpan;
			if (count > CELL_LIMIT || column + cell.colSpan > CELL_LIMIT) return TOO_MANY_CELLS;
			for (let y = i; y < i + height; y++) {
				for (let x = column; x < column + cell.colSpan; x++) rows[y][x] = '';
			}
			rows[i][column] = cellText(cell);
			column += cell.colSpan;
		}
	}
	if (!count) return '표에 보이는 칸이 없습니다.';
	if (rows.reduce((sum, row) => sum + row.length, 0) > CELL_LIMIT) return TOO_MANY_CELLS;
	// 병합 범위 앞의 빈자리만 메운다. 다른 행에 맞춰 끝을 늘리면 숨긴 칸이 빈칸으로 되살아난다.
	return rows.filter((row) => row.length).map((row) => Array.from(row, (cell) => cell ?? ''));
}

export function readPaste(raw: string, html = '', mode: 'cells' | 'paragraphs' = 'cells'): CopiedCells | string {
	const table = webTable(html);
	if (table !== null) return typeof table === 'string' ? table : { rows: table, table: true };
	if (!fitsRequest(raw)) return TOO_LARGE;
	const rows = readCells(raw);
	if (typeof rows === 'string') return rows;
	const tabbed = raw.includes('\t');
	return { rows: !tabbed && mode === 'paragraphs' ? rows.filter(([line]) => line.trim()) : rows, table: tabbed };
}

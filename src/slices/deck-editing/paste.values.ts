/** 짧은 글도 칸마다 입력 부품이 생긴다. 덱의 바이트 한도와 별개로 한 번에 펼칠 칸을 제한한다. */
export const CELL_LIMIT = 1000;
export const TOO_MANY_CELLS = '한 번에 1,000칸까지 붙여넣을 수 있습니다.';

/** 엑셀은 탭과 줄바꿈이 있는 칸을 큰따옴표로 감싸고, 그 안의 큰따옴표는 두 번 쓴다. */
export function readCells(raw: string): string[][] | string {
	const text = raw.replace(/\r\n?/g, '\n');
	const rows: string[][] = [[]];
	let start = 0;
	let count = 0;
	while (start <= text.length) {
		if (++count > CELL_LIMIT) return TOO_MANY_CELLS;
		let end = start;
		let cell: string;
		if (text[start] === '"') {
			end++;
			while (end < text.length) {
				if (text[end] !== '"') end++;
				else if (text[end + 1] === '"') end += 2;
				else break;
			}
			if (end === text.length || (end + 1 < text.length && !/[\t\n]/.test(text[end + 1]))) {
				return '복사한 칸의 큰따옴표를 확인하세요.';
			}
			cell = text.slice(start + 1, end).replaceAll('""', '"');
			end++;
		} else {
			while (end < text.length && text[end] !== '\t' && text[end] !== '\n') end++;
			cell = text.slice(start, end);
		}
		rows[rows.length - 1].push(cell);
		start = end + 1;
		// 마지막 줄바꿈은 행의 끝이다. 마지막 탭 뒤의 빈 칸은 남긴다.
		if (text[end] === '\n') {
			if (start === text.length) break;
			rows.push([]);
		}
	}
	return rows;
}

/** 차트의 눈금과 값 표시는 단위를 환산하지 않는다. 12%는 12다. */
export function pastedNumber(raw: string): number | null {
	const text = raw.trim().replaceAll('−', '-').replace(/%$/, '').trimEnd();
	if (!/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
	const value = Number(text.replaceAll(',', ''));
	return Number.isFinite(value) ? value : null;
}

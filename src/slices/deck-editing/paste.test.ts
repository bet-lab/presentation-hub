import { describe, expect, it } from 'vitest';
import { pastedNumber, readCells } from './paste.values.ts';
import { planPaste, type CellField } from './paste.client.ts';
import { readPaste } from './paste-table.client.ts';
import type { JsonObject } from './format.wire.ts';

function pasteCells(props: JsonObject, path: (string | number)[], field: CellField, raw: string) {
	const data = readPaste(raw);
	if (typeof data === 'string') return data;
	const plan = planPaste(props, path, field, data, { before: '', after: '' });
	return typeof plan === 'string' ? plan : plan.props;
}

describe('복사한 칸', () => {
	it.each([
		['가\t나\r\n다\t라\r\n', [['가', '나'], ['다', '라']]],
		['\t\t\n\n끝\t', [['', '', ''], [''], ['끝', '']]],
		['"첫\r\n줄"\t"칸\t""둘"""\r끝', [['첫\n줄', '칸\t"둘"'], ['끝']]],
		['\n월\t값\n1월\t1,200\n', [['월', '값'], ['1월', '1,200']]],
		['\n\n가', [[''], ['가']]],
		['"첫" 문장\n"둘', [['"첫" 문장'], ['"둘']]],
		['a\n\n', [['a'], ['']]],
		['"한\n칸"\n', [['한\n칸']]],
		['  공백  \t3"\n', [['  공백  ', '3"']]]
	] as const)('%j', (raw, rows) => expect(readCells(raw)).toEqual(rows));

	it.each([
		[' 1,234,567.80 ', 1234567.8], ['−1,023', -1023], ['-0.5', -0.5], ['12%', 12], ['−.5 %', -0.5],
		['1e-2', 0.01], ['1,23', null], ['0x10', null], ['', null], ['1e999', null], ['1.2,345', null], ['12%%', null]
	] as const)('수 %j', (raw, value) => expect(pastedNumber(raw)).toBe(value));

	it('붙일 칸 수를 넘으면 앞부분도 넣지 않는다', () => {
		expect(readCells('가\t'.repeat(1000))).toMatch(/1,000/);
		expect(readCells('가\t'.repeat(999))).toEqual([expect.any(Array)]);
	});
});

const text = { kind: 'text', label: '문장', description: null } as const;
const number = { kind: 'number', label: '값', description: null, unit: null, min: null, max: 99, step: null } as const;

it('묶음 안의 표도 선택한 자리에서 늘리고 나머지 칸과 다른 묶음을 그대로 둔다', () => {
	const props = { groups: [{ cells: [['가', '나', '다'], ['라']] }, { cells: [['끝']] }] };
	const next = pasteCells(props, ['groups', 0, 'cells', 0, 1], text, 'a\t\nb\nc\td');
	expect(next).toEqual({ groups: [{ cells: [['가', 'a', ''], ['라', 'b'], ['', 'c', 'd']] }, { cells: [['끝']] }] });
	expect(props.groups[0].cells).toEqual([['가', '나', '다'], ['라']]);
});

it('수는 실제 도착 칸을 알리고 잘못된 수와 범위를 벗어난 수, 빈 칸에서 모두 멈춘다', () => {
	const props = { data: [[1], [2, 3]] };
	for (const bad of ['x', '100', '']) {
		expect(pasteCells(props, ['data', 1, 1], number, '4\t' + bad)).toMatch(/2행 3열/);
		expect(props.data).toEqual([[1], [2, 3]]);
	}
	expect(pasteCells(props, ['data', 0, 0], number, '−1\t12%\n2\t3')).toEqual({ data: [[-1, 12], [2, 3]] });
});

it('새 계열의 첫 열을 비워 두면 그 자리를 알린다', () => {
	expect(pasteCells({ data: [[1, 2]] }, ['data', 0, 1], number, '3\n4')).toMatch(/2행 1열/);
});

it('같은 글을 넣어도 뒤 항목을 지우지 않는다', () => {
	const props = { words: ['앞', '뒤'] };
	expect(pasteCells(props, ['words', 0], text, '앞\n뒤')).toEqual({ words: ['앞', '뒤', '뒤'] });
});

it('한 줄 목록은 탭과 줄 순서로 넣는다', () => {
	expect(pasteCells({ names: ['앞', '뒤'] }, ['names', 1], text, '가\t나\n다')).toEqual({ names: ['앞', '가', '나', '다'] });
});

it('도착할 열 앞을 메우며 한도를 넘거나 저장할 글이 너무 크면 원래 값을 그대로 둔다', () => {
	const props = { rows: [Array<string>(501).fill('앞')] };
	expect(pasteCells(props, ['rows', 0, 500], text, '가\n나\n다')).toMatch(/1,000/);
	expect(pasteCells(props, ['rows', 0, 500], text, '가'.repeat(180_000) + '\n나')).toMatch(/512 KiB/);
	expect(props.rows).toEqual([Array<string>(501).fill('앞')]);
});

it('목록에 남아 있을 항목까지 더해 길이를 확인한다', () => {
	const props = { words: Array<string>(1000).fill('글') };
	expect(pasteCells(props, ['words', 0], text, '앞\n뒤')).toMatch(/1,000/);
});

describe('클립보드의 웹 표', () => {
	const raw = '월\t값\r\n"서울\n본부"\t1,200\r\n';
	const table = '<table><tr><th>월</th><th>값</th></tr><tr><td>서울<br>본부</td><td>1,200</td></tr></table>';
	it.each([
		'<html><head><style>.x{}</style></head><body><!--StartFragment-->' + table + '<!--EndFragment--></body></html>',
		'<meta charset="utf-8"><google-sheets-html-origin>' + table + '</google-sheets-html-origin>'
	])('표와 탭으로 나눈 글은 같은 결과다', (html) => {
		expect(readPaste(raw, html)).toEqual(readPaste(raw));
		expect(readPaste('\n월\t값\n서울\n본부\t1,200\n', html)).toEqual(readPaste(raw));
	});
	it('병합한 칸, 문단과 줄바꿈만 읽고 코드와 스타일은 버린다', () => {
		const html = '<table><tr><td rowspan="2" colspan="2"><p>가</p><p>나<br>다</p><script>1</script></td>' +
			'<td>라<style>2</style></td></tr><tr><td>마</td></tr></table>';
		expect(readPaste('', html)).toEqual({ table: true, rows: [['가\n나\n다', '', '라'], ['', '', '마']] });
	});
	it.each([table + table, '앞' + table, table + '<p>뒤</p>'])('섞인 글은 원문을 쓴다', (html) => {
		expect(readPaste('원문', html)).toEqual({ table: false, rows: [['원문']] });
	});
	it('병합으로 생긴 빈자리도 한도에 포함한다', () => {
		expect(readPaste('한 칸', '<table><tr><td colspan="501" rowspan="2">가</td></tr><tr></tr></table>')).toMatch(/1,000/);
	});
});

describe('엑셀에서 복사한 표', () => {
	it.each([
		['열 너비를 맞추는 행', '<tr><td>3</td><td>4</td></tr><tr height=0 style="display:none"><td></td><td></td></tr>', '3\t4'],
		['줄바꿈 뒤의 들여쓰기', '<tr><td>  서울 <br>\r\n    본부  </td><td>5</td></tr>', '"서울\n본부"\t5'],
		['소스에서 접은 줄', '<tr><td>Embedding\n  Module</td><td>6</td></tr>', 'Embedding Module\t6'],
		['글 조각 사이의 공백', '<tr><td> \t<strong>앞 </strong> \n 뒤&nbsp;&nbsp; </td><td>&nbsp;</td></tr>', '앞 뒤\u00a0\u00a0\t\u00a0'],
		['숨긴 칸과 행', '<tr hidden><td>앞</td></tr><tr><td>가</td><td style="mso-hide:all">나</td><td>다</td></tr>', '가\t다']
	])('%s — HTML과 일반 글의 칸이 같다', (_, rows, plain) => {
		expect(readPaste(plain, '<table>' + rows + '</table>')).toEqual(readPaste(plain));
	});
	it('일반 글에 숨긴 행이 있어도 표에서는 빼고, 병합한 칸의 끝은 바꾸지 않는다', () => {
		const html = '<table><tr><td rowspan="2">가</td><td>나</td></tr><tr style="display: none"><td>숨김</td></tr>' +
			'<tr><td>다</td><td>라</td></tr></table>';
		expect(readPaste('가\t나\n\t숨김\n다\t라', html)).toEqual(readPaste('가\t나\n다\t라'));
	});
});

it('문단 사이의 빈 줄은 글 목록에서만 빼고 표의 빈칸과 행은 남긴다', () => {
	const raw = '가\n \n\n나';
	expect(readPaste(raw, '', 'paragraphs')).toEqual({ table: false, rows: [['가'], ['나']] });
	expect(readPaste(raw)).toEqual({ table: false, rows: [['가'], [' '], [''], ['나']] });
	expect(readPaste('가\t\n\t나', '', 'paragraphs')).toEqual({ table: true, rows: [['가', ''], ['', '나']] });
	const html = '<table><tr><td>가</td></tr><tr><td></td></tr><tr><td>나</td></tr></table>';
	expect(readPaste(raw, html, 'paragraphs')).toEqual({ table: true, rows: [['가'], [''], ['나']] });
});

it('한 행에서만 숨긴 칸을 빈칸으로 되살리지 않는다', () => {
	const html = '<table><tr><td>가</td><td hidden>나</td></tr><tr><td>다</td><td>라</td></tr></table>';
	expect(readPaste('', html)).toEqual(readPaste('가\n다\t라'));
});

it('빈 행 태그는 건너뛰고 비어 있는 실제 칸은 남긴다', () => {
	const html = '<table><tr></tr><tr><td></td><td>가</td></tr></table>';
	expect(readPaste('', html)).toEqual(readPaste('\t가'));
});

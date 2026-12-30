import { describe, expect, it } from 'vitest';
import { pastedNumber, readCells } from './paste.values.ts';
import { pasteCells } from './paste.client.ts';

describe('복사한 칸', () => {
	it.each([
		['가\t나\r\n다\t라\r\n', [['가', '나'], ['다', '라']]],
		['\t\t\n\n끝\t', [['', '', ''], [''], ['끝', '']]],
		['"첫\r\n줄"\t"칸\t""둘"""\r끝', [['첫\n줄', '칸\t"둘"'], ['끝']]],
		['a\n\n', [['a'], ['']]],
		['"한\n칸"\n', [['한\n칸']]],
		['  공백  \t3"\n', [['  공백  ', '3"']]]
	] as const)('%j', (raw, rows) => expect(readCells(raw)).toEqual(rows));

	it.each(['"한\n칸', '"a"b\t다'])('따옴표가 맞지 않으면 중단한다 %j', (raw) => {
		expect(readCells(raw)).toMatch(/따옴표/);
	});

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

it('둘째 열부터 새 계열을 만들면 첫 열은 수 칸의 초기값으로 채운다', () => {
	expect(pasteCells({ data: [[1, 2]] }, ['data', 0, 1], number, '3\n4')).toEqual({ data: [[1, 3], [0, 4]] });
});

it('나눈 글이 이미 목록에 있으면 같은 원본을 돌려준다', () => {
	const props = { words: ['앞', '뒤'] };
	expect(pasteCells(props, ['words', 0], text, '앞\n뒤')).toBe(props);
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

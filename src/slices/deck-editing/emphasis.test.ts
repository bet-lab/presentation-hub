import { expect, it } from 'vitest';
import { draftHistory, moveMarks, toggleMark } from './emphasis.client.ts';

const at = '/points/0';
const before = '15분 발표 뒤 15분 토론';
const mark = { at, text: '15분', nth: 2, bold: true } as const;
const other = { ...mark, at: '/points/1' };

it.each([
	['앞에 같은 글 추가', '15분 전\n' + before, [{ ...mark, nth: 3 }]],
	['안의 숫자 교체', '15분 발표 뒤 20분 토론', [{ at, text: '20분', bold: true }]],
	['경계를 걸쳐 교체', '15분 발표 후 토론', []],
	['전부 삭제', '', []],
	['뒤에 글 추가', before + ' 예정', [mark]]
] as const)('%s 때 두 번째만 따라가고 같은 문장의 이웃은 그대로다', (_, after, expected) => {
	const next = moveMarks([mark, other], at, before, after);
	expect(next.filter((item) => item.at === at)).toEqual(expected);
	expect(next.filter((item) => item.at !== at)).toEqual([other]);
});

it('겹치는 차례를 세고 굵기와 강조색을 독립적으로 켜고 끈다', () => {
	const bold = toggleMark([], at, '1000', 2, 4, 'bold');
	expect(bold).toEqual([{ at, text: '00', nth: 2, bold: true }]);
	const both = toggleMark(bold, at, '1000', 2, 4, 'accent');
	expect(both).toEqual([{ ...bold[0], accent: true }]);
	expect(toggleMark(both, at, '1000', 2, 4, 'accent')).toEqual(bold);
	expect(toggleMark(bold, at, '1000', 2, 4, 'bold')).toEqual([]);
});

it('같은 문장의 옆 칸을 고쳐도 첫 칸의 강조는 그대로다', () => {
	expect(moveMarks([mark], other.at, before, '토론')).toEqual([mark]);
});

it('강조를 걸쳐 고치면 공통인 색만 잇고 겹치지 않는 굵기는 남긴다', () => {
	const marks = [{ at, text: '뒤 15분', accent: true as const }, mark];
	const after = '15분 발표 후 20분 토론';
	const start = before.indexOf('뒤');
	const next = moveMarks(marks, at, before, after, [{ start, end: start + 4, insert: '후 20' }]);
	expect(next).toEqual([{ at, text: '분', nth: 2, bold: true }, { at, text: '후 20분', accent: true }]);
});

it('같은 글이 두 번 나오면 가장 가까운 이력을 찾고 새 입력 뒤에는 다시 할 수 없다', () => {
	const history = draftHistory();
	const one = [{ start: before.length, end: before.length, insert: '요' }];
	const two = [...one, { start: 0, end: 3, insert: '새' }];
	const three = [...two, { start: 0, end: 1, insert: '15분' }];
	const a = before + '요', b = a.replace('15분', '새');
	history.add(before, a, one);
	history.add(a, b, two);
	history.add(b, a, three);
	history.add(a, a + '!', [...three, { start: a.length, end: a.length, insert: '!' }]);
	expect(history.restore('historyUndo', a)).toEqual(three);
	expect(history.restore('historyUndo', b)).toEqual(two);
	expect(history.restore('historyUndo', a)).toEqual(one);
	expect(history.restore('historyUndo', before)).toEqual([]);
	expect(history.restore('historyRedo', a)).toEqual(one);
	expect(history.restore('historyRedo', b)).toEqual(two);
	expect(history.restore('historyRedo', a)).toEqual(three);
	expect(history.restore('historyUndo', b)).toEqual(two);
	history.add(b, b + '!', [...two, { start: b.length, end: b.length, insert: '!' }]);
	expect(history.restore('historyRedo', a)).toBeUndefined();
});

it('굵기가 섞인 글은 보통 전부 굵게 하고, 더 굵게 쓸 수 없을 때만 기존 굵기를 걷는다', () => {
	const both = [{ ...mark, accent: true as const }];
	const end = before.length;
	expect(toggleMark(both, at, before, 0, end, 'bold')).toContainEqual({ at, text: before, bold: true });
	expect(toggleMark(both, at, before, 0, end, 'bold', 'clear')).toEqual([{ at, text: '15분', nth: 2, accent: true }]);
});

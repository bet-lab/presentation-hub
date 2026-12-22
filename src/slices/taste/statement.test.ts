import { describe, expect, it } from 'vitest';
import { createTasteStatement, editTasteStatement, readTasteStatement } from './statement.wire.ts';

const file = 'library/statements/numbers.json';
const sets = ['report'];
const source = { v: 1, id: 'numbers', text: '숫자를 크게', basis: 'guess', scope: 'report', from: 'deck-blue' };
const open = { ...source, state: 'open' };

describe('취향 진술', () => {
	it('말한 진술은 확인됨으로, 짐작은 열린 상태로만 만든다', () => {
		expect(createTasteStatement(file, source, sets)).toStrictEqual({ ok: true, value: open });
		const said = { v: 1, id: 'numbers', text: '숫자는 크게', basis: 'said', from: '표지에 관해 한 말' };
		expect(createTasteStatement(file, said, [])).toStrictEqual({ ok: true, value: { ...said, state: 'confirmed' } });
		expect(createTasteStatement(file, { ...source, state: 'confirmed' }, sets).ok).toBe(false);
		expect(readTasteStatement(file, { ...said, state: 'open' }, sets).ok).toBe(false);
		expect(readTasteStatement(file, source, sets).ok).toBe(false);
	});

	it.each(['confirmed', 'rejected'])('짐작을 %s 로 바꾼 뒤 다시 읽어도 상태와 근거가 남는다', (state) => {
		const result = editTasteStatement(file, open, { state }, sets);
		expect(result).toStrictEqual({ ok: true, value: { ...source, state } });
		expect(readTasteStatement(file, result.ok && result.value, sets)).toStrictEqual(result);
		expect(open.state).toBe('open');
	});

	it.each([['guess', 'open'], ['said', 'confirmed'], ['guess', 'rejected']])('%s %s 의 문장을 고쳐 확인한다', (basis, state) => {
		const text = ' 숫자를 제목보다 크게 ';
		const result = editTasteStatement(file, { ...source, basis, state }, { text }, sets);
		expect(result).toStrictEqual({ ok: true, value: { ...source, basis, text, state: 'confirmed' } });
	});

	it.each([{}, null, { text: '  ' }, { state: 'open' }, { state: 'rejected', text: '수정' },
		{ text: '수정', id: 'other' }, { text: '수정', basis: 'said' }, { state: 'confirmed', scope: 'report' },
		{ text: '수정', from: 'site-else' }])('허용하지 않은 수정 %j 거절', (patch) => {
		expect(editTasteStatement(file, open, patch, sets).ok).toBe(false);
	});

	it('사라진 범위는 조회·생성·수정 때 모두 알린다', () => {
		for (const result of [readTasteStatement(file, open, []), createTasteStatement(file, source, []),
			editTasteStatement(file, open, { state: 'confirmed' }, [])]) {
			expect(result).toMatchObject({ ok: false, issues: [{ file, path: '/scope' }] });
		}
	});

	it('다른 경로와 잘못된 필드를 모두 알린다', () => {
		const result = readTasteStatement('library/sets/numbers.json', {
			...open, v: '1', text: '', basis: 'said-it', state: 'opened', from: [], scope: 'missing', extra: 0
		}, sets);
		expect(result.ok ? [] : result.issues.map((issue) => issue.path)).toEqual([
			'/v', '/id', '/text', '/basis', '/from', '/scope', '/state', '/extra'
		]);
	});
});

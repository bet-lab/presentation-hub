import { describe, expect, it } from 'vitest';
import { readRefSet, type RefSetJson } from './set.wire.ts';

const file = 'library/sets/report.json';
const items = [{ id: 'deck-blue', pieces: ['page-1', 'palette'] }, { id: 'taste-lake', pieces: ['cover'] }];
const group: RefSetJson = {
	v: 1, id: 'report', name: '보고서', about: [['독자', '학생'], ['첫 5초', '']],
	members: [{ item: 'taste-lake', piece: 'cover', note: '여백' }, { item: 'deck-blue' },
		{ item: 'deck-blue', piece: 'page-1' }],
	created: { at: '2026-12-22T12:00:00+09:00', how: '직접 엮음' }
};

describe('묶음 파일', () => {
	it('설명과 구성원 순서, 같은 항목의 다른 쓰임과 메모를 보존한다', () => {
		expect(readRefSet(file, group, items)).toStrictEqual({ ok: true, value: group });
	});

	it('다른 항목의 조각과 사라진 항목을 각 자리에서 한 번씩 알린다', () => {
		const result = readRefSet(file, { ...group, members: [
			{ item: 'deck-blue', piece: 'cover' }, { item: 'taste-lake', piece: 'page-1' },
			{ item: 'deck-lost', piece: 'palette' }, { item: 'deck-blue', piece: 'page-2' }
		] }, items);
		expect(result).toMatchObject({ ok: false, issues: [
			{ file, path: '/members/0/piece', rule: 'missing-piece' },
			{ file, path: '/members/1/piece', rule: 'missing-piece' },
			{ file, path: '/members/2/item', rule: 'missing-item' },
			{ file, path: '/members/3/piece', rule: 'missing-piece' }
		] });
	});

	it('필드 오류를 모으고 JSON 포인터의 기호를 이스케이프한다', () => {
		const result = readRefSet(file, {
			...group, v: 2, name: '  ', about: [['독자']], members: [{ item: 'blue', piece: '../1' }],
			created: { at: '어제', how: '' }, 'x~/': 1
		}, items);
		expect(result.ok ? [] : result.issues.map((issue) => issue.path)).toEqual([
			'/v', '/name', '/about/0/1', '/members/0/item', '/members/0/piece', '/created/at', '/created/how', '/x~0~1'
		]);
	});

	it.each(['report.json', 'library/sets/other.json', 'library/sets/../sets/report.json', '/library/sets/report.json'])(
		'경로 %s 를 정리해 받아들이지 않는다', (path) => {
			expect(readRefSet(path, group, items)).toMatchObject({ ok: false, issues: [{ file: path, path: '/id' }] });
		}
	);

	it.each([
		{ about: [['가', '나', '다']] }, { members: [{ item: 'deck-blue', piece: '' }] },
		{ members: [{ item: 'deck-blue', set: 'other' }] }, { members: [{ item: 'deck-blue', note: null }] },
		{ created: { at: '2026-02-29T09:00:00Z', how: '직접' } }, { id: 'a--b' }, { id: 'A' }, { id: '../report' }, { id: '' }, { created: { how: '직접' } }
	])('잘못된 칸 %j 거절', (fields) => {
		const raw = { ...group, ...fields };
		expect(readRefSet(`library/sets/${raw.id}.json`, raw, items).ok).toBe(false);
	});
});

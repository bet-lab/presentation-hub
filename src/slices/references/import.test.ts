/** 합성 목록의 선택 범위, 표시 순서와 프로젝트별 최초 판정을 확인한다. */
import { expect, it } from 'vitest';
import { boardValue, firstMarks, importRows, selectImports } from './import.wire.ts';

const set = {
	id: 'open', name: '첫 장', kind: 'site',
	sections: [{ id: 'a', name: '앞' }, { id: 'b', name: '뒤' }]
};
const effect = {
	kind: 'effect', slug: 'start', name: '시작', source: 'book', url: 'https://example.org/',
	media: { dir: 'clips', poster: 'one.png', clip: 'one.mp4' }, title: '열기', what: '넓어진다', use: '처음',
	tags: { projects: ['first'], set: 'flow' },
	also: [{ project: 'second', set: 'open', section: 'a', notes: { 눈길: '제목' } }]
};
const site = {
	kind: 'site', name: '시작', source: 'book', url: 'https://example.org', notes: { 배치: '한 단' },
	media: { dir: 'stills', poster: 'image.png' }, tags: { projects: ['second', 'third'], set: 'open' }
};
const catalog = {
	sources: [{ id: 'book', date: '2026-01-01', session: '둘러보기', what: '첫 장' }],
	sets: [set, { kind: 'effect', id: 'flow', name: '흐름' }],
	items: [effect, { kind: 'idea', url: '/page' },
		{ ...site, slug: 'end', tags: { ...site.tags, section: 'b' } },
		{ ...site, slug: 'middle', tags: { ...site.tags, section: 'a' } }]
};

it('묶음 순서 안에서 제목을 먼저 따르고 다른 프로젝트의 배치는 원래 항목 다음에 둔다', () => {
	const rows = importRows(catalog);
	expect(rows.map((r) => r.set.id)).toEqual(['open', 'open', 'open', 'open', 'open', 'flow']);
	const selected = selectImports(rows, { set: 'second/open' });
	expect(selected.map((r) => r.markKey)).toEqual(['ref-middle', 'ref-start', 'ref-end']);
	expect(selected[1].entry).toMatchObject({ kind: 'site', media: effect.media, notes: { 눈길: '제목' } });
	expect(selectImports(rows, { item: 'first/fx-start' })[0].entry.kind).toBe('effect');
	expect(selectImports(rows, { item: '시작', set: 'flow' })).toHaveLength(1);
	expect(selectImports(rows, { item: 'third/end' })).toHaveLength(1);
	expect(() => selectImports(rows, { item: 'start' })).toThrow(/겹칩니다/);
	expect(() => selectImports(rows, { item: 'start', set: 'third/open' })).toThrow(/없습니다/);
});

it('다른 종류의 묶음과 같은 프로젝트의 중복, 없는 출처·제목은 고쳐 쓰지 않는다', () => {
	for (const bad of [
		{ ...effect, source: 'missing' }, { ...effect, tags: { ...effect.tags, set: 'open' } },
		{ ...effect, also: [{ ...effect.also[0], section: 'missing' }] }
	]) expect(() => importRows({ ...catalog, items: [bad] })).toThrow();
	expect(() => importRows({ ...catalog, items: [...catalog.items, effect] })).toThrow(/판정 키/);
});

it('판정 방향과 맞는 단어만 처음 선택하며 미정인 경우에도 메모와 다른 까닭을 잃지 않는다', () => {
	const book = { v: 1 as const, like: ['단정함'], dislike: ['복잡함'] };
	for (const like of [1, 0, -1] as const) {
		for (let count = 1; count <= 24; count++) {
			const reasons = Array.from({ length: count }, (_, i) => ['단정함', '복잡함', '새 까닭'][i % 3]);
			const result = firstMarks({ like, reasons, note: '기록' }, book);
			const all = [...(result?.reasons ?? []), ...(result?.note ?? '').split('\n').slice(1)];
			expect(all.toSorted()).toEqual([...new Set(reasons)].toSorted());
			expect(result?.like).toBe(like === 0 ? null : like === 1);
			expect(result?.note?.split('\n')[0]).toBe('기록');
			if (like === -1 && count >= 2) expect(result?.reasons).toEqual(['복잡함']);
		}
	}
	expect(book).toEqual({ v: 1, like: ['단정함'], dislike: ['복잡함'] });
});

it('다른 판이나 잘못된 판정은 거절하고 항목 목록이 생략된 v1은 빈 목록으로 읽는다', () => {
	expect(boardValue({ v: 1, rev: 0 })).toEqual({ v: 1, rev: 0, items: {} });
	for (const raw of [{ v: 2, rev: 1 }, { v: 1, rev: 1, items: { 'ref-a': { like: true } } }]) {
		expect(() => boardValue(raw)).toThrow(/판정/);
	}
});

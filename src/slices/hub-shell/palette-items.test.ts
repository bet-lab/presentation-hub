/** 작업 공간의 참고 명령은 읽은 제목, id와 태그만으로 찾는다. */
import { it, expect } from 'vitest';
import { paletteItemKind, readPaletteItems } from './palette-items.wire.ts';

it('메모와 판정은 팔레트에 남기지 않으며 잘못된 대상은 열지 않는다', () => {
	const item = { id: 'site-blue', title: '푸른 점', tags: ['도입'] };
	expect(readPaletteItems({ items: [{ ...item, marks: { note: '검토' } }] })).toEqual([item]);
	expect(readPaletteItems({ items: [{ ...item, id: 'site-blue/x' }] })).toBeNull();
	expect(readPaletteItems({ items: [] })).toEqual([]);
});

it('id 의 앞 낱말로 자료의 종류를 적는다', () => {
	expect(['site-blue', 'deck-a-2026', 'effect-x', 'asset-one', 'taste-calm'].map(paletteItemKind)).toEqual(['사이트', '발표 자료', '효과', '애셋', '취향']);
});

import { expect, it } from 'vitest';
import { checkReference, formatReference, parseReference } from '../../src/slices/requests/index.ts';
import { createTasteStatement, editTasteStatement, readRefSet, readTasteStatement } from '../../src/slices/taste/index.ts';

// 각 슬라이스가 받는 JSON을 연결한다. 원래 항목에서 읽은 조각 목록은 배선이 같은 커밋에서 넘긴다.
const items = [
	{ id: 'site-green', pieces: [] }, { id: 'deck-green', pieces: ['palette', 'page-1'] },
	{ id: 'taste-green', pieces: ['heading'] }, { id: 'asset-green', pieces: [] }, { id: 'effect-green', pieces: [] }
];
const file = 'library/sets/green.json';
const group = {
	v: 1, id: 'green', name: '초록', about: [['독자', '학생']],
	members: [
		{ item: 'taste-green', piece: 'heading' }, { item: 'deck-green', piece: 'page-1' },
		{ item: 'site-green' }, { item: 'asset-green' }, { item: 'effect-green' }
	],
	created: { at: '2026-12-22T00:00:00Z', how: '직접 엮음' }
};

it('묶음의 항목·조각을 그대로 복사하고 읽는다', () => {
	const checked = readRefSet(file, group, items);
	if (!checked.ok) throw new Error(JSON.stringify(checked.issues));
	const catalog = { items, sets: [checked.value.id], themes: ['green--dark'] };
	const targets = [...checked.value.members, { set: checked.value.id }, { theme: 'green--dark' }];
	const texts = targets.map(formatReference);
	expect(texts).toEqual([
		'item:taste-green/heading', 'item:deck-green/page-1', 'item:site-green',
		'item:asset-green', 'item:effect-green', 'set:green', 'theme:green--dark'
	]);
	expect(texts.map(parseReference)).toStrictEqual(targets);
	for (const text of texts) expect(checkReference(parseReference(text), catalog)).toBeNull();
});

it('항목과 조각의 관계가 바뀌면 묶음과 요청이 같은 조각을 거절한다', () => {
	const changed = items.map((item) => item.id === 'deck-green' ? { ...item, pieces: ['palette'] } : item);
	expect(readRefSet(file, group, changed)).toMatchObject({ ok: false, issues: [{ path: '/members/1/piece' }] });
	expect(checkReference(parseReference('item:deck-green/page-1'), { items: changed, sets: [], themes: [] }))
		.toMatchObject({ path: '/piece' });
});

it('묶음에 한정한 진술은 고쳐 쓴 뒤에도 같은 범위에만 속한다', () => {
	const path = 'library/statements/title.json';
	const sets = [group.id];
	const raw = { v: 1, id: 'title', text: '제목을 크게', from: 'taste-green', scope: group.id, basis: 'guess' };
	const created = createTasteStatement(path, raw, sets);
	if (!created.ok) throw new Error(JSON.stringify(created.issues));
	const edited = editTasteStatement(path, created.value, { text: '제목을 두 줄 이내로' }, sets);
	if (!edited.ok) throw new Error(JSON.stringify(edited.issues));
	const stored: unknown = JSON.parse(JSON.stringify(edited.value));
	expect(readTasteStatement(path, stored, sets)).toStrictEqual({
		ok: true, value: { ...raw, text: '제목을 두 줄 이내로', state: 'confirmed' }
	});
	expect(readTasteStatement(path, stored, ['other'])).toMatchObject({ ok: false, issues: [{ path: '/scope' }] });
});

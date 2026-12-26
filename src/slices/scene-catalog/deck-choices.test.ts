import { expect, test } from 'vitest';
import { insertAddress, readDeckChoices } from './deck-choices.wire.ts';

test('덱을 제목으로 고르게 하고, 제목이 비었으면 id 를, 겹치면 id 를 함께 적는다', () => {
	const decks = [
		{ id: 'rules', title: '작은 규칙', theme: 'default', segmentCount: 4, scenes: ['title', 'chart'] },
		{ id: 'talk-a', title: '여름 발표', scenes: [] }, { id: 'talk-b', title: '여름 발표', scenes: [] }, { id: 'blank', title: ' ', scenes: [] }
	];
	expect(readDeckChoices({ generation: 'one', decks, unreadable: [] })).toEqual([
		{ id: 'rules', name: '작은 규칙', scenes: ['title', 'chart'] },
		{ id: 'talk-a', name: '여름 발표 (talk-a)', scenes: [] }, { id: 'talk-b', name: '여름 발표 (talk-b)', scenes: [] },
		{ id: 'blank', name: 'blank', scenes: [] }
	]);
});

test('덱 목록이 아니면 던진다', () => {
	expect(() => readDeckChoices({ message: '닫혔다' })).toThrow();
	expect(() => readDeckChoices({ decks: [{ id: 'rules' }] })).toThrow();
});

test('편집기 주소에 장면 id 를 물음으로 싣는다', () => {
	expect(insertAddress('/w/draft/decks/rules/edit', 'chart--dense')).toBe('/w/draft/decks/rules/edit?scene=chart--dense');
});

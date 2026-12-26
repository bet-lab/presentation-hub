import { expect, test } from 'vitest';
import { chosenDeck, insertAddress, readDeckChoices } from './deck-choices.wire.ts';

test('덱을 제목으로 고르게 하고, 제목이 비었으면 id 를, 겹치면 id 를 함께 적는다', () => {
	const [look, wide] = [{ theme: 'default', canvas: { w: 1280, h: 720 } }, { theme: 'night', canvas: { w: 1280, h: 800 } }];
	const decks = [
		{ id: 'rules', title: '작은 규칙', ...wide, segmentCount: 4, scenes: ['title', 'chart'] },
		{ id: 'talk-a', title: '여름 발표', ...look, scenes: [] }, { id: 'talk-b', title: '여름 발표', ...look, scenes: [] }, { id: 'blank', title: ' ', ...look, scenes: [] }
	];
	const plain = { scenes: [], theme: 'default', ratio: '16:9' };
	expect(readDeckChoices({ generation: 'one', decks, unreadable: [] })).toEqual([
		{ id: 'rules', name: '작은 규칙', scenes: ['title', 'chart'], theme: 'night', ratio: '16:10' },
		{ id: 'talk-a', name: '여름 발표 (talk-a)', ...plain }, { id: 'talk-b', name: '여름 발표 (talk-b)', ...plain },
		{ id: 'blank', name: 'blank', ...plain }
	]);
});

test('덱 목록이 아니면 던진다', () => {
	expect(() => readDeckChoices({ message: '닫혔다' })).toThrow();
	expect(() => readDeckChoices({ decks: [{ id: 'rules' }] })).toThrow();
});

test('주소의 덱을 고르고, 덱이 하나뿐이면 고르지 않아도 그 덱이다', () => {
	const [rules, talk] = [{ id: 'rules' }, { id: 'talk' }];
	expect(chosenDeck([rules, talk], 'talk')).toBe(talk);
	for (const wanted of [null, 'gone']) {
		expect(chosenDeck([rules, talk], wanted)).toBeUndefined();
		expect(chosenDeck([rules], wanted)).toBe(rules);
		expect(chosenDeck([], wanted)).toBeUndefined();
	}
});

test('편집기 주소에 장면 id 를 물음으로 싣는다', () => {
	expect(insertAddress('/w/draft/decks/rules/edit', 'chart--dense')).toBe('/w/draft/decks/rules/edit?scene=chart--dense');
});

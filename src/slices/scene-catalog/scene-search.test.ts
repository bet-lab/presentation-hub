import { describe, expect, test } from 'vitest';
import { chosenScope, deckScope, findScenes, indexScenes } from './scene-search.client.ts';

const scenes = [
	{ id: 'chart--dense', name: '촘촘한 차트', base: true, preview: { title: '차오르는 물' } },
	{ id: 'map', name: 'Buildings sorted by similarity', base: false, preview: { titles: ['두 그림을 나란히'], pick: 4, photo: { image: 'media:ab12', name: '굴뚝' } } },
	{ id: 'metric-cards', name: '지표 카드', base: false, preview: null },
	{ id: 'two-column', name: '두 단', base: true, preview: {} }
];
const decks = [
	{ id: 'talk', name: '여름 발표', scenes: ['map', 'two-column', 'gone'] },
	{ id: 'empty', name: '빈 덱', scenes: [] }
];
const playable = new Set(['map', 'two-column']);
const found = (query: string, scope = '') => findScenes(indexScenes(scenes, decks), { query, scope, playable }).map((scene) => scene.id);

describe('장면 찾기', () => {
	test('이름이나 id 의 한 토막으로 찾고, 대소문자를 가리지 않는다', () => {
		expect(found('차트')).toEqual(['chart--dense']);
		expect(found('CARDS')).toEqual(['metric-cards']);
	});

	test('빈칸으로 나눈 낱말이 모두 있으면 차례가 달라도, 이름과 id 에 나뉘어 있어도 찾는다', () => {
		expect(found('차트 촘촘')).toEqual(['chart--dense']);
		expect(found('column two')).toEqual(['two-column']);
		expect(found('지표 metric')).toEqual(['metric-cards']);
		expect(found('지표 차트')).toEqual([]);
	});

	test('비었거나 빈칸뿐이면 차례 그대로 모두 맞는다', () => {
		expect(found('')).toEqual(scenes.map(({ id }) => id));
		expect(found('  ')).toHaveLength(4);
	});

	test('자모로 풀린 한글도 같은 글로 본다', () => {
		expect(found('차트'.normalize('NFD'))).toEqual(['chart--dense']);
		expect(findScenes(indexScenes([{ ...scenes[0], name: '표지'.normalize('NFD') }], decks), { query: '표지', scope: '', playable })).toHaveLength(1);
	});

	test('영어 이름이어도 미리보기에 든 글로 찾는다. 파일 참조와 수는 글로 세지 않는다', () => {
		expect(found('굴뚝')).toEqual(['map']);
		expect(found('나란히 sorted')).toEqual(['map']);
		expect(found('ab12')).toEqual([]);
		expect(found('4')).toEqual([]);
	});

	test('쓰는 덱의 제목으로 찾는다', () => {
		expect(found('여름')).toEqual(['map', 'two-column']);
	});

	test('이름이 맞은 장면이 글만 맞은 장면보다 먼저 온다', () => {
		expect(found('두')).toEqual(['two-column', 'map']);
	});
});

describe('찾는 범위', () => {
	test('여러 번 쓴 덱도 한 번만 세고, 쓰는 덱이 없는 항목을 따로 찾는다', () => {
		const index = indexScenes(scenes, [{ ...decks[0], scenes: ['map', 'map'] }]);
		expect(index.usage.get('map')).toHaveLength(1);
		expect(found('', 'used')).toEqual(['map', 'two-column']);
		expect(found('카드', 'unused')).toEqual(['metric-cards']);
		expect(found('여름', 'unused')).toEqual([]);
	});
	test('재생 가능한 컴포넌트만 남기고 그 안에서 검색한다', () => {
		expect(chosenScope('playable', [])).toBe('playable');
		expect(found('', 'playable')).toEqual(['map', 'two-column']);
		expect(found('두 단', 'playable')).toEqual(['two-column']);
		expect(found('차트', 'playable')).toEqual([]);
	});
	test('기본 장면이나 덱 하나가 쓰는 장면만 남기고, 그 안에서 찾는다', () => {
		expect(found('', 'base')).toEqual(['chart--dense', 'two-column']);
		expect(found('', deckScope('talk'))).toEqual(['map', 'two-column']);
		expect(found('두 단', deckScope('talk'))).toEqual(['two-column']);
		expect(found('차트', deckScope('talk'))).toEqual([]);
	});

	test('주소의 범위가 없는 덱이거나 모르는 값이면 전체다. 이름이 base 인 덱도 기본 장면과 섞이지 않는다', () => {
		expect(chosenScope(deckScope('talk'), decks)).toBe('deck-talk');
		expect(chosenScope('base', [])).toBe('base');
		for (const wanted of [null, '', 'talk', deckScope('gone')]) expect(chosenScope(wanted, decks)).toBe('');
		expect(chosenScope(deckScope('base'), [{ id: 'base', name: '바탕', scenes: [] }])).toBe('deck-base');
	});
});

/** 덮어쓰기가 버릴 내용을 말하는 두 덱의 견주기를 공개 함수로 확인한다. */
import { expect, it } from 'vitest';
import { deckDifference, differenceLines, type DeckDifference } from './deck-difference.wire.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';

const segment = (id: string, title = id): SegmentJson => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] });
const deck = (...segments: SegmentJson[]): DeckJson => ({ v: 1, id: 'demo', title: '책', canvas: { w: 1280, h: 720 }, theme: 'default', segments });
const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => segment(id));
const none = { added: [], removed: [], changed: [], moved: [], settings: [] };

it('맨 앞에 하나를 끼우면 번호만 밀린 구간은 옮긴 것으로 세지 않는다', () => {
	expect(deckDifference(deck(a, b, c), deck(d, a, b, c))).toEqual({ ...none, added: ['d'] });
});

it('두 구간을 맞바꾸면 하나만 옮긴 것이다', () => {
	const found = deckDifference(deck(a, b, c), deck(a, c, b));
	expect(found.moved).toHaveLength(1);
	expect(found).toEqual({ ...none, moved: found.moved });
});

it('글을 고치며 옮기면 고침과 옮김 두 곳에 든다', () => {
	expect(deckDifference(deck(a, b, c, d), deck(b, c, d, segment('a', '새 글'))))
		.toEqual({ ...none, changed: ['a'], moved: ['a'] });
});

it('더함·고침·옮김은 뒤 덱의 차례로, 뺌은 앞 덱의 차례로 적는다', () => {
	const before = deck(a, b, c, d);
	const after = deck(segment('y'), segment('c', '셋'), segment('x'), segment('b', '둘'));
	expect(deckDifference(before, after)).toEqual({
		added: ['y', 'x'], removed: ['a', 'd'], changed: ['c', 'b'], moved: ['b'], settings: []
	});
});

it('덱 설정은 덱 파일의 차례대로 이름만 적고, 열쇠 차례만 다른 값은 같다', () => {
	const before: DeckJson = { ...deck(a), derivedFrom: 'old', pageFrame: true };
	const after: DeckJson = { ...deck(a), title: '새 책', canvas: { h: 800, w: 1280 }, theme: 'dark' };
	expect(deckDifference(before, after).settings).toEqual(['title', 'canvas', 'theme', 'derivedFrom', 'pageFrame']);
	const reordered: DeckJson = { ...deck(a), canvas: { h: 720, w: 1280 }, segments: [{ beats: [], props: { title: 'a' }, seed: 1, sceneVersion: 1, scene: 'title', id: 'a' }] };
	expect(deckDifference(deck(a), reordered)).toEqual(none);
});

it('같은 덱이면 모두 비었다', () => {
	expect(deckDifference(deck(a, b), structuredClone(deck(a, b)))).toEqual(none);
});

it('확인 창의 줄은 구간마다 하나씩 다섯 줄까지이고 나머지는 수만 센다', () => {
	const found: DeckDifference = {
		changed: ['a', 'b'], added: ['c', 'd'], removed: ['e'], moved: ['a', 'f', 'g'], settings: ['title', 'canvas']
	};
	expect(differenceLines(found, (id) => id.toUpperCase())).toEqual({
		lines: ['「A」 고침 · 옮김', '「B」 고침', '「C」 더함', '「D」 더함', '「E」 뺌'], more: 2, settings: '덱 제목 · 화면 비율'
	});
});

/** 덮어쓰기가 버릴 내용을 말하는 두 덱의 견주기를 공개 함수로 확인한다. */
import { expect, it } from 'vitest';
import { deckDifference, differenceLines, textDifference, type DeckDifference } from './deck-difference.wire.ts';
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

it('버전만 달라진 구간은 보이는 모습이 그대로임을 가르고, 함께 달라졌으면 둘 다 적는다', () => {
	const used = { id: 'now', name: '지금 것', use: true as const };
	const kept = (title: string) => ({ ...segment('old', title), name: '옛것' });
	const versioned = (id: string, title: string, old: string): SegmentJson => ({ ...segment(id, title), takes: [kept(old), used] });
	const before = deck(a, b, c, versioned('d', 'd', '옛 글'));
	const after = deck(versioned('b', 'b', '옛 글'), versioned('a', '새 글', '옛 글'), c, versioned('d', 'd', '더 옛 글'));
	const found = deckDifference(before, after);
	expect(found).toMatchObject({ changed: ['b', 'a', 'd'], takes: [{ id: 'b', look: false }, { id: 'a', look: true }, { id: 'd', look: false }] });
	expect(differenceLines({ ...found, moved: ['b'] }, (id) => id).lines).toEqual([
		'「b」 버전 바뀜 · 옮김 · 보이는 모습은 그대로', '「a」 고침 · 버전 바뀜', '「d」 버전 바뀜 · 보이는 모습은 그대로'
	]);
	// 버전을 건드리지 않은 고침에는 버전을 적지 않는다
	expect(deckDifference(after, deck(...after.segments.slice(0, 3), versioned('d', '새 글', '더 옛 글')))).toEqual({ ...none, changed: ['d'] });
});

it('앞 덱이 없으면 모든 구간을 더한 것이고 설정은 바뀐 것이 없다', () => {
	expect(deckDifference(null, deck(b, a))).toEqual({ ...none, added: ['b', 'a'] });
	expect(deckDifference(null, deck())).toEqual(none);
});

it('원문끼리 견줄 때 지금 형식에 없는 값은 견주고, 어느 쪽이든 덱의 꼴로 읽을 수 없으면 null이다', () => {
	const now = JSON.stringify(deck(a, b));
	expect(textDifference(null, now)).toEqual({ ...none, added: ['a', 'b'] });
	const old = JSON.stringify({ v: 0, title: '책', canvas: { w: 1280, h: 720 }, theme: 'default', old: true, segments: [{ id: 'a' }] });
	expect(textDifference(old, now)).toEqual({ ...none, added: ['b'], changed: ['a'] });
	for (const bad of ['', '<<<<<<<', 'null', '[]', '{}', '{"segments":{}}', '{"segments":[null]}', '{"segments":[{"id":1}]}']) {
		expect(textDifference(bad, now), bad).toBeNull();
		expect(textDifference(now, bad), bad).toBeNull();
	}
});

it('확인 창의 줄은 구간마다 하나씩 다섯 줄까지이고 나머지는 수만 센다', () => {
	const found: DeckDifference = {
		changed: ['a', 'b'], added: ['c', 'd'], removed: ['e'], moved: ['a', 'f', 'g'], settings: ['title', 'canvas']
	};
	expect(differenceLines(found, (id) => id.toUpperCase())).toEqual({
		lines: ['「A」 고침 · 옮김', '「B」 고침', '「C」 더함', '「D」 더함', '「E」 뺌'], more: 2, settings: '덱 제목 · 화면 비율'
	});
});

/** 지난 판으로 되돌리는 두 연산. 덱 전체는 그 판의 바이트로, 구간 하나는 나머지를 두고 돌아가야 한다. */
import { describe, expect, it } from 'vitest';
import {
	applyEdit, formatDeck, type DeckJson, type EditJson, type SceneMetaListJson, type SegmentJson
} from './index.ts';
import { lookOf } from './takes.client.ts';

const scenes: SceneMetaListJson = { scenes: ['title', 'other'].map((id) => ({
	id, version: 1, name: id, kind: 'continuous', fields: { title: { kind: 'text', label: '제목', description: null } },
	anchors: [], beats: null, beatDur: 500, continuable: true, variantOf: null
})) };
const segment = (id: string, change: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: [], ...change });
const deck = (segments: SegmentJson[], change: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id: 'demo', title: '책', canvas: { w: 1280, h: 720 }, theme: 'day', segments, ...change });
const ids = ({ segments }: DeckJson) => segments.map(({ id }) => id);

const applied = (now: DeckJson, op: EditJson) => {
	const result = applyEdit(now, op, scenes);
	if (!result.ok) throw new Error(JSON.stringify(result.errors));
	return result;
};
const one = (now: DeckJson, then: DeckJson, id: string) => applied(now, { kind: 'restoreSegment', deck: then, id }).deck;
const refused = (now: DeckJson, op: EditJson) => {
	const result = applyEdit(now, op, scenes);
	return result.ok ? null : result.errors.map(({ rule }) => rule);
};

describe('덱 전체를 지난 판으로', () => {
	const then = deck([segment('a', { notes: '처음' }), segment('b', { canvas: { w: 1280, h: 800 } })], { type: { scale: 1.2 }, derivedFrom: 'older' });
	const now = deck([segment('c'), segment('a', { props: { title: '고침' } })], {
		title: '새 책', canvas: { w: 1280, h: 800 }, theme: 'night', pageFrame: true
	});

	it('구간과 덱 설정이 모두 그 판의 것이 되고 파일도 그 판의 바이트와 같다', () => {
		const result = applied(now, { kind: 'restoreDeck', deck: then });
		expect(result.deck).toStrictEqual(then);
		expect(formatDeck(result.deck)).toBe(formatDeck(then));
		expect(formatDeck(applyBack(result))).toBe(formatDeck(now));
	});

	it('다른 덱의 판으로는 되돌리지 않는다', () => {
		expect(refused(now, { kind: 'restoreDeck', deck: { ...then, id: 'else' } })).toEqual(['deck-shape']);
		expect(refused(now, { kind: 'restoreSegment', deck: { ...then, id: 'else' }, id: 'a' })).toEqual(['deck-shape']);
	});
});

function applyBack({ deck: next, inverse }: ReturnType<typeof applied>) {
	const back = applyEdit(next, inverse, scenes);
	if (!back.ok) throw new Error(JSON.stringify(back.errors));
	return back.deck;
}

describe('구간 하나를 지난 판으로', () => {
	it('지금 덱에 있으면 그 자리에서 값만 그 판의 것이 되고 나머지는 그대로다', () => {
		const old = segment('b', { beats: [{ at: 0.5, notes: '멈춤' }], notes: '처음', adjust: [{ at: '/title', size: 40 }] });
		const then = deck([old, segment('a')], { title: '옛 책' });
		const now = deck([segment('a', { props: { title: '고침' } }), segment('b', { scene: 'other' }), segment('c')]);
		const result = applied(now, { kind: 'restoreSegment', deck: then, id: 'b' });
		expect(result.deck).toStrictEqual({ ...now, segments: now.segments.with(1, old) });
		expect(formatDeck(applyBack(result))).toBe(formatDeck(now));
	});

	it('지금 덱에 없으면 그 판에서 앞에 있던 구간들 가운데 가장 뒤에 있는 것 뒤에 들어간다', () => {
		const then = deck(['a', 'b', 'c', 'd'].map((id) => segment(id)));
		expect(ids(one(deck(['b', 'x', 'a', 'd'].map((id) => segment(id))), then, 'c'))).toEqual(['b', 'x', 'a', 'c', 'd']);
		expect(ids(one(deck(['x', 'd'].map((id) => segment(id))), then, 'c'))).toEqual(['c', 'x', 'd']);
		expect(ids(one(deck([]), then, 'c'))).toEqual(['c']);
	});

	it('그 판에 없는 구간은 되돌릴 것이 없다', () => {
		expect(refused(deck([segment('a')]), { kind: 'restoreSegment', deck: deck([segment('b')]), id: 'a' })).toEqual(['segment-not-found']);
	});

	it('그 판의 덱 비율이 지금과 다르면 만든 비율을 적고, 지금과 같은 비율로 만든 구간은 적지 않는다', () => {
		const high = { w: 1280, h: 800 } as const;
		const wide = { w: 1280, h: 720 } as const;
		const then = deck([segment('a'), segment('b', { canvas: wide })], { canvas: high });
		const now = deck([segment('a', { notes: '새' }), segment('b', { notes: '새' })]);
		expect(one(now, then, 'a').segments[0]).toStrictEqual(segment('a', { canvas: high }));
		expect(one(now, then, 'b').segments[1]).toStrictEqual(segment('b'));
		const fitted = segment('a', { canvas: { ...high, fit: 'redraw' } });
		expect(one(now, deck([fitted]), 'a').segments[0]).toStrictEqual(fitted);
	});
});

describe('버전이 있는 구간을 지난 판으로', () => {
	const kept = (id: string, change: Partial<SegmentJson> = {}) => ({ id, name: id, ...lookOf(segment('b', { props: { title: id }, ...change })) });
	const takes = (...rows: ReturnType<typeof kept>[]): SegmentJson['takes'] => [...rows, { id: 'used', name: '쓰는 것', use: true }];

	it('그 판에 있던 버전까지 그대로 돌아오고 그 뒤에 만든 버전은 그 판의 것으로 바뀐다', () => {
		const old = segment('b', { takes: takes(kept('첫째')) });
		const then = deck([segment('a'), old]);
		const now = deck([segment('a'), segment('b', { notes: '새', takes: takes(kept('첫째'), kept('둘째')) })]);
		expect(one(now, then, 'b').segments[1]).toStrictEqual(old);
	});

	it('그 판의 덱 비율이 지금과 다르면 남겨 둔 버전에도 저마다 만든 비율을 적는다', () => {
		const high = { w: 1280, h: 800 } as const;
		const wide = { w: 1280, h: 720 } as const;
		const then = deck([segment('b', { takes: takes(kept('높게'), kept('넓게', { canvas: wide }), kept('다시', { canvas: { ...high, fit: 'redraw' } })) })], { canvas: high });
		const [back] = one(deck([segment('b')]), then, 'b').segments;
		expect(back.canvas).toStrictEqual(high);
		expect(back.takes).toStrictEqual(takes(kept('높게', { canvas: high }), kept('넓게'), kept('다시', { canvas: { ...high, fit: 'redraw' } })));
	});
});

describe('이어진 구간 하나를 지난 판으로', () => {
	const pair = (change: Partial<SegmentJson> = {}) => [
		segment('a', { props: { title: '함께' }, part: 'pair', range: [0, 0.5], ...change }),
		segment('b', { props: { title: '함께' }, part: 'pair', range: [0.5, 1], ...change })
	];
	const now = deck([...pair(), segment('c')]);
	const back = (then: DeckJson, id = 'a', from = now) => refused(from, { kind: 'restoreSegment', deck: then, id });

	it.each<[string, Partial<SegmentJson>]>([
		['내용', { props: { title: '옛 글' } }], ['장면', { scene: 'other' }], ['씨앗', { seed: 2 }], ['출처', { source: '지도' }],
		['만든 비율', { canvas: { w: 1280, h: 800 } }], ['덧씌운 값', { adjust: [{ at: '/title', size: 40 }] }]
	])('묶음이 나누어 쓰는 %s이 다르면 하나만 되돌리지 않는다', (_, change) => {
		expect(back(deck(pair(change)))).toEqual(['linked-segment']);
	});

	it('나눈 자리가 다르거나 나누기 전의 판이면 하나만 되돌리지 않는다', () => {
		const [a, b] = pair();
		if (!a || !b) throw new Error('묶음의 구간이 둘이 아니다');
		expect(back(deck([{ ...a, range: [0, 0.3] }, { ...b, range: [0.3, 1] }]))).toEqual(['linked-segment']);
		expect(back(deck([segment('a', { props: { title: '함께' } })]))).toEqual(['linked-segment']);
		expect(back(deck(pair()), 'a', deck([segment('a', { props: { title: '함께' } }), b]))).toEqual(['linked-segment']);
	});

	it('묶음이 나누어 쓰지 않는 멈춤점과 노트만 다르면 하나만 되돌린다', () => {
		const [a, b] = pair();
		if (!a || !b) throw new Error('묶음의 구간이 둘이 아니다');
		const old = { ...a, notes: '옛 노트', beats: [{ at: 0.2 }] };
		expect(one(now, deck([old, b]), 'a').segments).toStrictEqual([old, b, segment('c')]);
	});

	it('나머지가 덱에 없으면 묶음에 있던 구간도 하나만 되돌린다', () => {
		expect(ids(one(deck([segment('c')]), deck(pair({ props: { title: '옛 글' } })), 'a'))).toEqual(['a', 'c']);
	});

	it('빠진 구간은 남은 구간과 나누어 쓰는 값이 같을 때만 돌아온다', () => {
		const [, b] = pair();
		if (!b) throw new Error('묶음의 구간이 둘이 아니다');
		expect(ids(one(deck([b]), deck(pair()), 'a'))).toEqual(['a', 'b']);
		expect(back(deck(pair({ props: { title: '옛 글' } })), 'a', deck([b]))).toEqual(['linked-segment']);
	});

	it('빠진 뒤에 남은 구간이 그 자리까지 맡거나 다시 나뉘었으면, 겹치므로 하나만 되돌리지 않는다', () => {
		const then = deck(pair());
		const left = applied(then, { kind: 'remove', ids: ['b'] }).deck;
		expect(ids(one(left, then, 'b'))).toEqual(['a', 'b']);
		const wide = applied(left, { kind: 'setRange', id: 'a', range: [0, 1] }).deck;
		expect(back(then, 'b', wide)).toEqual(['linked-segment']);
		// 남은 구간의 범위가 그대로여도, 그 판에 없던 구간이 빠진 자리를 맡고 있을 수 있다
		const other = deck([...left.segments, segment('n', { props: { title: '함께' }, part: 'pair', range: [0.5, 1] })]);
		expect(back(then, 'b', other)).toEqual(['linked-segment']);
	});
});

it('한 장만 되돌리면 지금 구역에 남고 지금 구역이 없으면 지난 구역을 붙이지 않는다', () => {
	const then = deck([segment('a', { section: 'past', notes: '예전' })]);
	for (const now of [segment('a', { section: 'now' }), segment('a')]) {
		expect(one(deck([now]), then, 'a').segments).toEqual([{ ...now, notes: '예전' }]);
	}
	expect(one(deck([segment('b')]), then, 'a').segments[0]).toEqual(then.segments[0]);
});

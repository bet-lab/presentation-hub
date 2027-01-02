import { expect, it } from 'vitest';
import { planConflict } from './conflict-plan.client.ts';
import { mergeDecks, startingDeck } from './deck-merge.client.ts';
import { applyEdit, copySegments, type EditJson } from './edit.client.ts';
import { markGap, restIndex, sectionStep } from './segment-order.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';

const scenes = { scenes: [{
	id: 'board', name: '보드', version: 1, kind: 'continuous' as const, continuable: true,
	fields: { title: { kind: 'text' as const, label: '제목', description: null } }, anchors: [], beats: [0.5, 1], beatDur: 700, variantOf: null
}] };
const deck: DeckJson = {
	v: 1, id: 'book', title: '강의', canvas: { w: 1280, h: 720 }, theme: 'default',
	sections: [{ id: 'one', name: '도입' }, { id: 'two', name: '결과' }],
	runs: [{ id: 'short', name: '짧게', segments: ['b', 'a'] }],
	segments: [...'abcd'].map((id, seed): SegmentJson => ({
		id, scene: 'board', sceneVersion: 1, seed, props: { title: id }, beats: [{ at: 0.5 }, { at: 1 }], notes: id,
		...(seed < 2 ? { section: 'one' } : seed === 2 ? { section: 'two', skip: true } : {})
	}))
};
function change(op: EditJson, before = deck) {
	const result = applyEdit(before, op, scenes);
	if (!result.ok) throw new Error(JSON.stringify(result.errors));
	const back = applyEdit(result.deck, result.inverse, scenes);
	expect(back.ok && back.deck).toStrictEqual(before);
	return result.deck;
}
const membership = (value: DeckJson) => value.segments.map(({ section }) => section);

it('연속한 장만 묶고 이름을 고친 뒤 풀어도 연결과 제외, 구성은 그대로다', () => {
	const split = change({ kind: 'split', id: 'a', newId: 'e', at: 0.5, part: 'pair' });
	expect(membership(split)).toEqual(['one', 'one', 'one', 'two', undefined]);
	const create = { kind: 'groupSection', ids: ['a', 'e'], id: 'new', name: '머리' } as const;
	for (const ids of [['a', 'b'], ['a', 'a'], [], ['gone']]) expect(applyEdit(split, { ...create, ids }, scenes).ok).toBe(false);
	const grouped = change({ ...create, ids: ['a', 'e'] }, split);
	const named = change({ kind: 'renameSection', id: 'new', name: '서론' }, grouped);
	expect(named.sections?.at(-1)?.name).toBe('서론');
	const loose = change({ kind: 'ungroupSection', id: 'new' }, named);
	expect(loose).toEqual({ ...split, segments: split.segments.map((row, i) => i < 2 ? { ...row, section: undefined } : row) });
});

it('마지막 장을 빼는 편집에서만 구역을 없애고 한 번에 복구한다', () => {
	const before = { ...deck, sections: [...deck.sections ?? [], { id: 'empty', name: '남겨 둔 이름' }] };
	const after = change({ kind: 'remove', ids: ['c'] }, before);
	expect(change({ kind: 'restoreSegment', deck: before, id: 'c' }, after).sections).toContainEqual({ id: 'two', name: '결과' });
	expect(after.sections?.map(({ id }) => id)).toEqual(['one', 'empty']);
	expect(change({ kind: 'remove', ids: ['a', 'b', 'c'] }).sections).toBeUndefined();
	const merged = change({ kind: 'mergeTakes', id: 'a', ids: ['a', 'c'], made: '2026-12-30', commit: null });
	expect(merged.sections).toEqual(deck.sections?.slice(0, 1));
	expect(merged.segments[0].section).toBe('one');
	expect(merged.segments[0].takes?.every((take) => !('section' in take))).toBe(true);
});

it('새 장과 일부 이동은 바로 앞 구역에 넣고 구역 단위 이동은 이름과 내부 순서를 지킨다', () => {
	const add = { kind: 'insert', id: 'e', scene: 'board', seed: 1, props: { title: '새 장' } } as const;
	expect(change({ ...add, index: 2 }).segments[2].section).toBe('one');
	expect(change({ ...add, index: 0 }).segments[0].section).toBeUndefined();
	expect(membership(change({ kind: 'move', ids: ['b'], index: 2 }))).toEqual(['one', 'two', 'two', undefined]);
	const moved = change({ kind: 'move', ids: ['b', 'a'], index: 1 });
	expect(moved.segments.map(({ id }) => id)).toEqual(['c', 'a', 'b', 'd']);
	expect(membership(moved)).toEqual(['two', 'one', 'one', undefined]);
});

it('같은 덱은 복사한 소속, 다른 덱은 받는 곳에 정의된 구역만 잇는다', () => {
	const copied = copySegments(deck, ['a', 'c']);
	if (!copied.ok) throw new Error('복사 실패');
	const op = { kind: 'duplicate' as const, ids: ['e', 'f'], index: 4, parts: [], clip: copied.clip };
	expect(membership(change(op)).slice(4)).toEqual(['one', 'two']);
	const other = { ...deck, id: 'else', sections: deck.sections?.slice(0, 1) };
	expect(membership(change(op, other)).slice(4)).toEqual(['one', undefined]);
});

it('한 장의 소속 변경과 다른 쪽의 노트는 합치고 서로 다른 소속은 충돌로 둔다', () => {
	const mine = change({ kind: 'move', ids: ['b'], index: 2 });
	const notes = change({ kind: 'setNotes', id: 'b', notes: '발표' });
	expect(mergeDecks(deck, mine, notes)?.segments[2]).toMatchObject({ id: 'b', section: 'two', notes: '발표' });
	const other = change({ kind: 'move', ids: ['b'], index: 3 });
	expect(mergeDecks(deck, mine, other)).toBeNull();
});

it('따로 한 장씩 지워서 합친 뒤 비는 구역도 정리한다', () => {
	const mine = change({ kind: 'remove', ids: ['a'] });
	const other = change({ kind: 'remove', ids: ['b'] });
	expect(mergeDecks(deck, mine, other)?.sections).toEqual(deck.sections?.slice(1));
});

it('없앤 구역에 다른 쪽이 장을 더하면 자동으로 이름을 잃지 않는다', () => {
	const mine = change({ kind: 'ungroupSection', id: 'one' });
	const other = change({ kind: 'insert', id: 'e', scene: 'board', seed: 1, props: { title: '새 장' }, index: 2 });
	expect(mergeDecks(deck, mine, other)?.sections?.[0]).toEqual(deck.sections?.[0]);
	const conflict = planConflict(deck, mine, other, { commit: null, sceneOf: ({ scene }) => scene });
	expect(conflict.resolve(new Map())?.segments[2]).toMatchObject({ id: 'e', section: 'one' });
});

it('다른 쪽이 같은 장의 소속을 다르게 고르면 자동으로 덮어쓰지 않는다', () => {
	const mine = change({ kind: 'groupSection', ids: ['a'], id: 'new', name: '첫 장' });
	const other = change({ kind: 'ungroupSection', id: 'one' });
	expect(mergeDecks(deck, mine, other)).toBeNull();
});

it('모르는 소속은 이동해도 그대로 남기고 그 뒤에 새로 넣는 장에는 물려주지 않는다', () => {
	const before = { ...deck, segments: deck.segments.map((row) => row.id === 'd' ? { ...row, section: 'lost' } : row) };
	expect(change({ kind: 'move', ids: ['d'], index: 1 }, before).segments[1].section).toBe('lost');
	expect(change({ kind: 'insert', id: 'f', scene: 'board', seed: 0, props: { title: '끝' }, index: 4 }, before).segments[4].section).toBeUndefined();
});

const plan = (mine: DeckJson, theirs: DeckJson) => planConflict(deck, mine, theirs, { commit: null, sceneOf: ({ scene }) => scene });

it('서로 다른 장에 만든 두 구역을 기존 이름 뒤에 함께 남긴다', () => {
	const first = change({ kind: 'groupSection', ids: ['a'], id: 'new', name: '머리' });
	const last = change({ kind: 'groupSection', ids: ['d'], id: 'last', name: '끝' });
	expect(mergeDecks(deck, last, first)?.sections?.map(({ id }) => id)).toEqual(['one', 'two', 'last', 'new']);
});

it('삭제와 노트 중 남기는 장의 이름만 되살리고 버리는 쪽의 새 구역은 남기지 않는다', () => {
	const gone = change({ kind: 'remove', ids: ['c'] });
	const notes = change({ kind: 'setNotes', id: 'c', notes: '남길 말' });
	const both = plan(gone, notes);
	const keep = both.resolve(new Map([['slide:c', 'theirs']]));
	expect(keep?.segments[2]).toMatchObject({ id: 'c', notes: '남길 말', section: 'two' });
	expect(keep?.sections).toEqual(deck.sections);
	const grouped = change({ kind: 'groupSection', ids: ['c'], id: 'new', name: '새 구역' });
	expect(plan(gone, grouped).resolve(new Map([['slide:c', 'mine']]))?.sections).toEqual(gone.sections);
});

it('복사 뒤 사람이 푼 구역은 붙여넣어도 되살리지 않는다', () => {
	const copy = copySegments(deck, ['c']);
	if (!copy.ok) throw new Error('복사 실패');
	const after = change({ kind: 'duplicate', ids: ['e'], index: 4, parts: [], clip: copy.clip }, change({ kind: 'ungroupSection', id: 'two' }));
	expect(after.sections).toEqual(deck.sections?.slice(0, 1));
	expect(after.segments.at(-1)?.section).toBeUndefined();
});

it('같은 구역 첫 자리로 옮겨도 소속을 유지한다', () => {
	expect(membership(change({ kind: 'move', ids: ['b'], index: 0 }))).toEqual(membership(deck));
});

it('같은 경계에서도 앞 구역 끝과 다음 구역 첫 자리가 다르고 소속만 바꿔도 되돌린다', () => {
	const add = { kind: 'insert', id: 'e', scene: 'board', seed: 1, props: { title: '새 장' }, index: 2 } as const;
	expect(change({ ...add, side: 'before' }).segments[2].section).toBe('two');
	expect(change({ ...add, side: 'after' }).segments[2].section).toBe('one');
	expect(membership(change({ kind: 'move', ids: ['b'], index: 1, side: 'before' }))).toEqual(['one', 'two', 'two', undefined]);
});

it('합치면 끊기는 구역은 떨어진 장 번호를 알리고 그 장과 노트를 남긴다', () => {
	const mine = change({ kind: 'groupSection', id: 'new', ids: ['a', 'b', 'c'], name: '머리' });
	const theirs = change({ kind: 'move', ids: ['d'], index: 1 });
	const detached: number[] = [];
	const joined = plan(mine, theirs).resolve(new Map(), detached);
	expect(joined?.segments.map(row => row.notes)).toEqual(['a', 'd', 'b', 'c']);
	expect(detached).toEqual([3, 4]);
	expect(joined && membership(joined)).toEqual(['new', 'one', undefined, undefined]);
});

it('같은 구역의 이름을 다르게 고친 경우 고른 쪽 이름으로 저장한다', () => {
	const mine = change({ kind: 'renameSection', id: 'one', name: '첫째' });
	const theirs = change({ kind: 'renameSection', id: 'one', name: '서론' });
	expect(mergeDecks(deck, mine, theirs)).toBeNull();
	const conflict = plan(mine, theirs);
	expect(conflict.resolve(new Map([['setting:sections', 'mine']]))).toEqual(mine);
	expect(conflict.resolve(new Map([['setting:sections', 'theirs']]))).toEqual(theirs);
});

it('구역 경계에서 한 번은 소속만, 한 번 더 옮기면 차례를 바꾼다', () => {
	function step(before: DeckJson, id: string, direction: number) {
		const mark = sectionStep(before, before.segments, [id], direction, null);
		if (!mark) throw new Error('옮길 자리가 없다');
		const gap = markGap(before.segments, mark);
		if (gap === null) throw new Error('슬라이드를 찾지 못했다');
		return change({ kind: 'move', ids: [id], index: restIndex(before.segments, [id], gap), side: mark.side }, before);
	}
	const next = change({ kind: 'groupSection', id: 'last', ids: ['c', 'd'], name: '둘째' });
	const up = step(next, 'c', -1), down = step(next, 'b', 1);
	expect(up.segments.map(row => row.id)).toEqual(['a', 'b', 'c', 'd']);
	expect(down.segments.map(row => row.id)).toEqual(['a', 'b', 'c', 'd']);
	expect(membership(up)).toEqual(['one', 'one', 'one', 'last']);
	expect(membership(down)).toEqual(['one', 'last', 'last', 'last']);
	expect(step(up, 'c', -1).segments.map(row => row.id)).toEqual(['a', 'c', 'b', 'd']);
	expect(step(down, 'b', 1).segments.map(row => row.id)).toEqual(['a', 'c', 'b', 'd']);
});

it('한쪽만 바꾸거나 양쪽이 같은 덱은 구역이 떨어지거나 비어 있어도 글자까지 같다', () => {
	let seed = 228;
	const random = (size: number) => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return Math.floor(seed / 2 ** 32 * size);
	};
	const names = [...deck.sections ?? [], { id: 'empty', name: '빈 구역' }];
	for (let i = 0; i < 256; i++) {
		const next = {
			...deck, sections: random(2) ? names : names.toReversed(),
			segments: deck.segments.map(row => ({ ...row, section: ['one', 'two', undefined][random(3)] }))
		};
		for (const [mine, theirs] of [[next, deck], [deck, next], [next, structuredClone(next)]]) {
			const result = mergeDecks(deck, mine, theirs);
			expect(result && formatDeck(result)).toBe(formatDeck(next));
		}
	}
});

it('떨어진 구역과 빈 이름, 구역 목록 차례를 보존해 답을 잃은 저장과 바깥 노트를 찾는다', () => {
	const before = {
		...deck, sections: [{ id: 'empty', name: '남길 이름' }, ...deck.sections?.toReversed() ?? []],
		segments: deck.segments.map(row => row.id === 'd' ? { ...row, section: 'one' } : row)
	};
	const sent = change({ kind: 'setNotes', id: 'a', notes: '보냄' }, before);
	const outside = { kind: 'setNotes', id: 'c', notes: '다른 곳' } as const;
	const expected = change(outside, sent);
	expect(mergeDecks(before, sent, change(outside, before))).toEqual(expected);
	expect(startingDeck(before, [sent], expected)).toEqual(sent);
	const conflict = planConflict(before, sent, change(outside, before), { commit: null, sceneOf: ({ scene }) => scene });
	const detached: number[] = [];
	expect(conflict.resolve(new Map(), detached)).toEqual(expected);
	expect(detached).toEqual([]);
});

it('구역 풀기와 이름 바꾸기는 묻지 않고 남은 장에만 바뀐 이름을 쓴다', () => {
	const loose = change({ kind: 'ungroupSection', id: 'one' });
	const renamed = change({ kind: 'renameSection', id: 'one', name: '서론' });
	expect(plan(loose, renamed).choices).toEqual([]);
	expect(mergeDecks(deck, renamed, loose)).toEqual(loose);
	const added = change({ kind: 'insert', index: 2, id: 'e', scene: 'board', seed: 4, props: { title: '추가' } }, renamed);
	expect(mergeDecks(deck, loose, added)?.sections).toEqual(renamed.sections);
});

it('복제로 이미 떨어진 구역은 남기고 합치면서 처음 끊긴 다른 구역만 알린다', () => {
	const mine = change({ kind: 'groupSection', id: 'new', ids: ['c', 'd'], name: '결론' });
	const copied = copySegments(deck, ['a']);
	if (!copied.ok) throw new Error('복사 실패');
	const other = change({ kind: 'duplicate', ids: ['e'], index: 3, parts: [], clip: copied.clip });
	expect(mergeDecks(deck, mine, other)).toBeNull();
	const detached: number[] = [];
	const joined = plan(mine, other).resolve(new Map(), detached);
	expect(detached).toEqual([5]);
	expect(joined && membership(joined)).toEqual(['one', 'one', 'new', 'one', undefined]);
});

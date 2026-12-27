import { expect, it } from 'vitest';
import { pickAll, readUnusedListing, togetherText, togglePick, type UnusedRow } from './unused-scenes.client.ts';

const row = (id: string, ...others: string[]) => ({ id, name: id, tag: '"t"', with: others });
const rows = [row('base', 'dense', 'wide'), row('dense'), row('wide'), row('lone')];

it('바탕을 고르면 변형도 함께 고르고, 변형 하나를 풀면 바탕만 함께 푼다', () => {
	const ids = (picked: UnusedRow[]) => picked.map(({ id }) => id);
	const all = togglePick(rows, [row('lone')], 'base');
	expect(ids(all)).toEqual(['lone', 'base', 'dense', 'wide']);
	expect(ids(togglePick(rows, all, 'dense'))).toEqual(['lone', 'wide']);
	expect(ids(togglePick(rows, all, 'base'))).toEqual(['lone', 'dense', 'wide']);
	expect(ids(togglePick(rows, [], 'dense'))).toEqual(['dense']);
});

it('이미 고른 것은 목록이 바뀌어도 고를 때 본 판 그대로 두고, 새로 고른 것만 지금 판으로 더한다', () => {
	const next = [{ ...row('dense'), tag: '"새 판"' }, row('lone')];
	expect(pickAll(next, [row('dense')])).toEqual([row('dense'), row('lone')]);
	expect(togglePick([{ ...row('base', 'dense'), tag: '"새 판"' }, next[0]], [row('dense')], 'base').map(({ tag }) => tag)).toEqual(['"t"', '"새 판"']);
});

it('함께 삭제할 것을 이름으로 적는다. 한 줄에는 하나만 적고 나머지는 센다', () => {
	const named = [{ ...row('base', 'dense', 'chart'), name: '격자' }, { ...row('dense'), name: '촘촘한 격자' }, { ...row('chart'), name: '도표' }, { ...row('map', 'chart'), name: '지도' }];
	expect(named.map((entry) => togetherText(named, entry))).toEqual([
		{ line: '함께 삭제: 촘촘한 격자 외 1장', all: '함께 삭제: 촘촘한 격자, 도표' }, null, null, { line: '함께 삭제: 도표', all: '함께 삭제: 도표' }
	]);
});

it('그사이 목록에서 사라진 것은 고르지 않는다', () => {
	expect(togglePick(rows, [row('lone')], 'gone')).toEqual([row('lone')]);
});

it('꼴이 틀린 답은 목록으로 쓰지 않는다', () => {
	const listing = { writable: true, held: false, unread: null, scenes: [row('base')] };
	expect(readUnusedListing(listing)).toEqual(listing);
	expect(readUnusedListing({ ...listing, scenes: null, unread: 'decks/a/deck.json' })).toMatchObject({ scenes: null, unread: 'decks/a/deck.json' });
	expect([readUnusedListing({ ...listing, scenes: [{ id: 'base' }] }), readUnusedListing(null), readUnusedListing({})]).toEqual([null, null, null]);
});

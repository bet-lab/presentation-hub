import { expect, it } from 'vitest';
import { readUnusedListing, togglePick } from './unused-scenes.client.ts';

const row = (id: string, ...others: string[]) => ({ id, name: id, tag: '"t"', with: others });
const rows = [row('base', 'dense', 'wide'), row('dense'), row('wide'), row('lone')];

it('바탕을 고르면 변형도 함께 고르고, 변형 하나를 풀면 바탕만 함께 푼다', () => {
	const all = togglePick(rows, ['lone'], 'base');
	expect(all).toEqual(['lone', 'base', 'dense', 'wide']);
	expect(togglePick(rows, all, 'dense')).toEqual(['lone', 'wide']);
	expect(togglePick(rows, all, 'base')).toEqual(['lone', 'dense', 'wide']);
	expect(togglePick(rows, [], 'dense')).toEqual(['dense']);
});

it('그사이 목록에서 사라진 것은 고르지 않는다', () => {
	expect(togglePick(rows, ['lone'], 'gone')).toEqual(['lone']);
});

it('꼴이 틀린 답은 목록으로 쓰지 않는다', () => {
	const listing = { writable: true, held: false, message: null, scenes: [row('base')] };
	expect(readUnusedListing(listing)).toEqual(listing);
	expect(readUnusedListing({ ...listing, scenes: null, message: '아직' })?.scenes).toBeNull();
	expect([readUnusedListing({ ...listing, scenes: [{ id: 'base' }] }), readUnusedListing(null), readUnusedListing({})]).toEqual([null, null, null]);
});

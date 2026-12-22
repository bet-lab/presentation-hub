import { describe, expect, it } from 'vitest';
import { checkReference, formatReference, parseReference } from './index.ts';

const catalog = {
	items: [{ id: 'deck-a', pieces: ['page-1'] }, { id: 'taste-b', pieces: ['intro'] }],
	sets: ['blue'], themes: ['blue--light']
};

describe('참조 글', () => {
	it.each([
		'item:deck-a', 'item:deck-a/page-1', 'item:taste-b/intro', 'set:blue', 'theme:blue--light'
	])('%s 는 같은 글과 같은 대상으로 돌아온다', (text) => {
		const target = parseReference(text);
		expect(formatReference(target)).toBe(text);
		expect(checkReference(target, catalog)).toBeNull();
	});

	it.each([
		'', null, {}, ' item:deck-a', 'item:deck-a\n', 'item:deck-a /page-1', 'item:deck-a/',
		'item:deck-a/foo/bar', 'item:deck-a/..', 'item:deck-a/%2F', 'item:../deck-a', 'item:deck-a\\x',
		'item:deck-a/intro?x', 'item:deck-a#x', 'item:deck-a/intro\0', 'item:deck-a//', 'item:deck-',
		'item:no-a', 'item:deck-A', 'item:deck--a', 'item:deck-a:page-1', 'item:', 'set:', 'theme:',
		'set:blue/piece', 'set:blue--light', 'theme:blue/part', 'theme:a--b--c', 'scene:blue'
	])('문법 밖의 글 %j 거절', (raw) => {
		expect(parseReference(raw)).toBeNull();
	});

	it.each([
		null, {}, { piece: 'intro' }, { item: 'deck-a', piece: undefined }, { item: 'deck-a', piece: '' },
		{ item: 'deck-a', piece: 'a/b' }, { item: 'deck-a', set: 'blue' }, { theme: 'blue', piece: 'intro' },
		{ set: 'blue', theme: 'blue' }, { item: 'deck-a', note: '메모' }, { set: '../blue' }, { theme: [] }
	])('단일 대상이 아닌 %j 거절', (raw) => {
		expect(formatReference(raw)).toBeNull();
		expect(checkReference(raw, catalog)).toMatchObject({ path: '' });
	});

	it.each([
		['item:site-lost', '/item'], ['item:deck-a/intro', '/piece'], ['set:lost', '/set'], ['theme:blue', '/theme']
	])('%s 의 문법과 존재 여부를 따로 본다', (text, path) => {
		const target = parseReference(text);
		expect(formatReference(target)).toBe(text);
		expect(checkReference(target, catalog)).toMatchObject({ path });
	});
});

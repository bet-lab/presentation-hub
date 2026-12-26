import { expect, it } from 'vitest';
import { libraryResource } from './library.wire.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';

it('정해진 종류와 id에서만 파일 이름을 만들고 목록과 이유는 읽기만 한다', () => {
	expect(libraryResource({})).toEqual({ path: null, editable: false });
	expect(libraryResource({ collection: 'reasons' })).toEqual({ path: 'library/reasons.json', editable: false });
	expect(libraryResource({ collection: 'sets', id: 'intro' })).toEqual({ path: 'library/sets/intro.json', editable: true });
	expect(libraryResource({ collection: 'statements', id: 'one-2' }))
		.toEqual({ path: 'library/statements/one-2.json', editable: true });
	for (const kind of ['site', 'deck', 'asset', 'taste', 'effect']) {
		const id = kind + '-a-2';
		expect(libraryResource({ collection: 'items', id, name: 'one-2' })).toEqual({ path: 'library/items/' + id + '.json', editable: true });
	}
	for (const id of ['item', 'site', 'site-', 'site-a--1', 'other-a', 'site--a']) {
		expect(libraryResource({ collection: 'items', id })).toBeNull();
	}
	for (const id of ['', '..', '/a', 'a/b', 'a\\b', 'a%2fb', '-a', 'a-', 'a--b', 'a\n', 'A', '가', 'a.json', 'a\0']) {
		expect(libraryResource({ collection: 'items', id: 'deck-' + id })).toBeNull();
		expect(libraryResource({ collection: 'statements', id })).toBeNull();
		expect(libraryResource({ collection: 'sets', id })).toBeNull();
		expect(libraryResource({ name: id })).toBeNull();
	}
	for (const collection of ['reasons', 'requests', 'themes', '../items', 'sets/foo']) {
		expect(libraryResource({ collection, id: 'site-a' })).toBeNull();
	}
});

it('판정 메모에 있는 구두점은 남기고 최상위·중첩 판정의 중복 키는 거절한다', () => {
	expect(uniqueLibraryFields(JSON.stringify({ marks: { like: null, reasons: [], note: '"예: 하나", 두 개\\' } }))).toBe(true);
	for (const text of ['{', '{"favorite":true,"favorite":false}', '{"marks":{"like":null,"l\\u0069ke":false}}']) {
		expect(uniqueLibraryFields(text)).toBe(false);
	}
});

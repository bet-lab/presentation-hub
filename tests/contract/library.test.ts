/** 파일 경계에서 읽은 목록을 묶음·진술·요청과 편집이 똑같이 해석하는지 확인한다. */
import { expect, it } from 'vitest';
import { editLibrary, readLibrary, type LibraryFile, type LibraryResult } from '../../src/apps/library.server.ts';
import { checkReference, formatReference, parseReference } from '../../src/slices/requests/index.ts';

const hash = 'a'.repeat(64);
const image = 'media:' + hash;
const collected = { at: '2026-12-22T00:00:00Z', how: '직접 제작' };
const base = { v: 1, title: '표지', tags: [], collected, media: [image], rights: { note: '직접 제작' } };
const site = { ...base, id: 'site-a', kind: 'site', detail: { captures: [image] }, notes: '수집 노트' };
const deck = { ...base, id: 'deck-a', kind: 'deck', detail: { pages: [{ image }] } };
const taste = { ...base, id: 'taste-a', kind: 'taste', from: site.id, detail: { folder: 'library/taste/a', pieces: ['hero'] } };
const effect = { ...base, id: 'effect-a', kind: 'effect', detail: { action: '확대' } };
const asset = { ...base, id: 'asset-a', kind: 'asset', from: deck.id, detail: { kind: 'image', value: image } };
const group = {
	v: 1, id: 'cover', name: '표지', about: [['독자', '학생']], created: collected,
	members: [{ item: deck.id, piece: 'page-1' }, { item: taste.id, piece: 'hero' }, { item: asset.id }]
};
const statement = { v: 1, id: 'contrast', text: '큰 글자', from: deck.id, basis: 'guess', state: 'open', scope: group.id };
const groupPath = 'library/sets/cover.json';
const statementPath = 'library/statements/contrast.json';
const sitePath = 'library/items/site-a.json';
const bytes = (raw: unknown) => new TextEncoder().encode(JSON.stringify(raw));
const file = (path: string, raw: unknown) => ({ path, bytes: bytes(raw) });
const files = [
	file(statementPath, statement), file(groupPath, group),
	...[taste, asset, site, deck, effect].map((item) => file(`library/items/${item.id}.json`, item)),
	{ path: 'library/taste/a/index.html', bytes: Buffer.from(
		'<template id="hero"><img src="/media/' + hash + '" alt="표지"></template><script src="canvas.js"></script>'
	) },
	{ path: 'library/taste/a/canvas.js', bytes: Buffer.from('document.body.append(document.querySelector("template").content)') },
	file('library/reasons.json', { v: 1, like: ['또렷함'], dislike: ['혼잡함'] })
];

/** 실패 시 해당 경로와 JSON 포인터를 그대로 보인다. */
function value<T>(result: LibraryResult<T>): T {
	if (!result.ok) throw new Error(JSON.stringify(result.issues));
	return result.value;
}

/** 한 파일만 바꾼 다음 판의 입력이다. */
function replace(updated: LibraryFile, source: LibraryFile[] = files): LibraryFile[] {
	return source.map((old) => old.path === updated.path ? updated : old);
}

it('빈 리포와 모든 종류를 읽고 파일 순서와 무관하게 실제 쪽·조각과 참조 글을 같은 대상으로 해석한다', () => {
	expect(value(readLibrary([]))).toEqual({
		items: [], sets: [], statements: [], reasons: { v: 1, like: [], dislike: [] }, targets: [], hashes: []
	});
	const library = value(readLibrary(files));
	expect(value(readLibrary([...files].reverse()))).toEqual(library);
	expect(library.items).toHaveLength(5);
	expect(library.hashes).toEqual([hash]);
	expect(library.sets).toEqual([group]);
	expect(library.statements).toEqual([statement]);
	const catalog = { items: library.targets, sets: library.sets.map(({ id }) => id), themes: ['paper'] };
	for (const text of ['item:site-a', 'item:deck-a/page-1', 'item:taste-a/hero', 'set:cover', 'theme:paper']) {
		const target = parseReference(text);
		expect(checkReference(target, catalog)).toBeNull();
		expect(formatReference(target)).toBe(text);
	}
	for (const text of ['item:site-a/hero', 'item:deck-a/page-2', 'set:absent']) {
		expect(checkReference(parseReference(text), catalog)).not.toBeNull();
	}
});

it('묶음과 진술, 변경 요청에서도 JSON이 마지막 값으로 덮는 중복 칸을 거절한다', () => {
	const duplicate = (raw: unknown, field: string) => new TextEncoder().encode(
		`{"${field}":"무시된 값",` + JSON.stringify(raw).slice(1)
	);
	for (const invalid of [
		{ path: groupPath, bytes: duplicate(group, 'members') },
		{ path: statementPath, bytes: duplicate(statement, 'scope') }
	]) {
		expect(readLibrary(replace(invalid))).toMatchObject({
			ok: false, issues: expect.arrayContaining([expect.objectContaining({ file: invalid.path, rule: 'duplicate-key' })])
		});
	}
	expect(editLibrary(files, statementPath, duplicate({ text: '두 번째' }, 'text')).ok).toBe(false);
});

it.each([
	[groupPath, { ...group, v: 2 }, '/v'],
	[groupPath, { ...group, id: 'other' }, '/id'],
	[groupPath, { ...group, members: [{ item: 'deck-absent' }] }, '/members/0/item'],
	[groupPath, { ...group, members: [{ item: deck.id, piece: 'page-2' }] }, '/members/0/piece'],
	[groupPath, { ...group, members: [{ item: taste.id, piece: 'gone' }] }, '/members/0/piece'],
	[statementPath, { ...statement, scope: 'gone' }, '/scope'],
	[statementPath, { ...statement, from: 'site-gone' }, '/from'],
	['library/items/asset-a.json', { ...asset, from: 'deck-gone' }, '/from'],
	['library/items/taste-a.json', { ...taste, from: 'site-gone' }, '/from']
] as const)('%s의 깨진 파일을 칸별로 거절하고 다른 파일 편집도 멈춘다 (%j)', (path, raw, pointer) => {
	const invalid = replace(file(path, raw));
	const result = readLibrary(invalid);
	expect(result).toMatchObject({ ok: false, issues: expect.arrayContaining([expect.objectContaining({ file: path, path: pointer })]) });
	expect(editLibrary(invalid, sitePath, bytes({ favorite: true }))).toEqual(result);
});

it('발언 요지를 보존하고 깨진 UTF-8, 중복·중첩 경로와 임의 파일 편집을 거절한다', () => {
	const said = { ...statement, basis: 'said', from: '글자가 커야 읽기 쉽다', state: 'confirmed' };
	expect(value(readLibrary(replace(file(statementPath, said)))).statements).toEqual([said]);
	for (const invalid of [
		[...files, files[0]], [...files, file('library/sets/bad/cover.json', group)],
		replace({ path: groupPath, bytes: Uint8Array.of(0xff) }), replace(file(statementPath, null))
	]) expect(readLibrary(invalid).ok).toBe(false);
	for (const path of [groupPath, 'library/reasons.json', 'library/items/../items/site-a.json', 'library/statements/absent.json']) {
		expect(editLibrary(files, path, bytes({ text: '다른 글' })).ok).toBe(false);
	}
	expect(editLibrary(files, sitePath, bytes({ title: '덮어쓰기' })).ok).toBe(false);
	expect(editLibrary(files, statementPath, bytes({ from: site.id })).ok).toBe(false);
	expect(editLibrary(files, statementPath, Uint8Array.of(0xff)).ok).toBe(false);
});

it('묶음에는 한 자리씩만 더하고 빼며 이름·설명·이웃의 메모와 원문의 들여쓰기를 보존한다', () => {
	const noted = { ...group, members: [{ item: deck.id, piece: 'page-1', note: '표지부터' }, { item: asset.id }] };
	const source = replace({ path: groupPath, bytes: new TextEncoder().encode(JSON.stringify(noted, null, 2) + '\n') });
	const edit = (patch: unknown, from = source) => editLibrary(from, groupPath, bytes(patch));
	const read = (edited: LibraryFile) => JSON.parse(new TextDecoder().decode(edited.bytes));

	const added = value(edit({ add: { item: taste.id, piece: 'hero' } }));
	expect(new TextDecoder().decode(added.bytes)).toBe(
		JSON.stringify({ ...noted, members: [...noted.members, { item: taste.id, piece: 'hero' }] }, null, 2) + '\n'
	);
	const removed = value(edit({ remove: { item: deck.id, piece: 'page-1' }, at: 0 }));
	expect(read(removed)).toEqual({ ...noted, members: [{ item: asset.id }] });
	// 되돌릴 때는 뺀 자리에 메모까지 그대로 넣는다.
	expect(read(value(edit({ add: noted.members[0], at: 0 }, replace(removed, source))))).toEqual(noted);

	// 순번이 다른 자리를 가리키거나, 이 판에 없는 항목·조각이거나, 두 동작을 섞으면 아무것도 바꾸지 않는다.
	for (const refused of [
		{ remove: { item: asset.id }, at: 0 }, { remove: { item: deck.id }, at: 0 }, { remove: { item: asset.id }, at: 9 }, { remove: { item: asset.id } },
		{ add: { item: 'site-none' } }, { add: { item: site.id, piece: 'hero' } }, { add: { item: site.id }, at: 3 }, { add: { item: site.id }, at: -1 },
		{ add: { item: site.id }, remove: { item: asset.id }, at: 1 }, { name: '다른 이름' }, { members: [] }, {}
	]) expect(edit(refused).ok, JSON.stringify(refused)).toBe(false);
});

it('새 묶음은 이름만으로 만들고 첫 구성원을 함께 넣을 수 있다', () => {
	const path = 'library/sets/set-first.json';
	const made = value(editLibrary(files, path, bytes({ name: '  표지 모음 ' })));
	const next = value(readLibrary([...files, made])).sets.find(({ id }) => id === 'set-first');
	expect(next).toMatchObject({ v: 1, id: 'set-first', name: '표지 모음', about: [], members: [], created: { how: '참고 화면에서 만듦' } });
	expect(Date.parse(next!.created.at)).not.toBeNaN();
	const filled = value(editLibrary(files, path, bytes({ name: '표지 모음', add: { item: deck.id, piece: 'page-1' } })));
	expect(value(readLibrary([...files, filled])).sets.find(({ id }) => id === 'set-first')?.members).toEqual([{ item: deck.id, piece: 'page-1' }]);
	for (const refused of [{ name: ' ' }, {}, { name: '표지', members: [] }, { name: '표지', add: { item: 'site-none' } }]) {
		expect(editLibrary(files, path, bytes(refused)).ok, JSON.stringify(refused)).toBe(false);
	}
	expect(editLibrary(files, 'library/sets/Set.json', bytes({ name: '표지' })).ok).toBe(false);
});

it('판정과 진술을 연속 편집해도 원문, 수집 노트, 근거, 범위와 소속은 보존한다', () => {
	const before = files.map(({ bytes }) => bytes.slice());
	const liked = value(editLibrary(files, sitePath, bytes({ favorite: true, marks: { like: true, reasons: ['또렷함'], note: '그림' } })));
	const changed = replace(liked);
	const disliked = value(editLibrary(changed, sitePath, bytes({ marks: { like: false } })));
	const second = replace(disliked, changed);
	const edited = value(editLibrary(second, statementPath, bytes({ text: '굵은 글자' })));
	const next = value(readLibrary(replace(edited, second)));
	expect(next.items.find(({ id }) => id === site.id)).toMatchObject({
		...site, favorite: true, marks: { like: false, note: '그림' }
	});
	expect(next.items.find(({ id }) => id === site.id)?.marks?.reasons ?? []).toEqual([]);
	expect(next.statements).toEqual([{ ...statement, text: '굵은 글자', state: 'confirmed' }]);
	expect(next.sets).toEqual([group]);
	expect(files.map(({ bytes }) => bytes)).toEqual(before);
});

it('쪽 수가 달라져도 유효한 조각은 요청과 묶음에서 왕복하고 바로 다음 쪽은 양쪽이 거절한다', () => {
	for (let count = 1; count <= 20; count++) {
		const pages = Array.from({ length: count }, () => ({ image }));
		const items = replace(file('library/items/deck-a.json', { ...deck, detail: { pages } }));
		const catalog = { items: value(readLibrary(items)).targets, sets: [], themes: [] };
		for (const n of [count, count + 1]) {
			const target = { item: deck.id, piece: 'page-' + n };
			const member = file(groupPath, { ...group, members: [target] });
			expect(readLibrary(replace(member, items)).ok).toBe(n === count);
			expect(checkReference(parseReference(formatReference(target)), catalog) === null).toBe(n === count);
		}
	}
});

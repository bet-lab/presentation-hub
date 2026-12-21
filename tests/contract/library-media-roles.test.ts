import { expect, it } from 'vitest';
import { readLibrary } from '../../src/apps/library.server.ts';
import { verifyMediaUses, type LibraryMediaUse } from '../../src/slices/media/index.server.ts';

const sha256 = 'a'.repeat(64);
const ref = 'media:' + sha256;

it('용도별 위치는 검사용으로만 남기고, 글꼴·메모와 일반 첨부물은 용도를 추정하지 않는다', () => {
	const common = {
		v: 1, title: '그림', tags: [], rights: { note: '직접 제작' }, media: [ref],
		collected: { at: '2026-12-22T00:00:00Z', how: '직접 제작' }, notes: ref
	};
	const source = { ...common, id: 'effect-rise', kind: 'effect', detail: { captures: [ref, ref], recording: ref } };
	const assets = ['video', 'image', 'svg', 'font'].map((kind) => ({
		...common, id: 'asset-' + kind, kind: 'asset', from: source.id, detail: { kind, value: ref }
	}));
	const taste = {
		...common, id: 'taste-day', kind: 'taste', from: source.id, detail: { folder: 'library/taste/day', pieces: ['cover'] }
	};
	const result = readLibrary([
		...[source, ...assets, taste].map((item) => ({
			path: `library/items/${item.id}.json`, bytes: Buffer.from(JSON.stringify(item))
		})),
		{ path: 'library/taste/day/index.html', bytes: Buffer.from(
			'<template id="cover"><img src="/media/' + sha256 + '" alt="표지"></template><script src="canvas.js"></script>'
		) },
		{ path: 'library/taste/day/canvas.js', bytes: Buffer.from('document.title = "그림";') }
	]);
	if (!result.ok) throw new Error(JSON.stringify(result.issues));
	expect(result.value).not.toHaveProperty('mediaUses');
	expect(result.value.hashes).toEqual([sha256]);
	const uses = [
		['effect-rise', '/detail/recording', 'video'], ['effect-rise', '/detail/captures/0', 'image'],
		['effect-rise', '/detail/captures/1', 'image'], ['taste-day', '/media/0', 'image'],
		...['video', 'image', 'svg'].map((role) => ['asset-' + role, '/detail/value', role])
	].map(([id, path, role]) => ({ file: `library/items/${id}.json`, sha256, path, role }));
	expect(result.mediaUses).toHaveLength(uses.length);
	expect(result.mediaUses).toEqual(expect.arrayContaining(uses));
});

it('다른 원본의 형식이나 비슷한 종류의 문서를 대신 쓸 수 없다', () => {
	const file = 'library/items/asset-one.json';
	const path = '/detail/value';
	const cases: [LibraryMediaUse['role'], string, string][] = [
		['image', 'image/jpeg', 'video/webm'], ['video', 'video/webm', 'image/png'],
		['svg', 'image/svg+xml', 'image/png'], ['pdf', 'application/pdf', 'application/json'],
		['extraction', 'application/json', 'application/pdf']
	];
	for (const [role, valid, invalid] of cases) {
		const uses = [{ file, path, role, sha256 }];
		expect(() => verifyMediaUses(uses, [{ sha256, type: valid }])).not.toThrow();
		expect(() => verifyMediaUses(uses, [{ sha256, type: invalid }])).toThrow(file + '#' + path);
		expect(() => verifyMediaUses(uses, [{ sha256: 'b'.repeat(64), type: valid }])).toThrow(file + '#' + path);
	}
});

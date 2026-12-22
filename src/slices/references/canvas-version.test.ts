/** 항목 JSON과 별도로 읽는 두 파일의 판은 열린 캔버스에만 영향을 준다. */
import { expect, it } from 'vitest';
import { readCatalog } from './browser.client.ts';
import { checkCanvases, serveCanvas } from './canvas.server.ts';

const base = {
	v: 1, title: '바다', tags: [], media: [], rights: { note: '직접 제작' },
	collected: { at: '2026-12-22T00:00:00Z', how: '직접 제작' }
} as const;
const origin = { ...base, kind: 'site', id: 'site-sea' };
const item = (slug: string) => ({
	...base, id: 'taste-' + slug, kind: 'taste', from: origin.id,
	detail: { folder: 'library/taste/' + slug, pieces: ['wave'] }
});
const listing = {
	writable: true, reasons: { v: 1, like: [], dislike: [] }, sets: [], statements: [], statementTags: [],
	items: [origin, item('east'), item('west')]
};
const readers = { group: () => null, statement: () => null, format: () => null };

it('판이 없는 이전 응답도 읽으며, 판을 보낸다면 같은 목록의 모든 캔버스와 대조한다', () => {
	expect(readCatalog(listing, readers)?.items).toEqual(listing.items);
	const versions = { 'taste-east': 'a'.repeat(64), 'taste-west': 'b'.repeat(64) };
	const read = (canvasVersions: unknown) => readCatalog({ ...listing, canvasVersions }, readers);
	expect(read(versions)?.canvasVersions).toEqual(versions);
	for (const invalid of [
		null, {}, { 'taste-east': versions['taste-east'] }, { ...versions, 'taste-east': '한 판' },
		{ ...versions, 'taste-other': versions['taste-west'] }, { ...versions, 'site-sea': versions['taste-east'] }
	]) expect(read(invalid)).toBeNull();
});

it('다른 캔버스만 바뀌면 같은 판을 유지하고 문서의 스크립트 주소와 일치한다', () => {
	const catalog = readCatalog(listing, readers);
	if (!catalog) throw new Error('목록을 확인하세요.');
	const files = (slug: string, text: string) => [
		{ path: 'library/taste/' + slug + '/index.html', bytes: new TextEncoder().encode(
			'<template id="wave">' + text + '</template><script src="canvas.js"></script>'
		) },
		{ path: 'library/taste/' + slug + '/canvas.js', bytes: new TextEncoder().encode('document.body.append("바다")') }
	];
	const east = files('east', '동쪽');
	const west = files('west', '서쪽');
	const read = (pair: typeof west) => checkCanvases({ ok: true, value: [...east, ...pair] }, { ok: true, value: catalog });
	const before = read(west);
	const after = read(files('west', '서녘'));
	if (!before.ok || !after.ok) throw new Error('캔버스 판을 확인하세요.');
	const first = before.value.canvasVersions;
	const next = after.value.canvasVersions;
	expect(next?.['taste-east']).toBe(first?.['taste-east']);
	expect(next?.['taste-west']).not.toBe(first?.['taste-west']);
	const target = { slug: 'east', file: 'index.html', url: 'https://example.org/api/library/taste/east/index.html' };
	expect(serveCanvas(east, target)?.body).toContain('canvas.js?v=' + next?.['taste-east']);
	expect(read(west.slice(0, 1)).ok).toBe(false);
});

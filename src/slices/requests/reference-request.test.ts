import { expect, it } from 'vitest';
import { referenceRequests, referenceSearch } from './reference-request.client.ts';
import type { RequestRow } from './request.client.ts';
import { formatReference, type ReferenceTargetJson } from './request.wire.ts';

const id = 'ee3c728d-493a-4828-86ae-9865f13a3504';
const piece = { item: 'deck-paper', piece: 'page-1' };

it('새 탭의 물음은 항목과 조각을 구별하고 묶음·애셋·테마도 같은 참조 글로 돌아온다', () => {
	for (const target of [piece, { item: piece.item }, { item: 'asset-ink' }, { set: 'ink' }, { theme: 'ink' }]) {
		const query = new URLSearchParams(referenceSearch(target, id));
		expect(query.get('request')).toBe(id);
		query.delete('request');
		expect(formatReference(Object.fromEntries(query))).toBe(formatReference(target));
	}
});

it('다른 작업 공간, 덱 사본, 판독 오류, 항목 전체와 다른 조각의 요청을 제외한다', () => {
	function row(target: ReferenceTargetJson): RequestRow {
		return {
			workspace: null, file: 'library/requests/' + id + '.json', deck: null, id, etag: '', raw: '', issues: [],
			request: { target, id, at: '2026-12-22T00:00:00Z', text: '제목', status: 'done', reply: '변경' }
		};
	}
	const valid = row(piece);
	const requests = [
		valid, row({ item: piece.item }), row({ ...piece, piece: 'page-2' }),
		{ ...valid, deck: 'demo' }, { ...valid, workspace: 'live' }, { ...valid, request: null },
		{ ...valid, issues: [{ file: valid.file, path: '/target', rule: 'missing', message: '없음' }] }
	];
	expect(referenceRequests({ workspace: null, requests, writable: false, held: false, error: null, detail: null, loading: false, disconnected: false, revision: 0 },
		'item:deck-paper/page-1')).toEqual([valid.request]);
});

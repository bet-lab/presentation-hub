import { expect, it } from 'vitest';
import { asksOf, referenceRequests, requestHref, requestText } from './reference-request.client.ts';
import { requestView } from './list.client.ts';
import { canCreateRequest, type RequestRow } from './request.client.ts';
import type { ReferenceTargetJson } from './request.wire.ts';

const id = 'ee3c728d-493a-4828-86ae-9865f13a3504';
const piece = { item: 'deck-paper', piece: 'page-1' };

it('참고·애셋·테마의 편집 권한과 새 요청 권한을 구분하고 조회 실패와 잠금은 보존한다', () => {
	const hub = { writable: true, held: false };
	const files = { writable: false, held: false, canCreate: true };
	expect(canCreateRequest(hub, true)).toBe(true);
	expect(canCreateRequest(hub, false)).toBe(false);
	expect(canCreateRequest({ ...hub, canCreate: false }, true)).toBe(false);
	expect(canCreateRequest({ ...hub, writable: false }, true)).toBe(false);
	expect(canCreateRequest(files, false)).toBe(true);
	expect(canCreateRequest(files, null)).toBe(false);
	expect(canCreateRequest({ ...files, held: true }, false)).toBe(false);
});

it('남긴 요청은 같은 작업 공간의 요청 화면에서 연다', () => {
	expect(requestHref('', null, id)).toBe('/requests?request=' + id);
	expect(requestHref('/hub', 'draft 1', id)).toBe('/hub/w/draft%201/requests?request=' + id);
	const row: RequestRow = {
		workspace: 'draft', file: 'library/requests/' + id + '.json', deck: null, id, etag: '', raw: '', issues: [],
		request: { target: piece, id, at: '2026-12-22T00:00:00Z', text: '제목', status: 'open' }
	};
	expect(requestView([row], new URL(requestHref('', 'draft', id), 'http://hub').search).selected).toBe(row);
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

it('참고와 묶음에서는 테마와 슬라이드 가운데 고르고, 고른 쪽이 요청 글의 첫 줄이 된다', () => {
	const actions = (target: ReferenceTargetJson) => asksOf(target).map(({ action }) => action);
	const both = ['이 참고로 테마 만들기', '이런 슬라이드 만들기'];
	for (const target of [{ set: 'ink' }, piece, { item: 'site-ink' }]) expect(actions(target)).toEqual(both);
	expect(actions({ item: 'asset-ink' })).toEqual(['이런 슬라이드 만들기']);
	expect(actions({ theme: 'ink' })).toEqual(['이 테마 고쳐 줘']);

	const [theme, scene] = asksOf({ set: 'ink' });
	expect(requestText(theme, ' \n')).toBe('이 참고로 테마를 만들어 주세요.');
	expect(requestText(scene, '  표지를\n밝게')).toBe('이런 슬라이드를 만들어 주세요.\n  표지를\n밝게');
	// 테마를 고쳐 달라는 요청은 무엇을 고칠지 적어야 한다.
	const [change] = asksOf({ theme: 'ink' });
	expect(requestText(change, ' ').trim()).toBe('');
	expect(requestText(change, '행간을 넓혀 줘')).toBe('행간을 넓혀 줘');
});

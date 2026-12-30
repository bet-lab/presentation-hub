/** 서버가 편집한 원문과 목록을 브라우저 공개 면에 전달해 생성·답·다시 열기의 형식을 대조한다. */
import { createHash } from 'node:crypto';
import { expect, expectTypeOf, it } from 'vitest';
import type { RequestChange as ServerChange, RequestPorts } from '../../src/slices/content-landing/index.server.ts';
import { decodeLibraryJson } from '../../src/slices/references/index.server.ts';
import { latestAsk, openRequests } from '../../src/slices/requests/index.server.ts';
import {
	createRequestClient, formatRequest, type RequestChange, type RequestDraft, type RequestLocationJson,
	type RequestRow, type RequestState
} from '../../src/slices/requests/index.ts';

const workspace = 'paper';
const id = 'a44e2488-55dd-4a2a-a809-64afbe6a0517';
const file = 'library/requests/' + id + '.json';
const collection = '/api/w/paper/requests';
const individual = collection + '/library/' + id;
const tag = (bytes: Uint8Array) => '"' + createHash('sha256').update(bytes).digest('hex') + '"';

it.each(['허브', '파일'])('%s 편집 실험에서 새 요청을 저장하고 허브 편집 실험에서만 답을 쓴다', async (owner) => {
	expectTypeOf<RequestChange>().toExtend<ServerChange>();
	expectTypeOf<Omit<RequestDraft, 'deck'>>().toExtend<ServerChange>();
	expectTypeOf<RequestLocationJson>().toEqualTypeOf<Parameters<RequestPorts['changed']>[0]>();
	expectTypeOf<RequestRow>().toExtend<Awaited<ReturnType<RequestPorts['read']>>[number]>();
	const draft = { deck: null, target: { item: 'asset-grid' }, text: '여백을 더해 주세요.' };
	let bytes: Uint8Array | null = null;
	const sent: [string, string, string | null][] = [];
	const states: RequestState[] = [];
	const client = createRequestClient({
		workspace, publish(state) { states.push(state); },
		async request(url, init) {
			const method = init?.method ?? 'GET';
			sent.push([method, String(url), new Headers(init?.headers).get('if-match')]);
			const files = bytes ? [{ path: file, decoded: decodeLibraryJson(file, bytes) }] : [];
			const repo = await openRequests(workspace, files, {
				readRequestCatalog: async (name) => ({
					workspace: name, items: [{ id: 'asset-grid', pieces: [] }], sets: [], themes: [], scenes: [], decks: []
				})
			});
			if (method === 'GET') {
				if (url === individual && bytes) return new Response(new TextDecoder().decode(bytes), { headers: { etag: tag(bytes) } });
				const requests = bytes ? [{ ...repo.rows[0], raw: new TextDecoder().decode(bytes), etag: tag(bytes) }] : [];
				const access = owner === '허브' ? { writable: true } : { writable: false, canCreate: true };
				return Response.json({ workspace, ...access, held: false, requests });
			}
			const input = JSON.parse(String(init?.body));
			const patch = method === 'POST' ? { target: input.target, text: input.text } : input;
			const result = repo.change(file, patch);
			if (!result.ok || !result.bytes) throw new Error('예상한 파일을 쓰지 못했습니다.');
			bytes = result.bytes;
			return Response.json(result.request, { status: method === 'POST' ? 201 : 200, headers: { etag: tag(bytes) } });
		}
	});
	await client.refresh();
	const created = await client.create(draft);
	expect(created).toMatchObject({ ok: true, request: { id, status: 'open', target: draft.target } });
	const row = states.at(-1)?.requests[0];
	if (!row) throw new Error('생성한 요청이 없습니다.');
	expect(row).toMatchObject({ workspace, file, deck: null, id, issues: [] });
	const saved = await client.update(row, { status: 'done', reply: '반영했습니다.' });
	if (owner === '파일') {
		expect(saved).toMatchObject({ ok: false, status: 403 });
		expect(sent).toEqual([['GET', collection, null], ['POST', collection, null], ['GET', collection, null]]);
		client.dispose();
		return;
	}
	expect(saved).toMatchObject({ ok: true, request: { ...row.request, status: 'done', reply: '반영했습니다.' } });
	expect(await client.read({ deck: null, id })).toEqual(saved);
	expect(sent).toEqual([
		['GET', collection, null], ['POST', collection, null], ['GET', collection, null],
		['PUT', individual, row.etag], ['GET', collection, null], ['GET', individual, null]
	]);
	client.dispose();
});

it('답이 모자라면 이전 답과 더 필요한 점을 글 아래에 이어 다시 열고, 끝나지 않은 요청에는 잇지 않는다', async () => {
	const draft = { deck: null, target: { item: 'asset-grid' }, text: '여백을 더해 주세요.' };
	const catalog = async (name: string | null) => ({
		workspace: name, items: [{ id: 'asset-grid', pieces: [] }], sets: [], themes: [], scenes: [], decks: []
	});
	const start = { id, at: '2026-12-22T08:00:00Z', target: draft.target, text: draft.text };
	let bytes = new TextEncoder().encode(formatRequest({ ...start, status: 'done', reply: '8px 넓혔습니다.' }));
	const states: RequestState[] = [];
	const client = createRequestClient({
		workspace, publish(state) { states.push(state); },
		async request(_, init) {
			const repo = await openRequests(workspace, [{ path: file, decoded: decodeLibraryJson(file, bytes) }], { readRequestCatalog: catalog });
			if (init?.method !== 'PUT') {
				return Response.json({ workspace, writable: true, held: false, requests: [{ ...repo.rows[0], raw: new TextDecoder().decode(bytes), etag: tag(bytes) }] });
			}
			const result = repo.change(file, JSON.parse(String(init.body)));
			if (!result.ok) return Response.json({ message: '요청과 대상을 확인하세요.', issues: result.issues }, { status: 422 });
			if (result.bytes) bytes = new Uint8Array(result.bytes);
			return Response.json(result.request, { headers: { etag: tag(bytes) } });
		}
	});
	const row = () => {
		const [last] = states.at(-1)?.requests ?? [];
		if (!last) throw new Error('요청이 없습니다.');
		return last;
	};
	await client.refresh();
	expect(await client.update(row(), { status: 'open', more: '왼쪽도 같게 해 주세요.' })).toMatchObject({ ok: true });
	const first = '여백을 더해 주세요.\n\n[이전 답]\n8px 넓혔습니다.\n\n[더 필요한 점]\n왼쪽도 같게 해 주세요.';
	expect(row().request).toEqual({ ...start, text: first, status: 'open' });
	expect(latestAsk(first)).toBe('왼쪽도 같게 해 주세요.');
	expect(latestAsk(draft.text)).toBeNull();

	// 아직 끝나지 않은 요청이나 빈 글은 거절하고 파일을 그대로 둔다.
	const kept = bytes;
	expect(await client.update(row(), { status: 'open', more: '하나 더' })).toMatchObject({ ok: false, status: 422, unknown: false });
	expect(await client.update(row(), { status: 'done', reply: '양쪽을 맞췄습니다.' })).toMatchObject({ ok: true });
	expect(await client.update(row(), { status: 'open', more: ' \n' })).toMatchObject({ ok: false, status: 422 });
	expect(bytes).not.toBe(kept);
	expect(row().request).toMatchObject({ status: 'done', reply: '양쪽을 맞췄습니다.' });

	expect(await client.update(row(), { status: 'open', more: '위쪽도요.' })).toMatchObject({ ok: true });
	expect(row().request?.text).toBe(first + '\n\n[이전 답]\n양쪽을 맞췄습니다.\n\n[더 필요한 점]\n위쪽도요.');
	expect(latestAsk(row().request?.text ?? '')).toBe('위쪽도요.');
	client.dispose();
});

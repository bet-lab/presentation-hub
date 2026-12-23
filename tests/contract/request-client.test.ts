/** 서버가 편집한 원문과 목록을 브라우저 공개 면에 전달해 생성·답·다시 열기의 형식을 대조한다. */
import { createHash } from 'node:crypto';
import { expect, expectTypeOf, it } from 'vitest';
import type { RequestChange as ServerChange, RequestPorts } from '../../src/slices/content-landing/index.server.ts';
import { decodeLibraryJson } from '../../src/slices/references/index.server.ts';
import { openRequests } from '../../src/slices/requests/index.server.ts';
import {
	createRequestClient, type RequestChange, type RequestDraft, type RequestLocationJson,
	type RequestRow, type RequestState
} from '../../src/slices/requests/index.ts';

const workspace = 'paper';
const id = 'a44e2488-55dd-4a2a-a809-64afbe6a0517';
const file = 'library/requests/' + id + '.json';
const collection = '/api/w/paper/requests';
const individual = collection + '/library/' + id;
const tag = (bytes: Uint8Array) => '"' + createHash('sha256').update(bytes).digest('hex') + '"';

it('라이브러리의 파일·강한 태그·상태와 답을 같은 사본의 저장 포트에서 다시 읽는다', async () => {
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
				return Response.json({ workspace, writable: true, held: false, requests });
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
	expect(saved).toMatchObject({ ok: true, request: { ...row.request, status: 'done', reply: '반영했습니다.' } });
	expect(await client.read({ deck: null, id })).toEqual(saved);
	expect(sent).toEqual([
		['GET', collection, null], ['POST', collection, null], ['GET', collection, null],
		['PUT', individual, row.etag], ['GET', collection, null], ['GET', individual, null]
	]);
	client.dispose();
});

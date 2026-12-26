import { expect, it, vi } from 'vitest';
import { keepFinal, loadFinals, removeFinal, renameFinal, restoreFinal } from './final-requests.client.ts';
import type { FinalRow } from './final.wire.ts';

const etag = '"' + 'a'.repeat(64) + '"';
const final: FinalRow = {
	id: '2026-12-28-1a2b3c4d', name: '학회 발표', made: '2026-12-28T05:12:33.120Z', deck: { id: 'talk', title: '발표', exists: true },
	slides: 26, stops: 60, size: 13_902_113, cover: true, etag
};
const answers = (...replies: [number, unknown][]) => {
	const request = vi.fn<typeof fetch>();
	for (const [status, body] of replies) request.mockResolvedValueOnce(Response.json(body, { status }));
	return request;
};
const { signal } = new AbortController();
const order = { url: '/api/finals', deck: 'talk', etag, name: '학회 발표', signal };

it('목록을 읽고, 꼴이 틀리거나 닿지 못하면 null 이다', async () => {
	const list = { writable: true, finals: [final], unreadable: [{ id: '2026-12-01-00000000', message: '기록을 읽지 못했습니다.' }] };
	expect(await loadFinals('/finals.json', signal, answers([200, list]))).toEqual({ ...list, revision: null });
	const told = vi.fn<typeof fetch>().mockResolvedValue(Response.json(list, { headers: { 'X-Hub-Event-Revision': 'now' } }));
	expect((await loadFinals('/finals.json', signal, told))?.revision).toBe('now');
	expect(await loadFinals('/finals.json', signal, answers([200, { ...list, finals: [{ ...final, stops: -1 }] }]))).toBeNull();
	expect(await loadFinals('/finals.json', signal, answers([503, list]))).toBeNull();
	expect(await loadFinals('/finals.json', signal, vi.fn<typeof fetch>().mockRejectedValue(new TypeError('끊김')))).toBeNull();
});

it('검사가 끝나지 않았으면 같은 요청을 다시 보내고, 끝나면 보관한 최종본을 준다', async () => {
	const request = answers([202, { state: 'checking' }], [202, { state: 'checking' }], [201, { state: 'kept', final }]);
	const checking = vi.fn();
	const pause = vi.fn(async () => {});
	expect(await keepFinal({ ...order, checking, request, pause })).toEqual({ state: 'kept', final });
	expect(checking).toHaveBeenCalledTimes(2);
	expect(pause).toHaveBeenCalledTimes(2);
	const bodies = request.mock.calls.map(([, init]) => init?.body);
	expect(bodies).toHaveLength(3);
	expect(new Set(bodies).size).toBe(1);
	expect(JSON.parse(String(bodies[0]))).toEqual({ deck: 'talk', etag, name: '학회 발표' });
});

it('알고도 보관하겠다고 한 때만 까닭을 본 파일의 해시를 anyway 로 보낸다', async () => {
	const request = answers([201, { state: 'kept', final }]);
	await keepFinal({ ...order, anyway: 'b'.repeat(64), checking: vi.fn(), request });
	expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toMatchObject({ anyway: 'b'.repeat(64) });
});

it('거절은 까닭과 자리를 그대로 전하고 다시 보내지 않는다', async () => {
	const refused = { state: 'refused', code: 'differs', message: '화면과 다르게 보이는 단계가 있습니다: 4번', stops: [4], sha256: 'b'.repeat(64) };
	const request = answers([409, refused]);
	expect(await keepFinal({ ...order, checking: vi.fn(), request })).toEqual(refused);
	expect(request).toHaveBeenCalledOnce();
});

it('덱이 그사이 바뀌었거나 답을 받지 못하면 보관했다고 하지 않는다', async () => {
	const ask = (request: typeof fetch) => keepFinal({ ...order, checking: vi.fn(), request });
	expect(await ask(answers([412, { message: '덱이 바뀌었습니다.' }]))).toEqual({ state: 'failed', message: expect.stringContaining('그사이 덱이 바뀌어') });
	expect(await ask(answers([409, { message: '외부 변경을 먼저 처리해 주세요.' }]))).toEqual({ state: 'failed', message: '외부 변경을 먼저 처리해 주세요.' });
	const unknown = { state: 'failed', message: expect.stringContaining('확인하지 못했습니다') };
	expect(await ask(answers([500, { message: '안쪽 오류' }]))).toEqual(unknown);
	expect(await ask(answers([201, { state: 'kept', final: { ...final, etag: '' } }]))).toEqual(unknown);
	expect(await ask(vi.fn<typeof fetch>().mockRejectedValue(new TypeError('끊김')))).toEqual(unknown);
});

it('창을 닫으면 검사가 끝나기를 더 묻지 않는다', async () => {
	const life = new AbortController();
	const request = answers([202, { state: 'checking' }], [201, { state: 'kept', final }]);
	const waiting = keepFinal({ ...order, signal: life.signal, checking: () => life.abort(), request });
	expect((await waiting).state).toBe('failed');
	expect(request).toHaveBeenCalledOnce();
});

it('이름 바꾸기, 지우기, 되돌리기는 본 판의 태그와 지운 커밋을 보낸다', async () => {
	const url = '/api/finals/' + final.id;
	const commit = 'c'.repeat(40);
	const renamed = answers([200, { final: { ...final, name: '새 이름' } }]);
	expect(await renameFinal({ url, etag, name: '새 이름', signal, request: renamed })).toEqual({ ok: true, value: { ...final, name: '새 이름' } });
	expect(renamed).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({
		method: 'PUT', body: JSON.stringify({ name: '새 이름' }), headers: { 'Content-Type': 'application/json', 'If-Match': etag }
	}));

	const removed = answers([200, { commit }]);
	expect(await removeFinal({ url, etag, signal, request: removed })).toEqual({ ok: true, value: commit });
	expect(removed).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({
		method: 'DELETE', headers: { 'Content-Type': 'application/octet-stream', 'If-Match': etag }
	}));

	const restored = answers([201, { final }]);
	expect(await restoreFinal({ url, commit, signal, request: restored })).toEqual({ ok: true, value: final });
	expect(restored).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({ method: 'POST', body: JSON.stringify({ undelete: commit }) }));
});

it('쓰기가 거절되면 서버의 글을, 답을 모르면 확인하라는 글을 준다', async () => {
	const url = '/api/finals/' + final.id;
	expect(await removeFinal({ url, etag, signal, request: answers([412, { message: '그사이 이름이 바뀌었습니다.' }]) }))
		.toEqual({ ok: false, message: '그사이 이름이 바뀌었습니다.' });
	expect(await removeFinal({ url, etag, signal, request: answers([409, {}]) })).toEqual({ ok: false, message: '최종본을 삭제하지 못했습니다.' });
	for (const reply of [[200, {}], [502, { message: '안쪽 오류' }]] satisfies [number, unknown][]) {
		expect(await removeFinal({ url, etag, signal, request: answers(reply) })).toEqual({ ok: false, message: expect.stringContaining('확인하지 못했습니다') });
	}
});

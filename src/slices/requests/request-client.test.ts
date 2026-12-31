/** 같은 id를 복제한 덱과 다른 작업 공간, 늦게 도착한 답을 브라우저 경계에서 가른다. */
import { afterEach, expect, it, vi } from 'vitest';
import { readList } from './response.client.ts';
import {
	createRequestClient, formatRequest, requestPath, type RequestJson, type RequestState
} from './index.ts';
import { targetHref } from './list.client.ts';
import { canUsePosition, placePicture, positionNotice } from './place.client.ts';

const id = 'ee3c728d-493a-4828-86ae-9865f13a3504';
const tag = '"' + 'a'.repeat(64) + '"';
const next = '"' + 'b'.repeat(64) + '"';
const draft = { deck: 'book', target: { segment: 'first' }, text: '제목을 바꿔 주세요.' };
const open: RequestJson = { id, at: '2026-12-21T13:45:32Z', target: draft.target, text: draft.text, status: 'open' };
const done: RequestJson = { ...open, status: 'done', reply: '바꿨습니다.' };
const row = (deck = 'book', request: RequestJson = open, etag = tag) => ({
	file: requestPath(deck, id), deck, id, etag, request, raw: formatRequest(request), issues: []
});
const list = (requests: unknown[] = [], workspace: string | null = null, writable = true, held = false, revision?: string) =>
	Response.json({ workspace, writable, held, requests }, { headers: revision ? { 'X-Hub-Event-Revision': revision } : {} });
const subscribed = (revision: string) => new MessageEvent('subscribed', { data: '{}', lastEventId: 'greeting:' + revision });
const file = (request: RequestJson, etag = tag, status = 200) => Response.json(request, { status, headers: { etag } });
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function sourceEvents() {
	const target = new EventTarget();
	return Object.assign(target, {
		readyState: 1, close: vi.fn(),
		notice(value: unknown = { deck: 'book', id }) {
			target.dispatchEvent(new MessageEvent('requests', { data: JSON.stringify(value) }));
		}
	});
}

function take<T>(replies: T[]) {
	const reply = replies.shift();
	if (!reply) throw new Error('준비한 응답보다 많이 호출했습니다.');
	return reply;
}

afterEach(() => vi.unstubAllGlobals());

function session(send: typeof fetch, workspace: string | null = null, source = sourceEvents()) {
	const states: RequestState[] = [];
	const request = vi.fn(send);
	const client = createRequestClient({
		workspace, base: '/hub', openEvents: () => source, request, publish: (state) => states.push(state)
	});
	return { client, request, source, states, state: () => states[states.length - 1] };
}

it('구독과 재연결 때 최신 목록을 읽고, 같은 id를 가진 다른 덱의 행을 유지한다', async () => {
	const replies = [list([row(), row('copy')]), list([row('book', done, next), row('copy')]), list([row('book', done, next)], null, false)];
	const { client, source, request, state } = session(async () => take(replies));
	client.start();
	client.start();
	expect(state().loading).toBe(true);
	await tick();
	const copy = state().requests[1];
	expect(request.mock.calls[0][0]).toBe('/hub/api/requests');
	source.dispatchEvent(new Event('request-list'));
	source.notice({ id: 'wrong', deck: 'book' });
	expect(request).toHaveBeenCalledTimes(1);
	source.notice();
	source.notice();
	await tick();
	expect(request).toHaveBeenCalledTimes(2);
	expect(state().requests[0].request).toEqual(done);
	expect(state().requests[1]).toBe(copy);
	source.dispatchEvent(new Event('error'));
	expect(state()).toMatchObject({ disconnected: true, writable: true });
	source.dispatchEvent(new Event('open'));
	await tick();
	expect(state()).toMatchObject({ disconnected: false, writable: false, requests: [{ request: done }] });
	client.dispose();
	source.notice();
	source.dispatchEvent(new Event('open'));
	await tick();
	expect(request).toHaveBeenCalledTimes(3);
	expect(source.close).toHaveBeenCalledTimes(1);
});

it('재연결한 뒤 마지막 조회가 끝날 때까지 이전 목록을 잠그고 권한과 요청을 함께 갱신한다', async () => {
	const first = Promise.withResolvers<Response>();
	const last = Promise.withResolvers<Response>();
	const replies = [Promise.resolve(list([row()])), first.promise, last.promise];
	const { client, source, state } = session(() => take(replies));
	client.start();
	await tick();
	const previous = state().requests;
	source.dispatchEvent(new Event('error'));
	source.dispatchEvent(new Event('open'));
	expect(state()).toMatchObject({ disconnected: true, writable: true });
	expect(state().requests).toBe(previous);
	source.notice();
	await tick();
	first.resolve(list([row()]));
	await tick();
	expect(state().disconnected).toBe(true);
	last.resolve(list([row('book', done, next)], null, false));
	await tick();
	expect(state()).toMatchObject({ disconnected: false, writable: false, requests: [{ request: done }] });
	client.dispose();
});

it('같은 목록으로 돌아와도 연결 상태를 갱신하고, 일시적인 실패와 조회 거절을 구분한다', async () => {
	const replies = [list([row()]), list([row()]), new Response('', { status: 503 }), new Response('', { status: 404 }), list([], null, false)];
	const { client, source, state } = session(async () => take(replies));
	client.start();
	await tick();
	const previous = state().requests;
	source.dispatchEvent(new Event('error'));
	source.dispatchEvent(new Event('open'));
	await tick();
	expect(state().disconnected).toBe(false);
	expect(state().requests).toBe(previous);
	await client.refresh();
	expect(state()).toMatchObject({ refused: false, error: expect.any(String) });
	await client.refresh();
	expect(state()).toMatchObject({ refused: true, error: expect.any(String) });
	await client.refresh();
	expect(state()).toMatchObject({ refused: false, error: null, requests: [] });
	client.dispose();
});

it.each(['decks', 'library', 'build'])('%s가 바뀌면 남긴 요청의 까닭을 다시 읽고, 구독할 때의 인사로는 읽지 않는다', async (type) => {
	const issue = { file: row().file, rule: 'request-target', path: '/target', message: '없는 구간' };
	const replies = [list([row()]), list([{ ...row(), issues: [issue] }]), list([row()])];
	const { client, source, request, state } = session(async () => take(replies));
	client.start();
	await tick();
	source.dispatchEvent(new MessageEvent(type, { data: '{}', lastEventId: 'greeting:first' }));
	await tick();
	expect(request).toHaveBeenCalledTimes(1);
	expect(state().revision).toBe(0);
	source.dispatchEvent(new MessageEvent(type, { data: '{}', lastEventId: 'gone' }));
	await tick();
	expect(state().requests[0].issues).toEqual([issue]);
	// 대상의 그림도 같은 주소로는 다시 읽지 않으므로 바뀐 차례를 함께 알린다.
	expect(state().revision).toBe(1);
	source.dispatchEvent(new MessageEvent(type, { data: '{}', lastEventId: 'back' }));
	await tick();
	expect(state().requests[0].issues).toEqual([]);
	client.dispose();
	source.dispatchEvent(new MessageEvent(type, { data: '{}', lastEventId: 'later' }));
	await tick();
	expect(request).toHaveBeenCalledTimes(3);
});

it('덱 파일은 그대로이고 굽기만 나아간 알림으로는 다시 읽지 않는다', async () => {
	const replies = [list([row()]), list([row()]), list([row()])];
	const { client, source, request, state } = session(async () => take(replies));
	client.start();
	await tick();
	const send = async (data: string) => {
		source.dispatchEvent(new MessageEvent('decks', { data, lastEventId: 'next' }));
		await tick();
		return [request.mock.calls.length, state().revision];
	};
	expect(await send('{"revision":"a","tags":{}}')).toEqual([1, 0]);
	expect(await send('{"revision":"b","tags":{"demo":"\\"a\\""}}')).toEqual([2, 1]);
	expect(await send('{"revision":"c"}')).toEqual([3, 2]);
	client.dispose();
});

it('잠기지 않은 읽기 전용 목록은 굽기만 나아간 알림으로 다시 읽지 않는다', async () => {
	const replies = [list([row()], null, false), list([row()], null, false)];
	const { client, source, request, state } = session(async () => take(replies));
	client.start();
	await tick();
	expect(state()).toMatchObject({ held: false, writable: false, error: null });
	source.dispatchEvent(new MessageEvent('decks', { data: '{"revision":"a","tags":{}}', lastEventId: 'next' }));
	await tick();
	expect(request).toHaveBeenCalledTimes(1);
	client.dispose();
});

it.each([
	['남긴 요청이 있는', [row()]],
	['비어 있는', []]
])('잠겼거나 읽지 못한 동안에는 %s 목록도 굽기만 나아간 알림에 풀렸는지 다시 읽는다', async (_, rows) => {
	const replies = [list(rows, null, false, true), new Response('', { status: 503 }), list(rows)];
	const { client, source, request, state } = session(async () => take(replies));
	client.start();
	await tick();
	const send = async () => {
		source.dispatchEvent(new MessageEvent('decks', { data: '{"revision":"a","tags":{}}', lastEventId: 'next' }));
		await tick();
		return [request.mock.calls.length, state().writable];
	};
	expect(state()).toMatchObject({ held: true, writable: false });
	expect(await send()).toEqual([2, false]);
	expect(await send()).toEqual([3, true]);
	expect(await send()).toEqual([3, true]);
	client.dispose();
});

it('열린 실험은 요청 파일이 없어도 인계 알림에 서버의 쓰기 권한을 다시 확인한다', async () => {
	const replies = [list([], 'paper'), list([], 'paper', false)];
	const { client, source, request, state } = session(async () => take(replies), 'paper');
	client.start();
	await tick();
	expect(state().writable).toBe(true);
	for (const type of ['build', 'library', 'decks']) source.dispatchEvent(new Event(type));
	await tick();
	expect(request).toHaveBeenCalledTimes(1);
	source.dispatchEvent(new MessageEvent('request-list', { data: '{}' }));
	await tick();
	expect(state()).toMatchObject({ workspace: 'paper', writable: false, requests: [], error: null });
	client.dispose();
	source.dispatchEvent(new MessageEvent('request-list', { data: '{}' }));
	await tick();
	expect(request).toHaveBeenCalledTimes(2);
});

const files = () => Response.json({ workspace: 'paper', writable: false, canCreate: true, held: false, requests: [] });

it('파일과 쓰기 권한이 그대로여도 새 요청 허용과 해제를 인계 알림으로 갱신한다', async () => {
	const replies = [list([], 'paper', false), files(), list([], 'paper', false)];
	const { client, source, request, state } = session(async () => take(replies), 'paper');
	client.start();
	await tick();
	const rows = state().requests;
	source.dispatchEvent(new Event('request-list'));
	await tick();
	expect(state()).toMatchObject({ writable: false, canCreate: true });
	source.dispatchEvent(new Event('request-list'));
	await tick();
	expect(state().requests).toBe(rows);
	expect(state().canCreate).not.toBe(true);
	expect(await client.create(draft)).toMatchObject({ ok: false, status: 403 });
	expect(request).toHaveBeenCalledTimes(3);
	client.dispose();
});

it.each(['조회 거절', '응답 오류', '저장 거절'])('%s 뒤에는 앞서 받은 새 요청 허용을 쓰지 않는다', async (reason) => {
	const replies = [files(), reason === '응답 오류' ? Response.json({}) : Response.json({ message: '거절됨' }, { status: 403 })];
	const { client, state, request } = session(async () => take(replies), 'paper');
	await client.refresh();
	expect(state().canCreate).toBe(true);
	if (reason === '저장 거절') expect(await client.create(draft)).toMatchObject({ ok: false, status: 403 });
	else await client.refresh();
	expect(state().error).toBeTruthy();
	expect(state().canCreate).not.toBe(true);
	expect(await client.create(draft)).toMatchObject({ ok: false, status: 403 });
	expect(request).toHaveBeenCalledTimes(2);
	client.dispose();
});

it('최신 알림 뒤에 끝난 첫 읽기와 다른 사본으로 전환한 뒤의 읽기를 버린다', async () => {
	const first = Promise.withResolvers<Response>();
	const late = Promise.withResolvers<Response>();
	const replies = [first.promise, Promise.resolve(list([row('book', done, next)], 'paper')), late.promise];
	const { client, request, source, states, state } = session(async () => take(replies), 'paper');
	client.start();
	source.notice();
	await tick();
	first.resolve(list([row()], 'paper'));
	await tick();
	expect(request.mock.calls[0][0]).toBe('/hub/api/w/paper/requests');
	expect(state().requests[0]).toMatchObject({ workspace: 'paper', request: done });
	const pending = client.refresh();
	client.dispose();
	const count = states.length;
	late.resolve(list([row()], 'paper'));
	await pending;
	expect(states).toHaveLength(count);
	expect(request.mock.calls[2][1]?.signal?.aborted).toBe(true);
});

it('나눠 쓸 연결을 받지 않으면 직접 열고 한 번만 닫으며, 연결이 돌아오면 첫 읽기와 연결 사이에 빠진 요청을 채운다', async () => {
	const events = sourceEvents();
	const urls: string[] = [];
	vi.stubGlobal('EventSource', function openEvents(url: string) { urls.push(url); return events; });
	const publish = vi.fn();
	const request = vi.fn<typeof fetch>().mockResolvedValueOnce(list([], 'paper')).mockResolvedValueOnce(list([row()], 'paper'));
	const client = createRequestClient({ workspace: 'paper', request, publish });
	client.start();
	await tick();
	events.dispatchEvent(new Event('open'));
	events.dispatchEvent(subscribed('later'));
	await tick();
	expect(urls).toEqual(['/w/paper/events']);
	expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ requests: [expect.objectContaining({ request: open })] }));
	client.dispose();
	client.dispose();
	expect(events.close).toHaveBeenCalledTimes(1);
});

it.each<[string, () => Response, number]>([
	['같은 판이면 다시 읽지 않고', () => list([row()], null, true, false, 'now'), 1],
	['판이 다르면 그 사이의 변경을 다시 읽고', () => list([row()], null, true, false, 'before'), 2],
	['판을 싣지 않은 답이면 다시 읽고', () => list([row()]), 2],
	['첫 조회가 실패했으면 다시 읽고', () => Response.json({}, { status: 503, headers: { 'X-Hub-Event-Revision': 'now' } }), 2]
])('구독한 때와 첫 조회가 %s, 연결과 답 가운데 무엇이 먼저 와도 같다', async (_, answer, reads) => {
	for (const early of [true, false]) {
		const first = Promise.withResolvers<Response>();
		const replies = [first.promise, Promise.resolve(list([row('book', done, next)], null, true, false, 'now'))];
		const { client, source, request, state } = session(async () => take(replies));
		client.start();
		const connect = () => {
			source.dispatchEvent(new Event('open'));
			source.dispatchEvent(subscribed('now'));
			// 라이브의 인사는 지금 상태만 알린다.
			for (const type of ['build', 'decks']) source.dispatchEvent(new MessageEvent(type, { data: '{}', lastEventId: 'greeting:now' }));
		};
		if (early) connect();
		first.resolve(answer());
		await tick();
		if (!early) connect();
		await tick();
		expect(request).toHaveBeenCalledTimes(reads);
		expect(state()).toMatchObject({ error: null, requests: [{ request: reads === 1 ? open : done }] });
		client.dispose();
	}
});

it('구독한 뒤에 온 실제 알림은 첫 답을 기다리지 않고 읽고, 그 조회가 있으면 판을 비교하느라 더 읽지 않는다', async () => {
	const first = Promise.withResolvers<Response>();
	const replies = [first.promise, Promise.resolve(list([row('book', done, next)], null, true, false, 'later'))];
	const { client, source, request, state } = session(async () => take(replies));
	client.start();
	source.dispatchEvent(subscribed('now'));
	source.notice();
	await tick();
	first.resolve(list([row()], null, true, false, 'before'));
	await tick();
	expect(request).toHaveBeenCalledTimes(2);
	expect(state()).toMatchObject({ requests: [{ request: done }] });
	client.dispose();
});

it('읽을 수 없는 줄의 원문과 대상 소실 진단을 보존하고 잘못된 목록으로 정상 판을 덮지 않는다', async () => {
	const issue = { file: row().file, rule: 'request-target', path: '/target', message: '없는 제목' };
	const bad = { file: 'library/requests/bad.json', deck: null, id: null, raw: '{', request: null, etag: tag };
	const initial = [{ ...row(), issues: [issue] }, { ...bad, issues: [{ ...issue, file: bad.file }] }];
	const replies = [list(initial), list([row()], 'paper'), list([{ ...row(), etag: 'W/' + tag }]),
		list([{ ...row(), request: done }]), list([row(), row()]), list([row()])];
	const { client, state } = session(async () => take(replies));
	await client.refresh();
	const before = state().requests;
	expect(before).toMatchObject(initial);
	for (let i = 0; i < 4; i++) {
		await client.refresh();
		expect(state().requests).toBe(before);
		expect(state().error).toBeTruthy();
		expect(state().writable).toBe(false);
	}
	await client.refresh();
	expect(state()).toMatchObject({ error: null, writable: true, requests: [{ request: open, issues: [] }] });
});

it('작업 공간과 파일 경로를 고정하고 412 뒤에는 새 태그와 답만 읽는다', async () => {
	const replies = [list([row()], 'paper'), Response.json({ message: '다른 답이 먼저 도착했습니다.' }, { status: 412 }),
		list([row('book', done, next)], 'paper'), file(done, next)];
	const { client, state, request } = session(async () => take(replies), 'paper');
	await client.refresh();
	const selected = state().requests[0];
	const patch = { status: 'done' as const, reply: '쓰던 답' };
	expect((await client.update({ ...selected, workspace: null }, patch)).ok).toBe(false);
	expect((await client.update({ ...selected, deck: 'copy' }, patch)).ok).toBe(false);
	expect(request).toHaveBeenCalledTimes(1);
	expect(await client.update(selected, patch)).toMatchObject({ ok: false, status: 412, unknown: false });
	const [url, options] = request.mock.calls[1];
	expect(url).toBe('/hub/api/w/paper/requests/decks/book/' + id);
	expect(options?.method).toBe('PUT');
	expect(new Headers(options?.headers).get('if-match')).toBe(tag);
	expect(JSON.parse(String(options?.body))).toEqual(patch);
	expect(patch.reply).toBe('쓰던 답');
	expect(state().requests[0]).toMatchObject({ etag: next, request: done });
	expect(await client.read({ deck: 'book', id })).toEqual({ ok: true, request: done, etag: next });
	expect(request).toHaveBeenCalledTimes(4);
});

it.each([null, 'W/' + tag, '*', '"short"'])('개별 GET에서 강한 태그가 없으면 응답을 거절한다 (%s)', async (etag) => {
	const { client } = session(async () => Response.json(done, { headers: etag ? { etag } : {} }));
	expect((await client.read({ deck: 'book', id })).ok).toBe(false);
});

it('다른 id와 중복 키, 깨진 UTF-8을 정상 요청으로 읽지 않는다', async () => {
	const replies = [file({ ...open, id: '9a4e79b1-6065-49f0-8ef1-40492596ad74' }),
		new Response(formatRequest(open).replace('"text"', '"te\\u0078t":"다른 글","text"'), { headers: { etag: tag } }),
		new Response(new Uint8Array([255]), { headers: { etag: tag } })];
	const { client } = session(async () => take(replies));
	for (let i = 0; i < 3; i++) expect((await client.read({ deck: 'book', id })).ok).toBe(false);
});

it('읽기 전용과 저장 도중 인계된 사본에서는 쓰기를 막는다', async () => {
	const replies = [list([], null, false), list(), Response.json({ message: '인계된 사본입니다.' }, { status: 403 })];
	const { client, state, request } = session(async () => take(replies));
	await client.refresh();
	expect((await client.create(draft)).ok).toBe(false);
	await client.refresh();
	expect(await client.create(draft)).toMatchObject({ ok: false, status: 403, unknown: false });
	expect(state().writable).toBe(false);
	expect((await client.create(draft)).ok).toBe(false);
	expect(request).toHaveBeenCalledTimes(3);
});

it.each(['분실', '불명', '태그 누락', '다른 글'])('새 요청 저장 결과가 %s이어도 POST를 되풀이하지 않는다', async (problem) => {
	const body = { ...draft };
	const { client, request, state } = session(async (_, init) => {
		if (init?.method !== 'POST') return list();
		if (problem === '분실') throw new TypeError('offline');
		if (problem === '불명') return Response.json({ message: '확인 필요' }, { status: 503 });
		if (problem === '태그 누락') return Response.json(open, { status: 201 });
		return file({ ...open, text: '다른 글' }, tag, 201);
	});
	await client.refresh();
	expect(await client.create(body)).toMatchObject({ ok: false, unknown: true });
	expect(body).toEqual(draft);
	await client.refresh();
	expect(state().requests).toEqual([]);
	expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
});

it('전송 뒤 사용자가 다른 곳을 짚고 초안을 고쳐도 보낸 대상과 글로 응답을 대조한다', async () => {
	const waiting = Promise.withResolvers<Response>();
	const { client, request } = session(async (_, init) => init?.method === 'POST' ? waiting.promise : list());
	await client.refresh();
	const writing = { ...draft, target: { ...draft.target } };
	const pending = client.create(writing);
	writing.target.segment = 'second';
	writing.text = '새 초안';
	waiting.resolve(file(open, tag, 201));
	expect(await pending).toEqual({ ok: true, request: open, etag: tag });
	expect(writing).toMatchObject({ text: '새 초안', target: { segment: 'second' } });
	expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual(draft);
});

it('읽는 사이 같은 파일의 답을 목록에서 받으면 뒤늦게 읽은 전 상태를 돌려주지 않는다', async () => {
	const waiting = Promise.withResolvers<Response>();
	const replies = [Promise.resolve(list([row()])), waiting.promise, Promise.resolve(list([row('book', done, next)]))];
	const { client, state } = session(async () => take(replies));
	await client.refresh();
	const pending = client.read({ deck: 'book', id });
	await client.refresh();
	waiting.resolve(file(open));
	expect((await pending).ok).toBe(false);
	expect(state().requests[0].request).toEqual(done);
});

it('사본을 떠나면 늦은 저장 결과를 게시하지도, 다른 사본에서 다시 전송하지도 않는다', async () => {
	const waiting = Promise.withResolvers<Response>();
	const { client, request, states } = session(async (_, init) => init?.method === 'POST' ? waiting.promise : list());
	await client.refresh();
	const pending = client.create(draft);
	client.dispose();
	waiting.resolve(file(open, tag, 201));
	expect(await pending).toMatchObject({ ok: false, unknown: true });
	expect(request).toHaveBeenCalledTimes(2);
	expect(states).toHaveLength(1);
});

it('대상 검사가 실패하면 서버 진단을 전하고 목록과 입력을 보존한다', async () => {
	const issue = { file: row().file, path: '/target', rule: 'request-target', message: '대상 없음' };
	const replies = [list([row()]), Response.json({ message: '대상을 확인해 주세요.', issues: [issue] }, { status: 422 })];
	const { client, request, state } = session(async () => take(replies));
	await client.refresh();
	const before = state();
	const input = { ...draft };
	expect(await client.create(input)).toMatchObject({ ok: false, unknown: false, status: 422, issues: [issue] });
	expect(state()).toBe(before);
	expect(input).toEqual(draft);
	expect(request).toHaveBeenCalledTimes(2);
});

it('외부 변경으로 거절되면 사유는 그대로 전하고 목록을 다시 읽어 잠긴 상태를 알린다', async () => {
	const message = '외부 변경을 먼저 확인해 주세요.';
	const replies = [list([row()]), Response.json({ message }, { status: 409 }), list([row()], null, false, true)];
	const { client, state, request } = session(async () => take(replies));
	await client.refresh();
	expect(await client.create(draft)).toMatchObject({ ok: false, status: 409, unknown: false, message });
	expect(state()).toMatchObject({ writable: false, held: true, error: null });
	expect(request).toHaveBeenCalledTimes(3);
});

it('서버가 답하지 못한 조회는 잠긴 것으로 두어 다시 읽게 하고, 거절된 조회는 그대로 둔다', async () => {
	const replies = [
		() => list([row()]), () => Response.json({}, { status: 503 }), () => list([row()]),
		() => { throw new TypeError('연결 끊김'); }, () => list([row()]), () => Response.json({}, { status: 403 })
	];
	const { client, state } = session(async () => take(replies)());
	client.start();
	await tick();
	for (const held of [true, true, false]) {
		await client.refresh();
		expect(state()).toMatchObject({ held, writable: false, error: expect.any(String), requests: [{ id }] });
		if (!held) break;
		await client.refresh();
		expect(state()).toMatchObject({ held: false, writable: true, error: null });
	}
	client.dispose();
});

it('대상이 사라진 요청에는 답을 보내고, 읽을 수 없는 파일에는 보내지 않는다', async () => {
	const issue = { file: row().file, rule: 'request-target', path: '/target', message: '없는 구간' };
	const damaged = { ...row('copy'), request: null, raw: '{', issues: [{ ...issue, file: row('copy').file }] };
	const replies = [list([{ ...row(), issues: [issue] }, damaged]), file(done, next),
		list([{ ...row('book', done, next), issues: [issue] }, damaged])];
	const { client, state, request } = session(async () => take(replies));
	await client.refresh();
	const [target, unreadable] = state().requests;
	const patch = { status: 'done' as const, reply: '바꿨습니다.' };
	expect(await client.update(unreadable, patch)).toMatchObject({ ok: false, status: 0 });
	expect(request).toHaveBeenCalledTimes(1);
	expect(await client.update(target, patch)).toEqual({ ok: true, request: done, etag: next });
	expect(request.mock.calls[1][1]?.method).toBe('PUT');
	expect(state().requests[0]).toMatchObject({ request: done, issues: [issue] });
});

it('끝난 연결만 다시 열고 그 사이 화면을 닫으면 재접속을 취소한다', async () => {
	vi.useFakeTimers();
	try {
		const first = sourceEvents();
		const second = sourceEvents();
		const sources = [first, second];
		const openEvents = vi.fn(function createSource() { return take(sources); });
		vi.stubGlobal('EventSource', openEvents);
		const client = createRequestClient({ workspace: null, request: async () => list(), publish: () => {} });
		client.start();
		first.readyState = 0;
		first.dispatchEvent(new Event('error'));
		await vi.runOnlyPendingTimersAsync();
		expect(openEvents).toHaveBeenCalledTimes(1);
		first.readyState = 2;
		first.dispatchEvent(new Event('error'));
		await vi.runOnlyPendingTimersAsync();
		expect(openEvents).toHaveBeenCalledTimes(2);
		expect(first.close).toHaveBeenCalledTimes(1);
		second.readyState = 2;
		second.dispatchEvent(new Event('error'));
		client.dispose();
		await vi.runAllTimersAsync();
		expect(openEvents).toHaveBeenCalledTimes(2);
	} finally {
		vi.useRealTimers();
	}
});

it('저장한 요청을 즉시 읽고 목록을 다시 받는 동안에도 한 번만 표시한다', async () => {
	const pending = Promise.withResolvers<Response>();
	const replies = [Promise.resolve(list()), Promise.resolve(file(open, tag, 201)), pending.promise, Promise.resolve(list([row()]))];
	const { client, state } = session(async () => take(replies));
	await client.refresh();
	const saved = client.create(draft);
	await tick();
	expect(state().requests).toMatchObject([row()]);
	await expect(saved).resolves.toMatchObject({ ok: true });
	await client.refresh();
	pending.resolve(list());
	await tick();
	expect(state().requests).toMatchObject([row()]);
	client.dispose();
});

it('글만 남긴 직후 실험을 인계해도 권한이 바뀐 목록에 처음 보인 행의 칸이 그대로 있다', async () => {
	const pending = Promise.withResolvers<Response>();
	const replies = [Promise.resolve(list([], 'paper')), Promise.resolve(file(open, tag, 201)), pending.promise];
	const { client, state } = session(async () => take(replies), 'paper');
	await client.refresh();
	expect(await client.create(draft)).toMatchObject({ ok: true });
	const first = state().requests[0];
	expect(first).toStrictEqual({ ...row(), workspace: 'paper' });
	pending.resolve(list([{ ...row(), place: { name: '첫째', stop: 0 } }], 'paper', false));
	await tick();
	expect(state()).toMatchObject({ error: null, writable: false, requests: [first] });
	client.dispose();
});

it.each(['같음', '바뀜', '미확인', '조회 실패', '응답 오류'])('저장한 자리를 조회하는 동안에는 경고와 번호 이동을 모두 보류한다 (%s)', async (result) => {
	const marks = [{ n: 1, region: { x: 20, y: 40, w: 80, h: 60 } }];
	const marked = { ...open, target: { segment: 'first', marks }, text: '① 제목을 바꿔 주세요.' };
	const saved = row('book', marked);
	const place = { name: '첫째', stop: 0, canvas: { w: 1280, h: 720 }, samePicture: result === '같음' };
	const pending = Promise.withResolvers<Response>();
	const replies = [Promise.resolve(list([row('copy')])), Promise.resolve(file(marked, tag, 201)), pending.promise];
	const { client, state } = session(async () => take(replies));
	await client.refresh();
	const other = state().requests[0];
	expect(await client.create({ deck: 'book', target: marked.target, text: marked.text })).toMatchObject({ ok: true });
	const first = state().requests[0];
	expect(first.request).toEqual(marked);
	expect(first.checkingPlace).toBe(true);
	expect(positionNotice(first)).toBeNull();
	expect(positionNotice(first, 'summary')).toBeNull();
	expect(canUsePosition(first)).toBe(false);
	expect(targetHref(first, '', 1)).toBeNull();
	expect(placePicture(first, { base: '', generation: 'v1', revision: 0 })).toBeNull();
	if (result === '조회 실패') pending.resolve(new Response(null, { status: 503 }));
	else if (result === '응답 오류') pending.resolve(Response.json({}));
	else pending.resolve(list([result === '미확인' ? saved : { ...saved, place }, row('copy')]));
	await tick();
	const found = state().requests[0];
	expect(state().requests[1]).toBe(other);
	expect(found.request).toEqual(marked);
	expect(found).not.toHaveProperty('checkingPlace');
	expect(first.checkingPlace).toBe(true);
	expect(canUsePosition(found)).toBe(result === '같음');
	if (result === '같음') {
		expect(positionNotice(found)).toBeNull();
		expect(targetHref(found, '', 1)).toContain('mark=1');
		expect(placePicture(found, { base: '', generation: 'v1', revision: 0 })?.areas).toHaveLength(1);
	} else {
		expect(positionNotice(found)).toContain(result === '바뀜' ? '그림이 바뀌어' : '그림을 확인할 수 없어');
		expect(targetHref(found, '', 1)).toBeNull();
		expect(placePicture(found, { base: '', generation: 'v1', revision: 0 })?.areas).toBeUndefined();
	}
	if (result === '조회 실패' || result === '응답 오류') {
		replies.push(Promise.resolve(list([{ ...saved, place: { ...place, samePicture: true } }, row('copy')])));
		await client.refresh();
		expect(state().requests[0]).not.toHaveProperty('checkingPlace');
		expect(canUsePosition(state().requests[0])).toBe(true);
		expect(state().requests[1]).toBe(other);
	}
	client.dispose();
});

it('목록 조회를 갈아 끼워도 막 저장한 요청의 안내만 미루고 다른 덱의 예전 표시는 계속 보호한다', async () => {
	const area = { ...open, target: { segment: 'first', region: { x: 20, y: 40, w: 80, h: 60 } } };
	const old = row('copy', area);
	const first = Promise.withResolvers<Response>();
	const second = Promise.withResolvers<Response>();
	const replies = [Promise.resolve(list([old])), Promise.resolve(file(area, tag, 201)), first.promise, second.promise];
	const { client, state } = session(async () => take(replies));
	await client.refresh();
	const previous = state().requests[0];
	expect(positionNotice(previous)).toContain('그림을 확인할 수 없어');
	await client.create({ ...draft, target: area.target });
	const checking = client.refresh();
	first.resolve(new Response(null, { status: 503 }));
	await tick();
	expect(positionNotice(state().requests[0])).toBeNull();
	expect(canUsePosition(state().requests[0])).toBe(false);
	expect(state().requests[1]).toBe(previous);
	second.resolve(list([{ ...row('book', area), place: { samePicture: true } }, old]));
	await checking;
	expect(canUsePosition(state().requests[0])).toBe(true);
	expect(state().requests[1]).toBe(previous);
	expect(canUsePosition(previous)).toBe(false);
	expect(state().requests[0]).not.toHaveProperty('checkingPlace');
	client.dispose();
});

it.each([null, 'draft'])('요청함 목록만 접속자를 청하고 같은 파일 판의 표시 정보와 접속자 변경도 반영한다 (%s)', async (workspace) => {
	const first = { id: 'p', name: '지민' };
	const second = { id: 'other', name: '지민' };
	const reply = (viewer: unknown, requester: unknown, recentEdit: string | undefined) => Response.json({
		workspace, writable: true, held: false, viewer, requests: [{ ...row(), requester, recentEdit }]
	});
	const replies = [reply(first, first, 'deck'), reply(second, first, 'deck'), reply(second, second, 'slide'),
		new Response('', { status: 503 }), reply({ name: '지민' }, null, 'other'), list([row()], workspace)];
	const states: RequestState[] = [];
	const urls: string[] = [];
	const client = createRequestClient({
		workspace, base: '/hub', inbox: true, publish: (state) => states.push(state),
		request: async (url) => { urls.push(String(url)); return take(replies); }
	});
	const state = () => states[states.length - 1];
	await client.refresh();
	expect(urls).toEqual(['/hub/api' + (workspace ? '/w/draft' : '') + '/requests?inbox=1']);
	expect(state()).toMatchObject({ viewer: first, requests: [{ requester: first, recentEdit: 'deck' }] });
	const original = state().requests[0];
	await client.refresh();
	expect(state().viewer).toEqual(second);
	expect(state().requests[0]).toBe(original);
	await client.refresh();
	expect(state().requests[0]).toMatchObject({ requester: second, recentEdit: 'slide', etag: tag });
	await client.refresh();
	expect(state()).toMatchObject({ held: true, writable: false, requests: [{ requester: second }] });
	expect(state().error).toBeTruthy();
	await client.refresh();
	expect(state()).toMatchObject({ error: null, viewer: null, requests: [{ requester: null }] });
	expect(state().requests[0].recentEdit).toBeUndefined();
	await client.refresh();
	expect(state().viewer).toBeFalsy();
	expect(state().requests[0].request).toEqual(open);
	client.dispose();
});

it('원문이 같아도 마지막 수정자가 바뀌면 갱신하고 잘못된 이름은 버린다', async () => {
	const editor = { id: 'two', name: '서진' };
	const response = (lastEditor: unknown) => Response.json({
		workspace: null, writable: true, held: false, requests: [{ ...row(), lastEditor }]
	});
	const first = await readList(response(editor), null, []);
	expect(first?.requests[0].lastEditor).toEqual(editor);
	const next = await readList(response({ ...editor, name: 'two@example.invalid' }), null, first?.requests ?? []);
	expect(next?.requests[0].lastEditor).toBeUndefined();
	expect(next?.requests[0].request).toEqual(open);
});

it('옛 요청의 출처만 바뀌어도 갱신하며 옛 이름은 접속자 정보로 쓰지 않는다', async () => {
	const name = '가온';
	const id = 'legacy:' + 'a'.repeat(64);
	const git = { id, name, source: 'git' };
	const assigned = { ...git, source: 'assigned' };
	const response = (requester: unknown) => Response.json({
		workspace: null, writable: true, held: false, viewer: git, requests: [{ ...row(), requester }]
	});
	const first = await readList(response(git), null, []);
	expect(first).toMatchObject({ viewer: null, requests: [{ requester: git }] });
	const second = await readList(response(assigned), null, first?.requests ?? []);
	expect(second).toMatchObject({ viewer: null, requests: [{ requester: assigned }] });
});

it('출처가 없거나 잘못된 옛 식별값과 출처가 잘못 붙은 계정은 작성자만 비운다', async () => {
	const name = '가온';
	const id = 'legacy:' + 'a'.repeat(64);
	const broken = [
		{ id, name }, { id: 'legacy:' + name, name, source: 'git' }, { id: 'local', name, source: 'assigned' },
		{ id, name: ' ', source: 'git' }, { id, name, source: 'Git' }, { id, name, source: '__proto__' },
		...[null, 0, true, [], {}, 'git', 'other'].map((source) => ({ id: 'one', name, source }))
	];
	for (const requester of broken) {
		const response = Response.json({ workspace: null, writable: true, held: false, viewer: requester, requests: [{ ...row(), requester }] });
		expect(await readList(response, null, [])).toMatchObject({ viewer: null, requests: [{ requester: null, request: open }] });
	}
});

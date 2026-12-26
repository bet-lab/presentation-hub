/** 두 덱을 함께 바꾸는 요청 하나와, 답이 끊긴 자리마다 화면에 말할 수 있는 결과를 대조한다. */
import { expect, it } from 'vitest';
import type { DeckJson } from './format.wire.ts';
import { moveDecks } from './move.client.ts';

const tag = (digit: string) => '"' + digit.repeat(64) + '"';
const deck = (id: string, notes = ''): DeckJson => ({
	v: 1, id, title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [{ id: 'one', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '글' }, beats: [], notes }]
});
const commit = 'c'.repeat(40);
const done = { commit, from: { etag: tag('c') }, to: { etag: tag('d') } };

function sender() {
	const calls: { url: string; init: RequestInit }[] = [];
	const replies: (Response | Error)[] = [];
	const controller = new AbortController();
	const input = {
		id: 'demo', workspace: 'test', etag: tag('a'), to: { id: 'other', etag: tag('b') }, count: 2, undo: false,
		from: deck('demo'), deck: deck('other'), signal: controller.signal,
		request: async (url: string | URL | Request, init: RequestInit = {}) => {
			calls.push({ url: String(url), init });
			const reply = replies.shift() ?? new Error('예정하지 않은 요청');
			if (reply instanceof Error) throw reply;
			return reply;
		}
	};
	return { calls, replies, input, controller };
}

it('두 덱의 새 내용과 두 태그를 요청 하나에 싣고 두 덱의 새 태그를 받는다', async () => {
	const { calls, replies, input } = sender();
	replies.push(Response.json(done), Response.json(done));
	const moved = { state: 'moved', commit, from: tag('c'), to: tag('d') };
	expect(await moveDecks(input)).toEqual(moved);
	expect(await moveDecks({ ...input, workspace: undefined, undo: true })).toEqual(moved);
	expect(calls.map(({ url }) => url)).toEqual(['/api/w/test/decks/demo/move', '/api/decks/demo/move']);
	const [{ init }] = calls;
	expect([init.method, init.redirect, init.signal]).toEqual(['POST', 'error', input.signal]);
	expect(Object.fromEntries(new Headers(init.headers))).toEqual({ 'content-type': 'application/json', 'if-match': tag('a') });
	expect(calls.map(({ init }) => JSON.parse(String(init.body)))).toEqual([false, true].map((undo) => (
		{ to: { id: 'other', etag: tag('b') }, count: 2, undo, from: deck('demo'), deck: deck('other') }
	)));
});

it('4xx만 두 덱이 그대로라고 답하고, 나머지는 결과를 모른다고 답하며 다시 보내지 않는다', async () => {
	const { calls, replies, input } = sender();
	const refused = (changed: string[], message: string) => ({ state: 'refused', changed, message });
	const message = '거절됨';
	const cases: [Response | Error, object][] = [
		[Response.json({ changed: ['to'], message }, { status: 412 }), refused(['to'], message)],
		[Response.json({ changed: ['from', 'to'], message }, { status: 412 }), refused(['from', 'to'], message)],
		[Response.json({ message }, { status: 412 }), refused([], message)],
		[Response.json({ changed: 'to', message }, { status: 412 }), refused([], message)],
		[Response.json({ message, issues: [] }, { status: 422 }), refused([], message)],
		[new Response('<html>', { status: 403 }), refused([], '슬라이드를 옮기지 못했습니다.')],
		[Response.json({ message }, { status: 503 }), { state: 'unknown' }],
		[new Error('끊김'), { state: 'unknown' }],
		[new Response(null, { status: 204 }), { state: 'unknown' }],
		[new Response('{"commit"', { status: 200 }), { state: 'unknown' }],
		[Response.json({ ...done, to: { etag: '*' } }), { state: 'unknown' }],
		[Response.json({ ...done, from: undefined }), { state: 'unknown' }]
	];
	for (const [reply, expected] of cases) {
		replies.push(reply);
		expect(await moveDecks(input)).toEqual(expected);
	}
	expect(calls).toHaveLength(cases.length);
});

it('보내기 전에 막을 수 있는 것은 보내지 않고, 보낸 뒤 그만두면 결과를 모른다고 답한다', async () => {
	const { calls, input, controller } = sender();
	const long = deck('other', 'a'.repeat(512 * 1024));
	expect(await moveDecks({ ...input, deck: long })).toEqual({ state: 'refused', changed: [], message: '저장할 덱이 512 KiB를 넘습니다.' });
	for (const wrong of [
		{ etag: '*' }, { to: { id: 'other', etag: '' } }, { to: { id: 'demo', etag: tag('b') }, deck: deck('demo') }, { to: { id: '..', etag: tag('b') } },
		{ workspace: '..' }, { from: deck('other') }, { deck: deck('demo') }
	]) expect(await moveDecks({ ...input, ...wrong })).toEqual({ state: 'refused', changed: [], message: '슬라이드를 옮기지 못했습니다.' });
	expect(calls).toHaveLength(0);
	const gate = Promise.withResolvers<Response>();
	const leaving = moveDecks({ ...input, request: () => gate.promise });
	controller.abort();
	gate.reject(controller.signal.reason);
	expect(await leaving).toEqual({ state: 'unknown' });
	expect(await moveDecks(input)).toMatchObject({ state: 'refused' });
	expect(calls).toHaveLength(0);
});

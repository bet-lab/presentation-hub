/** 자동 갱신이 재시작할 때를 고르는 값이다. 쓰는 중인 허브를 비었다고 답하지 않는지 본다. */
import { expect, it } from 'vitest';
import { createActivity } from './activity.server.ts';
import { inWriteQueue } from './write-queue.server.ts';

const at = (path: string) => new Request('http://hub.test' + path);
const page = (status = 200) => () => Promise.resolve(new Response(null, { status }));

it('답하는 동안은 쓰는 중이고, 끝나면 그때부터 쉰 시간을 센다', async () => {
	let time = 0;
	const activity = createActivity(() => time);
	const saving = Promise.withResolvers<Response>();
	time = 60_000;
	const answered = activity.during(at('/decks/a/save'), () => saving.promise);
	time = 90_000;
	expect(activity.report()).toEqual({ answering: 1, writing: 0, watching: 0, idleSeconds: 30, talkSeconds: null });
	saving.resolve(new Response('ok'));
	await answered;
	time = 95_000;
	expect(activity.report()).toEqual({ answering: 0, writing: 0, watching: 0, idleSeconds: 5, talkSeconds: null });
});

it.each([
	['이 값을 읽는', at('/activity.json')], ['설치가 확인하는', new Request('http://hub.test/decks', { headers: { 'x-hub-check': '1' } })]
])('%s 요청은 세지 않는다', async (_, request) => {
	let time = 0;
	const activity = createActivity(() => time);
	time = 700_000;
	await activity.during(request, () => {
		expect(activity.report()).toEqual({ answering: 0, writing: 0, watching: 0, idleSeconds: 700, talkSeconds: null });
		return page()();
	});
	expect(activity.report().idleSeconds).toBe(700);
});

it('요청 없이 도는 쓰기도 끝날 때까지 센다', async () => {
	const activity = createActivity();
	const saving = Promise.withResolvers<void>();
	const saved = inWriteQueue(() => saving.promise);
	const next = inWriteQueue(() => Promise.reject(new Error('no')));
	expect(activity.report()).toMatchObject({ answering: 0, writing: 2 });
	saving.resolve();
	await saved;
	await expect(next).rejects.toThrow('no');
	await expect.poll(() => activity.report().writing).toBe(0);
});

it('답하지 못한 요청도 끝난 것으로 센다', async () => {
	const activity = createActivity();
	await expect(activity.during(at('/decks'), () => Promise.reject(new Error('no')))).rejects.toThrow('no');
	expect(activity.report().answering).toBe(0);
});

it.each(['받는 쪽', '서버'])('알림 연결은 %s이 닫을 때까지 답하는 중인 요청과 따로 센다', async (side) => {
	const activity = createActivity();
	const events = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
	const body = new ReadableStream<Uint8Array>({ start: (controller) => events.resolve(controller) });
	const response = await activity.during(at('/events'), () =>
		Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })));
	const reader = response.body!.getReader();
	const server = await events.promise;
	server.enqueue(new TextEncoder().encode('data: 1'));
	expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: 1');
	expect(activity.report()).toMatchObject({ answering: 0, watching: 1 });
	if (side === '서버') {
		server.close();
		expect((await reader.read()).done).toBe(true);
	} else await reader.cancel();
	await expect.poll(() => activity.report().watching).toBe(0);
});

it.each(['/decks/a/present', '/decks/a/presenter', '/w/try/decks/a/present', '/finals/a'])('%s 를 연 때를 남긴다', async (path) => {
	let time = 0;
	const activity = createActivity(() => time);
	await activity.during(at('/decks/a/card'), page());
	await activity.during(at(path), page(404));
	expect(activity.report().talkSeconds).toBeNull();
	await activity.during(at(path + '?slide=2'), page(304));
	time = 3_600_000;
	await activity.during(at('/decks'), page());
	expect(activity.report()).toEqual({ answering: 0, writing: 0, watching: 0, idleSeconds: 0, talkSeconds: 3600 });
});

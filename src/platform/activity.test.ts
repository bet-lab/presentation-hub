/** 자동 갱신이 재시작할 때를 고르는 값이다. 쓰는 중인 허브를 비었다고 답하지 않는지 본다. */
import { expect, it } from 'vitest';
import { createActivity } from './activity.server.ts';

const at = (path: string, signal?: AbortSignal) => new Request('http://hub.test' + path, { signal });
const page = (status = 200) => () => Promise.resolve(new Response(null, { status }));

it('답하는 동안은 쓰는 중이고, 끝나면 그때부터 쉰 시간을 센다', async () => {
	let time = 0;
	const activity = createActivity(() => time);
	const saving = Promise.withResolvers<Response>();
	time = 60_000;
	const answered = activity.during(at('/decks/a/save'), () => saving.promise);
	time = 90_000;
	expect(activity.report()).toEqual({ active: 1, idleSeconds: 30, talkSeconds: null });
	saving.resolve(new Response('ok'));
	await answered;
	time = 95_000;
	expect(activity.report()).toEqual({ active: 0, idleSeconds: 5, talkSeconds: null });
});

it('이 값을 읽는 요청은 세지 않는다', async () => {
	let time = 0;
	const activity = createActivity(() => time);
	time = 700_000;
	await activity.during(at('/activity.json'), () => {
		expect(activity.report()).toEqual({ active: 0, idleSeconds: 700, talkSeconds: null });
		return page()();
	});
	expect(activity.report().idleSeconds).toBe(700);
});

it('답하지 못한 요청도 끝난 것으로 센다', async () => {
	const activity = createActivity();
	await expect(activity.during(at('/decks'), () => Promise.reject(new Error('no')))).rejects.toThrow('no');
	expect(activity.report().active).toBe(0);
});

it('알림 연결은 받는 쪽이 끊을 때까지 쓰는 중이다', async () => {
	const activity = createActivity();
	const tab = new AbortController();
	const events = () => Promise.resolve(new Response(null, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } }));
	await activity.during(at('/events', tab.signal), events);
	expect(activity.report().active).toBe(1);
	tab.abort();
	expect(activity.report().active).toBe(0);
	// 답하기 전에 이미 끊긴 연결은 남지 않는다
	await activity.during(at('/events', tab.signal), events);
	expect(activity.report().active).toBe(0);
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
	expect(activity.report()).toEqual({ active: 0, idleSeconds: 0, talkSeconds: 3600 });
});

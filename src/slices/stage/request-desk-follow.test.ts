import { describe, expect, it, vi } from 'vitest';
import { PLAN, flush } from './deck-player-harness.client.ts';
import { act, box, field, held, leave, name, present, press, refused, requests, status, tap } from './request-desk-harness.client.ts';

// 남긴 요청을 따라가고 새 내용을 열기. 허브의 알림과 요청 파일은 가짜 허브가 바꾼다.

describe('남긴 요청 따라가기', () => {
	it('요청을 남길 때까지 알림을 듣지 않고, 남기면 그 덱의 알림을 하나만 듣는다', async () => {
		const { h, hub } = await present();
		expect(hub.listening).toEqual([]);
		await leave(h, '하나');
		await leave(h, '둘');
		expect(hub.listening).toEqual([requests.events]);
	});

	it('에이전트가 받으면 고치는 중, 답하면 답을 보인다. 새 내용이 없으면 열라고 하지 않는다', async () => {
		const { h, hub } = await present();
		await leave(h, '왜 이래?');
		await hub.change('r1', { status: 'doing' });
		expect(status(h)).toEqual({ text: '1번 슬라이드 고치는 중', detail: null, acts: ['dismiss'] });
		await hub.change('r1', { status: 'done', reply: '원래 그런 값입니다' });
		expect(status(h)).toEqual({ text: '1번 슬라이드 답변', detail: '원래 그런 값입니다', acts: ['dismiss'] });
		await press('KeyU');
		expect(hub.reloads).toBe(0);
	});

	it('할 일도 답도 없는 줄만 닫기를 글 옆에 둔 한 줄로 그린다', async () => {
		const { h, hub } = await present();
		const brief = () => h.root.querySelector('.ph-request-status')?.hasAttribute('data-brief');
		await leave(h, '왜 이래?');
		await hub.change('r1', { status: 'doing' });
		expect(brief()).toBe(true);
		await hub.change('r1', { status: 'done', reply: '원래 그런 값입니다' });
		expect(brief()).toBe(false);
	});

	it('다 고쳤고 새 내용이 있으면 수정됨을 알리고, U 를 누를 때만 문서를 다시 부른다', async () => {
		const { h, hub } = await present();
		await leave(h, '키워 줘');
		hub.renewed = true;
		await hub.change('r1', { status: 'done', reply: '키웠습니다' });
		expect(status(h)).toEqual({ text: '1번 슬라이드 수정됨', detail: '키웠습니다', acts: ['renew', 'dismiss'] });
		expect(hub.reloads).toBe(0);
		await press('KeyU');
		expect(hub.reloads).toBe(1);
	});

	it('답이 먼저 오고 빌드가 나중에 끝나면, 끝났을 때 수정됨으로 바뀐다', async () => {
		const { h, hub } = await present();
		await leave(h, '키워 줘');
		await hub.change('r1', { status: 'done', reply: '키웠습니다' });
		expect(status(h)?.text).toBe('1번 슬라이드 답변');
		hub.renewed = true;
		await hub.notify('build');
		expect(status(h)?.text).toBe('1번 슬라이드 수정됨');
	});

	it('요청 목록이 통째로 바뀌면 남긴 요청을 모두 다시 읽는다', async () => {
		const { h, hub } = await present();
		await leave(h, '키워 줘');
		hub.stored.set('r1', { status: 'doing' });
		await hub.notify('request-list');
		expect(status(h)?.text).toBe('1번 슬라이드 고치는 중');
	});

	it('아직 고치는 중이면 덱이 저장돼도 새 내용을 열라고 하지 않는다', async () => {
		const { h, hub } = await present();
		await leave(h, '키워 줘');
		hub.renewed = true;
		await hub.change('r1', { status: 'doing' });
		await hub.notify('decks');
		expect([status(h)?.text, hub.asked]).toEqual(['1번 슬라이드 고치는 중', 0]);
	});

	it('새 내용을 열면 보던 구간의 그 자리에서 열고, 답을 다시 알리지 않는다', async () => {
		const first = await present();
		await leave(first.h, '키워 줘');
		await press('ArrowRight');
		first.hub.renewed = true;
		await first.hub.change('r1', { status: 'done' });
		await press('KeyU');
		first.hub.leave();
		first.h.close();
		const { kept } = first.hub;
		expect(JSON.parse(kept ?? '')).toMatchObject({ sent: [], place: { segment: 's1', progress: 0.5 } });
		const { h } = await present({ kept });
		expect(h.playback.starts).toMatchObject([{ at: 1 }]);
		expect(status(h)).toBeNull();
	});

	it('고친 슬라이드가 보는 슬라이드와 다르면 그 슬라이드에서 열 수도 있다', async () => {
		const first = await present();
		await leave(first.h, '키워 줘');
		await press('ArrowRight');
		await press('ArrowRight');
		first.hub.renewed = true;
		await first.hub.change('r1', { status: 'done' });
		expect(status(first.h)?.acts).toEqual(['renew', 'go', 'dismiss']);
		await act(first.h, 'go');
		first.hub.leave();
		first.h.close();
		const { h } = await present({ kept: first.hub.kept });
		expect(h.playback.starts).toMatchObject([{ at: 0 }]);
	});

	it('여러 슬라이드를 고쳤으면 지금 보는 슬라이드가 아닌 쪽을 연다', async () => {
		const first = await present();
		await leave(first.h, '하나');
		await press('ArrowRight');
		await press('ArrowRight');
		await leave(first.h, '둘');
		first.hub.renewed = true;
		await first.hub.change('r1', { status: 'done' });
		await first.hub.change('r2', { status: 'done' });
		expect(status(first.h)).toMatchObject({ text: '1번, 2번 슬라이드 수정됨', acts: ['renew', 'go', 'dismiss'] });
		await act(first.h, 'go');
		first.hub.leave();
		first.h.close();
		const { h } = await present({ kept: first.hub.kept });
		expect(h.playback.starts).toMatchObject([{ at: 0 }]);
	});

	it('답을 알린 때 허브가 답하지 못하면 삼 초 뒤에 다시 읽는다', async () => {
		const { h, hub } = await present();
		await leave(h, '키워 줘');
		hub.renewed = true;
		hub.down = true;
		await hub.change('r1', { status: 'done', reply: '키웠습니다' });
		expect(status(h)?.text).toBe('1번 슬라이드에 요청을 남겼습니다');
		h.fire(3000);
		await flush();
		hub.down = false;
		h.fire(3000);
		await flush();
		expect(status(h)?.text).toBe('1번 슬라이드 수정됨');
		expect(h.timers()).not.toContain(3000);
	});

	it('한 요청을 읽지 못해 다시 읽는 동안에도 다른 요청의 늦은 답을 버리지 않는다', async () => {
		const { h, hub } = await present();
		await leave(h, '하나');
		await leave(h, '둘');
		const late = held(() => ({ status: 200, body: { status: 'done', reply: '했습니다' } }));
		hub.answers.set('r1', () => refused(503, null)).set('r2', late.answer);
		await hub.change('r1', { status: 'doing' });
		await hub.change('r2', { status: 'done', reply: '했습니다' });
		// 이 뒤에 r2 를 또 읽으면 그 답도 그만큼 늦다
		hub.answers.set('r2', () => new Promise(() => {}));
		h.fire(3000);
		await flush();
		await late.done();
		expect(status(h)).toMatchObject({ text: '1번 슬라이드 답변 · 남은 요청 1개', detail: '했습니다' });
	});

	it('빌드가 끝난 때 새 내용을 확인하지 못했으면 다시 확인한다', async () => {
		const { h, hub } = await present();
		await leave(h, '키워 줘');
		await hub.change('r1', { status: 'done', reply: '키웠습니다' });
		hub.renewed = true;
		hub.down = true;
		await hub.notify('build');
		expect(status(h)?.text).toBe('1번 슬라이드 답변');
		hub.down = false;
		h.fire(3000);
		await flush();
		expect(status(h)?.text).toBe('1번 슬라이드 수정됨');
	});

	it('새 내용을 열기 전에 보내던 요청의 답을 기다린다', async () => {
		const { h, hub } = await present();
		await leave(h, '하나');
		hub.renewed = true;
		await hub.change('r1', { status: 'done' });
		const { answer, done } = held(() => refused(403, null));
		hub.next = answer;
		await leave(h, '둘');
		await press('KeyU');
		expect(hub.reloads).toBe(0);
		await done();
		expect(hub.reloads).toBe(1);
	});

	it('이십 초 동안 아무도 받지 않으면 에이전트에게 줄 말을 복사하게 하고, 받으면 거둔다', async () => {
		const copyText = vi.fn(async () => {});
		const { h, hub } = await present({ copyText });
		await leave(h, '키워 줘');
		h.advance(19_999);
		await hub.notify('decks');
		expect(status(h)?.acts).toEqual(['dismiss']);
		h.advance(1);
		h.fire(20_000);
		expect(status(h)).toMatchObject({ text: '요청을 기다리는 에이전트가 없습니다', acts: ['copy', 'dismiss'] });
		await act(h, 'copy');
		expect(copyText).toHaveBeenCalledWith(requests.ask);
		expect(status(h)?.text).toBe('복사했습니다');
		await hub.change('r1', { status: 'doing' });
		expect(status(h)?.text).toBe('1번 슬라이드 고치는 중');
	});

	it('앞 요청을 막 마친 에이전트가 돌아올 때까지는 없다고 하지 않는다', async () => {
		const { h, hub } = await present();
		await leave(h, '하나');
		await leave(h, '둘');
		await hub.change('r1', { status: 'doing' });
		h.advance(30_000);
		await hub.change('r1', { status: 'done', reply: '했습니다' });
		h.advance(59_999);
		await act(h, 'dismiss');
		expect(status(h)?.text).toBe('1번 슬라이드에 요청을 남겼습니다');
		h.advance(1);
		h.elapse();
		expect(status(h)?.text).toBe('요청을 기다리는 에이전트가 없습니다');
	});

	it('닫은 알림은 고치는 동안 다시 뜨지 않고, 다 고치면 다시 알린다', async () => {
		const { h, hub } = await present();
		await leave(h, '하나');
		await act(h, 'dismiss');
		await hub.change('r1', { status: 'doing' });
		expect(status(h)).toBeNull();
		await hub.change('r1', { status: 'done', reply: '했습니다' });
		expect(status(h)?.text).toBe('1번 슬라이드 답변');
		await act(h, 'dismiss');
		expect([status(h), hub.listening]).toEqual([null, []]);
	});

	it('거둔 요청은 더 따라가지 않는다', async () => {
		const { h, hub } = await present();
		await leave(h, '하나');
		await hub.change('r1', null);
		expect([status(h), hub.listening]).toEqual([null, []]);
	});

	it('답에 적힌 주소만 새 탭으로 여는 링크다. 다른 글은 글 그대로 보인다', async () => {
		const { h, hub } = await present();
		await leave(h, '하나');
		await hub.change('r1', { status: 'done', reply: '실험에서 봐 주세요: https://hub.test/w/x/decks/demo/present <b>굵게</b>' });
		const links = [...h.root.querySelectorAll<HTMLAnchorElement>('.ph-request-status a')].map((a) => [a.href, a.target, a.rel]);
		expect(links).toEqual([['https://hub.test/w/x/decks/demo/present', '_blank', 'noreferrer']]);
		expect([h.root.querySelector('.ph-request-status b'), status(h)?.detail]).toEqual([null, '실험에서 봐 주세요: https://hub.test/w/x/decks/demo/present <b>굵게</b>']);
	});
});

describe('문서를 다시 불러도 잇는 것', () => {
	const [first, second] = PLAN.segments;
	const [arrival, beat, last] = PLAN.stops;
	const keptPlace = (segment: string, progress: number): string =>
		JSON.stringify({ draft: null, open: false, held: [], sent: [], place: { segment, progress } });

	it.each([
		['앞에 구간이 끼어 번호가 밀려도 보던 구간에서 연다', 's1', 0.5, 2],
		['보던 멈춤점이 없어졌으면 가장 가까운 자리에서 연다', 's1', 0.3, 2],
		['보던 구간이 없어졌으면 주소에 적힌 자리에서 연다', 'gone', 0, 0]
	])('%s', async (_, segment, progress, at) => {
		if (!first || !second || !arrival || !beat || !last) throw new Error('시험의 덱이 바뀌었다');
		const moved = { ...PLAN, segments: [second, first], stops: [{ ...last, segment: 0 }, { ...arrival, segment: 1 }, { ...beat, segment: 1 }] };
		const { h } = await present({ kept: keptPlace(segment, progress), expandDeck: () => moved });
		expect(h.playback.starts).toMatchObject([{ at }]);
	});

	it('쓰던 글과 번호, 열어 둔 칸, 따라가던 요청을 잇는다. 한 번 꺼내면 지운다', async () => {
		const first = await present();
		await leave(first.h, '남긴 글');
		await press('ArrowRight');
		await press('KeyR');
		await tap(first.h, [200, 100], [300, 200]);
		first.hub.leave();
		first.h.close();
		const { h, hub } = await present({ kept: first.hub.kept });
		expect([box(h).hidden, name(h), field(h).value, h.root.querySelectorAll('.ph-mark').length]).toEqual([false, '1번 슬라이드에 요청', '①', 0]);
		expect(hub.kept).toBeNull();
		// 요청 파일은 앞 허브에 있어 새 허브에는 없다. 없으면 거둔다
		await flush();
		expect(status(h)).toBeNull();
	});

	it('보내던 중에 떠나면 결과를 모르는 글로 내려 둔다', async () => {
		const first = await present();
		const { answer } = held(() => refused(403, null));
		first.hub.next = answer;
		await leave(first.h, '글');
		first.hub.leave();
		first.h.close();
		const { h } = await present({ kept: first.hub.kept });
		expect(status(h)).toMatchObject({ text: expect.stringContaining('저장 결과를 확인할 수 없습니다'), detail: '1번 슬라이드 · 글' });
	});

	it('이을 것이 없으면 아무것도 간직하지 않고, 꼴이 다른 글은 버린다', async () => {
		const { h, hub } = await present({ kept: '{"draft":1}' });
		expect([status(h), box(h).hidden]).toEqual([null, true]);
		hub.leave();
		expect(hub.kept).toBeNull();
	});

	it('다른 장의 보류 초안도 문서를 다시 불러도 잃지 않고 이어쓰기로 남는다', async () => {
		const first = await present();
		await press('KeyR');
		field(first.h).value = '1번 보류 초안';
		await press('Escape', { key: 'Escape' });
		await press('ArrowRight');
		await press('ArrowRight');
		await press('KeyR');
		first.hub.leave();
		first.h.close();
		const { h } = await present({ kept: first.hub.kept, at: 2 });
		await press('KeyR');
		expect(h.root.querySelector('.ph-request-parked')?.textContent).toContain('1번 초안 이어쓰기');
	});
});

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

	it('거둔 요청은 감추고, 목록을 다시 읽어도 처음 404에서 30초 뒤에는 구독을 끝낸다', async () => {
		const { h, hub } = await present();
		await leave(h, '하나');
		await hub.change('r1', null);
		expect([status(h), hub.listening]).toEqual([null, [requests.events]]);
		h.advance(29_999);
		await hub.notify('request-list');
		expect(status(h)).toBeNull();
		h.advance(1);
		h.fire(30_000);
		await flush();
		expect([status(h), hub.listening]).toEqual([null, []]);
		await hub.change('r1', { status: 'done', reply: '너무 늦은 답' });
		expect(status(h)).toBeNull();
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

describe('삭제를 되돌린 요청', () => {
	it('알림이 멈춰 있거나 복원 저장 중이면 30초가 여러 번 지나도 그 요청만 기다린다', async () => {
		const { h, hub } = await present();
		await leave(h, '먼저 쓴 글');
		await press('ArrowRight');
		await press('ArrowRight');
		await leave(h, '나중에 쓴 글');
		hub.answers.set('r1', () => ({ status: 404, body: null, undo: true }));
		await hub.change('r1', null);
		await hub.change('r2', null);
		for (let n = 0; n < 3; n += 1) {
			h.advance(30_000);
			h.fire(30_000);
			await flush();
			expect([status(h), hub.listening]).toEqual([null, [requests.events]]);
		}
		await hub.change('r2', { status: 'done', reply: '기한이 지난 둘째 장' });
		expect(status(h)).toBeNull();
		// 되돌리는 쓰기 뒤에 선 조회도 기다린다. 늦은 404는 이제 무효다.
		const late = held(() => refused(404, null));
		hub.answers.set('r1', late.answer);
		h.advance(30_000);
		h.fire(30_000);
		h.advance(6500);
		h.fire(6000);
		hub.answers.delete('r1');
		await hub.change('r1', { status: 'doing' });
		await late.done();
		expect(status(h)?.text).toBe('1번 슬라이드 고치는 중');
		await hub.change('r1', { status: 'done', reply: '첫 장 확인' });
		expect(status(h)?.detail).toBe('첫 장 확인');
		await act(h, 'dismiss');
		expect(hub.listening).toEqual([]);
	});

	it('마지막 삭제 알림을 닫으면 원복을 기다리던 구독과 타이머를 거둔다', async () => {
		const { h, hub } = await present();
		await leave(h, '하나');
		hub.answers.set('r1', () => ({ status: 404, body: null, undo: true }));
		await hub.change('r1', null);
		hub.answers.delete('r1');
		await hub.notify('request-list');
		expect([status(h), hub.listening]).toEqual([null, []]);
		expect(h.timers()).not.toContain(30_000);
	});

	it('두 요청 중 하나만 되돌려도 원래 자리에서 그 답을 한 번만 알린다', async () => {
		const { h, hub } = await present();
		await leave(h, '첫 장');
		await press('ArrowRight');
		await press('ArrowRight');
		await leave(h, '둘째 장');
		await hub.change('r1', null);
		await hub.change('r2', null);
		expect(status(h)).toBeNull();
		h.advance(29_999);
		await hub.change('r1', { status: 'open' });
		expect(status(h)?.text).toBe('1번 슬라이드에 요청을 남겼습니다');
		await hub.change('r1', { status: 'doing' });
		expect(status(h)?.text).toBe('1번 슬라이드 고치는 중');
		h.advance(1);
		h.fire(30_000);
		await flush();
		await hub.change('r2', { status: 'done', reply: '기한이 지난 둘째 장' });
		await hub.change('r1', { status: 'done', reply: '첫 장만 확인했습니다' });
		expect(status(h)).toEqual({ text: '1번 슬라이드 답변', detail: '첫 장만 확인했습니다', acts: ['dismiss'] });
		await act(h, 'dismiss');
		await hub.reconnect();
		expect([status(h), hub.listening]).toEqual([null, []]);
	});

	it('되돌리기 전에 시작한 조회가 뒤늦게 404여도 복원된 요청을 지우지 않는다', async () => {
		const { h, hub } = await present();
		await leave(h, '첫 장');
		const late = held(() => refused(404, null));
		hub.answers.set('r1', late.answer);
		await hub.change('r1', null);
		const previous = hub.reading.get('r1');
		expect(previous?.aborted).toBe(false);
		hub.answers.delete('r1');
		await hub.change('r1', { status: 'open' });
		expect(previous?.aborted).toBe(true);
		await late.done();
		expect(status(h)?.text).toBe('1번 슬라이드에 요청을 남겼습니다');
		await hub.change('r1', { status: 'doing' });
		expect(status(h)?.text).toBe('1번 슬라이드 고치는 중');
		await hub.change('r1', { status: 'done', reply: '원래 자리' });
		expect(status(h)?.detail).toBe('원래 자리');
	});

	it('되돌린 알림을 잃고 재연결 때도 읽지 못했으면 다시 읽고, 답이 오면 닫았던 줄을 연다', async () => {
		const { h, hub } = await present();
		await leave(h, '첫 장');
		await act(h, 'dismiss');
		await hub.change('r1', null);
		hub.stored.set('r1', { status: 'doing' });
		hub.down = true;
		await hub.reconnect();
		hub.down = false;
		h.fire(3000);
		await flush();
		expect(status(h)).toBeNull();
		expect(h.timers()).not.toContain(30_000);
		await hub.change('r1', { status: 'done', reply: '다시 받았습니다' });
		expect(status(h)?.detail).toBe('다시 받았습니다');
	});

	it.each([false, true])('복원 알림을 놓쳐도 기한 끝에 복구된 답을 찾는다 (이전 조회 지연 %s)', async (pending) => {
		const { h, hub } = await present();
		await leave(h, '첫 장');
		await hub.change('r1', null);
		const late = held(() => refused(404, null));
		if (pending) {
			hub.answers.set('r1', late.answer);
			await hub.reconnect();
			hub.answers.delete('r1');
		}
		hub.stored.set('r1', { status: 'done', reply: '다 고쳤습니다' });
		h.advance(30_000);
		h.fire(30_000);
		await flush();
		await late.done();
		expect(status(h)?.detail).toBe('다 고쳤습니다');
		hub.renewed = true;
		await hub.notify('decks');
		expect(status(h)?.acts).toContain('renew');
		hub.renewed = false;
		await hub.notify('decks');
		expect(status(h)).toEqual({ text: '1번 슬라이드 답변', detail: '다 고쳤습니다', acts: ['dismiss'] });
	});

	it.each([[true, 120_000], [false, 6000]] as const)('직전 삭제 알림 상태(%s)에 맞게 응답 없는 조회를 거두고 늦은 답을 버린다', async (undo, limit) => {
		const { h, hub } = await present();
		await leave(h, '첫 장');
		if (undo) hub.answers.set('r1', () => ({ status: 404, body: null, undo: true }));
		await hub.change('r1', null);
		const late = held(() => ({ status: 200, body: { status: 'done', reply: '너무 늦은 답' } }));
		hub.answers.set('r1', late.answer);
		h.advance(30_000);
		h.fire(30_000);
		await flush();
		const pending = hub.reading.get('r1');
		expect(pending?.aborted).toBe(false);
		h.advance(limit);
		h.fire(limit);
		expect(pending?.aborted).toBe(true);
		await late.done();
		expect([status(h), hub.listening]).toEqual([null, []]);
	});

	it('발표가 끝나면 복구 대기와 재시도, 구독을 거두고 지운 요청은 다음 문서로 넘기지 않는다', async () => {
		const { h, hub } = await present();
		await leave(h, '첫 장');
		await hub.change('r1', null);
		hub.down = true;
		await hub.reconnect();
		expect(h.timers()).toEqual(expect.arrayContaining([3000, 30_000]));
		hub.leave();
		h.close();
		expect(hub.kept).toBeNull();
		expect(hub.listening).toEqual([]);
		expect(h.timers()).not.toContain(30_000);
		expect(h.timers()).not.toContain(3000);
	});
});

describe('답변 뒤 새 내용 비교', () => {
	it.each([true, false])('답을 닫은 뒤 미저장 판은 열지 않고 저장 알림에서 차이(%s)를 다시 확인한다', async (different) => {
		const { h, hub } = await present({ hub: { saved: true } });
		await leave(h, '여백');
		hub.renewed = true;
		await hub.change('r1', { status: 'done', reply: '고쳤습니다' });
		await act(h, 'dismiss');
		hub.renewed = 'unsaved';
		await hub.notify('decks');
		await press('KeyU');
		expect([status(h), hub.reloads, hub.listening]).toEqual([null, 0, [requests.events]]);
		const checked = hub.asked;
		h.fire(3000);
		await flush();
		expect(hub.asked).toBe(checked);
		hub.renewed = different;
		await hub.notify('decks');
		expect(hub.listening).toEqual(different ? [requests.events] : []);
		await press('KeyU');
		expect([status(h), hub.reloads]).toEqual([null, different ? 1 : 0]);
	});

	it('저장본은 파일 변경 알림보다 U가 먼저 와도 미저장 판을 열지 않고 재연결 때 다시 비교한다', async () => {
		const { h, hub } = await present({ hub: { saved: true } });
		await leave(h, '여백');
		hub.renewed = true;
		await hub.change('r1', { status: 'done', reply: '고쳤습니다' });
		expect(status(h)?.acts).toContain('renew');
		hub.renewed = 'unsaved';
		await press('KeyU');
		expect(hub.reloads).toBe(0);
		expect(status(h)?.acts).toEqual(['dismiss']);
		await act(h, 'dismiss');
		hub.renewed = true;
		await hub.reconnect();
		await press('KeyU');
		expect([status(h), hub.reloads]).toEqual([null, 1]);
	});

	it('비교가 끊기면 마지막 결과를 지키고 재시도에서 차이가 없어지면 답변만 남긴다', async () => {
		const { h, hub } = await present();
		await leave(h, '여백');
		hub.renewed = true;
		await hub.change('r1', { status: 'done', reply: '확인했습니다' });
		hub.down = true;
		await hub.notify('build');
		expect(status(h)?.acts).toContain('renew');
		hub.down = false;
		hub.renewed = false;
		h.fire(3000);
		await flush();
		expect(status(h)).toEqual({ text: '1번 슬라이드 답변', detail: '확인했습니다', acts: ['dismiss'] });
		await press('KeyU');
		expect(hub.reloads).toBe(0);
	});

	it.each([false, true])('답을 닫은 뒤 첫 비교가 끊겨도 다시 읽고 차이(%s)가 있으면 U로 연다', async (different) => {
		const { h, hub } = await present();
		await leave(h, '여백');
		const slow = Promise.withResolvers<boolean>();
		hub.renewed = slow.promise;
		await hub.change('r1', { status: 'done', reply: '확인했습니다' });
		await act(h, 'dismiss');
		slow.reject(new Error('연결이 끊겼다'));
		await flush();
		expect(hub.listening).toEqual([requests.events]);
		hub.down = true;
		h.fire(3000);
		await flush();
		expect(hub.asked).toBe(2);
		hub.renewed = different;
		hub.down = false;
		h.fire(3000);
		await flush();
		expect(hub.asked).toBe(3);
		expect(status(h)).toBeNull();
		expect(hub.listening).toEqual(different ? [requests.events] : []);
		await press('KeyU');
		expect(hub.reloads).toBe(different ? 1 : 0);
	});

	it.each([false, true])('첫 비교가 끝나기 전에 답을 닫아도 차이(%s)에 따라 구독과 U를 유지한다', async (different) => {
		const { h, hub } = await present();
		await leave(h, '여백');
		const slow = Promise.withResolvers<boolean>();
		hub.renewed = slow.promise;
		await hub.change('r1', { status: 'done', reply: '확인했습니다' });
		await act(h, 'dismiss');
		slow.resolve(different);
		await flush();
		expect(status(h)).toBeNull();
		expect(hub.listening).toEqual(different ? [requests.events] : []);
		await press('KeyU');
		expect(hub.reloads).toBe(different ? 1 : 0);
	});

	it('알림을 닫으면 답을 다시 띄우지 않고, 다시 연결했을 때 차이가 없어졌으면 U도 꺼진다', async () => {
		const { h, hub } = await present();
		await leave(h, '여백');
		hub.renewed = true;
		await hub.change('r1', { status: 'done', reply: '확인했습니다' });
		await act(h, 'dismiss');
		hub.renewed = false;
		await hub.reconnect();
		await press('KeyU');
		expect([status(h), hub.reloads, hub.listening]).toEqual([null, 0, []]);
	});

	it('U를 누르고 다른 요청의 저장을 기다리던 중 차이가 없어지면 다시 열지 않는다', async () => {
		const { h, hub } = await present();
		await leave(h, '하나');
		hub.renewed = true;
		await hub.change('r1', { status: 'done', reply: '하나' });
		const saving = held(() => refused(403, null));
		hub.next = saving.answer;
		await leave(h, '둘');
		await press('KeyU');
		hub.renewed = false;
		await hub.notify('decks');
		await saving.done();
		expect(hub.reloads).toBe(0);
	});

	it('다른 변경이 남아 있으면 닫은 뒤에도 U로 지금 보던 구간과 진행도에서 이어 본다', async () => {
		const { h, hub } = await present();
		await leave(h, '여백');
		hub.renewed = true;
		await hub.change('r1', { status: 'done', reply: '제목만 고쳤습니다' });
		await hub.notify('decks');
		await act(h, 'dismiss');
		await press('ArrowRight');
		await hub.notify('build');
		expect([status(h), hub.reloads]).toEqual([null, 0]);
		await press('KeyU');
		expect(hub.reloads).toBe(1);
		hub.leave();
		expect(JSON.parse(hub.kept ?? '')).toMatchObject({ sent: [], place: { segment: 's1', progress: 0.5 } });
	});

	it.each([false, true])('비교가 겹쳐도 마지막 차이(%s)만 표시하고 늦은 비교를 기다리지 않는다', async (last) => {
		const { h, hub } = await present();
		await leave(h, '여백');
		const slow = Promise.withResolvers<boolean>();
		hub.renewed = slow.promise;
		await hub.change('r1', { status: 'done', reply: '확인했습니다' });
		const previous = hub.checking;
		expect(previous?.aborted).toBe(false);
		hub.renewed = last;
		await hub.notify('decks');
		expect(previous?.aborted).toBe(true);
		expect(status(h)?.acts.includes('renew')).toBe(last);
		slow.resolve(!last);
		await flush();
		expect(status(h)?.acts.includes('renew')).toBe(last);
		expect(status(h)?.detail).toBe('확인했습니다');
		expect(hub.reloads).toBe(0);
	});
});

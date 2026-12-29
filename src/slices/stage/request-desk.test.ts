import { describe, expect, it } from 'vitest';
import { FLOW, deckBoot, fakePlayback, flush, passFrames, start } from './deck-player-harness.client.ts';
import { act, box, cancel, field, held, layer, leave, name, opener, parked, present, press, problem, refused, requests, send, status } from './request-desk-harness.client.ts';
import type { RequestAccessJson } from './slide-request.wire.ts';

// 발표 화면에서 요청을 적어 남기기. 번호로 가리키는 일은 request-desk-pointing.test.ts, 남긴 뒤의 일은 request-desk-follow.test.ts 가 본다.

const nexts = (h: Awaited<ReturnType<typeof present>>['h']): number => h.playback.events.filter((e) => 'next' in e).length;
/** 건너뛴 자리. 처음은 문서를 열 때 넣은 것이다 */
const seeks = (h: Awaited<ReturnType<typeof present>>['h']): number[] => h.playback.events.flatMap((e) => 'seek' in e ? [e.seek] : []);

describe('발표 화면에서 요청 남기기', () => {
	it('파일 편집자에게 맡긴 실험에서는 권한 조회 뒤에도 단축키로 새 요청을 남긴다', async () => {
		const { h, hub } = await present();
		hub.access = { writable: false, held: false, canCreate: true };
		await press('KeyR');
		expect(send(h).disabled).toBe(false);
		field(h).value = '제목을 줄여 주세요';
		await press('Enter', { ctrlKey: true });
		expect(hub.sent).toMatchObject([{ body: { text: '제목을 줄여 주세요' } }]);
	});

	it('저장 보류 중에는 읽기 전용으로 막지 않는다. 거절된 초안을 다시 열면 권한을 갱신한다', async () => {
		const { h, hub } = await present();
		hub.access = { writable: false, held: true };
		await press('KeyR');
		const banner = h.root.querySelector<HTMLElement>('.ph-request-access');
		expect([banner?.dataset.kind, send(h).disabled]).toEqual(['held', false]);
		hub.next = () => refused(403, null);
		await leave(h, '남긴 글');
		hub.access = { writable: false, held: false };
		await act(h, 'rewrite');
		expect([banner?.dataset.kind, send(h).disabled]).toEqual(['readonly', true]);
		await press('Enter', { ctrlKey: true });
		expect(hub.sent).toHaveLength(1);
		await press('Escape');
		hub.access = { writable: true, held: false };
		await press('KeyR');
		expect([banner?.hidden, send(h).disabled, field(h).value]).toEqual([true, false, '남긴 글']);
	});

	it('칸을 다시 연 뒤 앞선 조회가 늦게 와도 새 등록 권한을 덮지 않는다', async () => {
		const { h, hub } = await present();
		const old = Promise.withResolvers<RequestAccessJson>();
		hub.access = old.promise;
		await press('KeyR');
		await press('Escape');
		hub.access = { writable: true, held: false };
		await press('KeyR');
		old.resolve({ writable: false, held: false });
		await flush();
		expect(send(h).disabled).toBe(false);
	});

	it('권한 조회 중에 단축키를 먼저 눌러도 읽기 전용이면 보내지 않고 글을 그대로 둔다', async () => {
		const { h, hub } = await present();
		const pending = Promise.withResolvers<RequestAccessJson>();
		hub.access = pending.promise;
		await press('KeyR');
		field(h).value = '제목을 줄여 주세요';
		await press('Enter', { metaKey: true });
		pending.resolve({ writable: false, held: false });
		await flush();
		expect([box(h).hidden, send(h).disabled, field(h).value, hub.sent]).toEqual([false, true, '제목을 줄여 주세요', []]);
	});

	it('조회 중에 보낸 뒤 글을 더 고치면 보내지 않는다. 조회가 끊겨도 거듭 보낸 같은 글은 한 번만 저장한다', async () => {
		const { h, hub } = await present();
		const first = Promise.withResolvers<RequestAccessJson>();
		hub.access = first.promise;
		await press('KeyR');
		await leave(h, '첫 글');
		field(h).value = '고친 글';
		field(h).dispatchEvent(new Event('input'));
		first.resolve({ writable: true, held: false });
		await flush();
		expect([box(h).hidden, hub.sent]).toEqual([false, []]);
		await press('Escape');
		const next = Promise.withResolvers<RequestAccessJson>();
		hub.access = next.promise;
		await press('KeyR');
		await press('Enter', { ctrlKey: true });
		await press('Enter', { ctrlKey: true });
		expect(hub.sent).toEqual([]);
		next.reject(new Error('응답이 끊겼다'));
		await flush();
		expect(hub.sent).toMatchObject([{ body: { text: '고친 글' } }]);
	});

	it('청중이 보는 구간과 멈춤점의 진행도를 가리킨다. 도착 화면이면 멈춤점을 적지 않는다', async () => {
		const { h, hub } = await present();
		await leave(h, '첫 화면');
		await press('ArrowRight');
		await leave(h, '멈춤점');
		await press('ArrowRight');
		await leave(h, '  둘째 구간\n');
		expect(hub.sent).toEqual([
			{ path: requests.url, body: { deck: 'demo', target: { segment: 's1' }, text: '첫 화면' } },
			{ path: requests.url, body: { deck: 'demo', target: { segment: 's1', beat: 0.5 }, text: '멈춤점' } },
			{ path: requests.url, body: { deck: 'demo', target: { segment: 's2' }, text: '둘째 구간' } }
		]);
	});

	it('R 이나 단추로 여닫고, 남기면 닫히며 어느 슬라이드인지 알린다', async () => {
		const { h } = await present();
		expect([opener(h).getAttribute('aria-label'), opener(h).dataset.tip]).toEqual(['요청 남기기', '요청 남기기 (R)']);
		expect([box(h).hidden, status(h)]).toEqual([true, null]);
		await press('KeyR');
		expect([box(h).hidden, name(h), document.activeElement]).toEqual([false, '1번 슬라이드에 요청', field(h)]);
		opener(h).click();
		expect(box(h).hidden).toBe(true);
		opener(h).click();
		await leave(h, '글');
		expect([box(h).hidden, status(h)?.text]).toEqual([true, '1번 슬라이드에 요청을 남겼습니다']);
		await press('ArrowRight');
		expect(nexts(h)).toBe(1);
		await press('KeyR');
		expect(field(h).value).toBe('');
	});

	it('적는 동안의 키는 칸의 것이라 덱을 넘기지도 칸을 닫지도 않는다. Ctrl+Enter 로 남긴다', async () => {
		const { h, hub } = await present();
		await press('KeyR');
		for (const code of ['KeyR', 'KeyH', 'KeyU', 'Space', 'ArrowRight', 'Enter']) await press(code);
		expect([box(h).hidden, nexts(h)]).toEqual([false, 0]);
		await press('Enter', { key: 'Enter', ctrlKey: true });
		expect(hub.sent).toEqual([]);
		field(h).value = '글';
		await press('Enter', { key: 'Enter', ctrlKey: true, isComposing: true });
		expect(hub.sent).toEqual([]);
		await press('Enter', { key: 'Enter', ctrlKey: true });
		expect(hub.sent).toHaveLength(1);
	});

	it('Esc 로 닫고 다른 슬라이드에서 R 을 다시 열면 현재 장의 새 요청을 열고 이전 초안은 이어쓰기로 분리한다', async () => {
		const { h, hub } = await present();
		await press('KeyR');
		field(h).value = '첫 구간의 글';
		await press('Escape', { key: 'Escape', isComposing: true });
		expect(box(h).hidden).toBe(false);
		await press('Escape', { key: 'Escape' });
		expect(box(h).hidden).toBe(true);
		await press('ArrowRight');
		await press('ArrowRight');
		expect(nexts(h)).toBe(2);
		await press('KeyR');
		// 현재 장(2번)의 새 요청이 열리고 1번 초안은 잃지 않고 이어쓰기로 분리된다
		expect([name(h), field(h).value, layer(h).hidden]).toEqual(['2번 슬라이드에 요청', '', false]);
		expect(parked(h)?.hidden).toBe(false);
		expect(parked(h)?.textContent).toContain('1번 초안 이어쓰기');
		// 2번 슬라이드에 바로 보내면 2번 슬라이드로 저장된다
		await leave(h, '둘째 구간의 글');
		expect(hub.sent.map(({ body }) => body)).toEqual([{ deck: 'demo', target: { segment: 's2' }, text: '둘째 구간의 글' }]);
		// 다시 열어 1번 초안 이어쓰기를 누르면 1번 초안이 복원되고 1번 슬라이드로 돌아간다
		await press('KeyR');
		parked(h)?.querySelector<HTMLButtonElement>('[data-draft-act="resume"]')?.click();
		await flush();
		expect([name(h), field(h).value, layer(h).hidden]).toEqual(['1번 슬라이드에 요청', '첫 구간의 글', false]);
		cancel(h).click();
		expect(box(h).hidden).toBe(true);
	});

	it('저장을 기다리지 않고 칸을 닫아 다음 요청을 적게 한다', async () => {
		const { h, hub } = await present();
		const saved = hub.next;
		const { answer, done } = held(() => ({ status: 201, body: { id: 'slow' } }));
		hub.next = answer;
		await leave(h, '첫 글');
		expect([box(h).hidden, status(h)]).toEqual([true, { text: '1번 슬라이드 요청을 남기는 중', detail: null, acts: [] }]);
		hub.next = saved;
		await press('ArrowRight');
		await press('ArrowRight');
		await leave(h, '둘째 글');
		expect(hub.sent).toHaveLength(2);
		hub.stored.set('slow', { status: 'open' });
		await done();
		expect(status(h)?.text).toBe('1번, 2번 슬라이드에 요청을 남겼습니다');
	});

	it('Ctrl+Enter 를 누르고 있어도 한 번만 보내고, 저장 결과를 모르는 글을 저절로 다시 보내지 않는다', async () => {
		const { h, hub } = await present();
		hub.next = () => refused(503, null);
		await press('KeyR');
		field(h).value = '글';
		const init = { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true };
		field(h).dispatchEvent(new KeyboardEvent('keydown', { ...init, repeat: true }));
		await flush();
		expect(hub.sent).toHaveLength(0);
		field(h).dispatchEvent(new KeyboardEvent('keydown', init));
		field(h).dispatchEvent(new KeyboardEvent('keydown', { ...init, repeat: true }));
		await flush();
		expect(hub.sent).toHaveLength(1);
	});

	it('남기지 못하면 칸을 띄우지 않고 상태 줄에 까닭과 글을 내려 둔다. 다시 쓰면 그 슬라이드의 요청이고 까닭이 보인다', async () => {
		const { h, hub } = await present();
		const saved = hub.next;
		hub.next = () => refused(403, { message: '읽기 전용입니다.' });
		await leave(h, '글\n둘째 줄');
		await press('ArrowRight');
		await press('ArrowRight');
		expect([box(h).hidden, document.activeElement]).toEqual([true, document.body]);
		expect(status(h)).toEqual({ text: '요청을 남기지 못했습니다. 읽기 전용입니다.', detail: '1번 슬라이드 · 글', acts: ['rewrite', 'hide'] });
		await act(h, 'rewrite');
		expect([name(h), field(h).value, problem(h), document.activeElement]).toEqual(
			['1번 슬라이드에 요청', '글\n둘째 줄', '요청을 남기지 못했습니다. 읽기 전용입니다.', field(h)]
		);
		hub.next = saved;
		send(h).click();
		await flush();
		expect(hub.sent[1]).toEqual(hub.sent[0]);
		await press('Escape');
		expect(status(h)?.text).toBe('1번 슬라이드에 요청을 남겼습니다');
	});

	it('저장했다는 답을 끝까지 읽지 못하면 결과를 모르는 글로 내려 둔다', async () => {
		const { h, hub } = await present();
		hub.next = () => ({ status: 201, body: null });
		await leave(h, '글');
		expect(status(h)).toMatchObject({ text: expect.stringContaining('저장 결과를 확인할 수 없습니다'), detail: '1번 슬라이드 · 글', acts: ['rewrite', 'hide'] });
	});

	it('다른 글을 쓰는 중에 다시 쓰면 쓰던 글을 내려 두고 맞바꾼다', async () => {
		const { h, hub } = await present();
		hub.next = () => refused(403, null);
		await leave(h, '못 남긴 글');
		await press('KeyR');
		field(h).value = '쓰던 글';
		await act(h, 'rewrite');
		expect(field(h).value).toBe('못 남긴 글');
		expect(status(h)).toEqual({ text: '쓰던 글이 있습니다.', detail: '1번 슬라이드 · 쓰던 글', acts: ['rewrite', 'hide'] });
		await act(h, 'rewrite');
		expect(field(h).value).toBe('쓰던 글');
	});

	it.each([
		['서버가 까닭을 적지 않았으면', () => refused(404, null), '요청을 남기지 못했습니다.'],
		['저장된 덱에 없는 슬라이드면', () => refused(422, { message: '요청과 대상을 확인하세요.', issues: [{ rule: 'request-target' }] }),
			'저장된 덱에 이 장면이 없어 남기지 못했습니다. 글을 복사해 두고, 덱이 저장된 뒤 새로고침해 주세요.'],
		['대상 변경(422 마크 불일치)으로 거절되면', () => refused(422, {
			message: '요청과 대상을 확인하세요.',
			issues: [{ path: '/target/marks/0/object', rule: 'request-target', message: '① 대상의 순서나 값이 저장된 덱과 다릅니다.' }]
		}), '① 대상의 순서나 값이 저장된 덱과 다릅니다. 글은 그대로 남아 있습니다. 고치거나 대상을 다시 골라 주세요.'],
		['대상 충돌(409)로 거절되면', () => refused(409, { message: '대상이 바뀌어 저장할 수 없습니다.' }),
			'대상이 바뀌어 저장할 수 없습니다. 글은 그대로 남아 있습니다. 고치거나 대상을 다시 골라 주세요.'],
		['저장하다 실패했으면', () => refused(503, { message: '요청의 저장 결과를 확인할 수 없습니다.' }),
			'저장 결과를 확인할 수 없습니다. 다시 남기기 전에 허브의 ‘요청’ 화면을 확인해 주세요.'],
		['답을 받지 못했으면', () => Promise.reject(new TypeError('끊김')),
			'저장 결과를 확인할 수 없습니다. 다시 남기기 전에 허브의 ‘요청’ 화면을 확인해 주세요.']
	])('%s 까닭을 알리고 글을 내려 둔다', async (_, answer, message) => {
		const { h, hub } = await present();
		hub.next = answer;
		await leave(h, '글');
		expect(status(h)).toEqual({ text: message, detail: '1번 슬라이드 · 글', acts: ['rewrite', 'hide'] });
	});

	it('초점이 문서에 있어도 Esc 로 칸을 닫는다', async () => {
		const { h } = await present();
		await press('KeyR');
		field(h).value = '글';
		field(h).blur();
		await press('Escape', { key: 'Escape', isComposing: true });
		expect(box(h).hidden).toBe(false);
		await press('Escape', { key: 'Escape' });
		expect([box(h).hidden, field(h).value]).toEqual([true, '글']);
	});

	it('알림을 닫아도 보낸 요청의 답은 보이고, H와 별개로 말풍선을 열면 못 남긴 글을 다시 찾는다', async () => {
		const { h, hub } = await present();
		await leave(h, '남긴 글');
		hub.next = () => refused(409, null);
		await leave(h, '못 남긴 글');
		await act(h, 'hide');
		expect(status(h)?.text).toBe('1번 슬라이드에 요청을 남겼습니다');
		await hub.change('r1', { status: 'done', reply: '반영했습니다.' });
		expect(status(h)?.detail).toBe('반영했습니다.');
		await act(h, 'dismiss');
		await press('KeyH');
		await press('KeyH');
		expect(status(h)).toBeNull();
		hub.access = { writable: false, held: false };
		opener(h).click();
		await flush();
		expect(status(h)?.detail).toBe('1번 슬라이드 · 못 남긴 글');
		expect(field(h).value).toBe('');
		await act(h, 'rewrite');
		expect([field(h).value, send(h).disabled]).toEqual(['못 남긴 글', true]);
	});

	it('닫은 알림 뒤에 다른 전송도 실패하면 새 실패부터 알리고 새로고침해도 두 글을 그대로 찾는다', async () => {
		const { h, hub } = await present();
		const later = held(() => refused(403, null));
		hub.next = later.answer;
		await leave(h, '답이 늦은 글');
		hub.next = () => refused(409, null);
		await leave(h, '먼저 거절된 글');
		await act(h, 'hide');
		expect(status(h)?.text).toContain('남기는 중');
		await later.done();
		expect(status(h)?.detail).toBe('1번 슬라이드 · 답이 늦은 글');
		await act(h, 'hide');
		expect(status(h)).toBeNull();
		hub.leave();
		h.close();
		const restored = await present({ kept: hub.kept });
		await act(restored.h, 'rewrite');
		expect(field(restored.h).value).toBe('답이 늦은 글');
		await act(restored.h, 'rewrite');
		expect(field(restored.h).value).toBe('먼저 거절된 글');
		expect(status(restored.h)?.detail).toBe('1번 슬라이드 · 답이 늦은 글');
	});

	it('H 로 단추를 숨기면 칸과 상태도 숨고, 다시 누르면 상태가 보인다. 쓰던 글은 남는다', async () => {
		const { h } = await present();
		await leave(h, '남긴 글');
		await press('KeyR');
		field(h).value = '글';
		field(h).blur();
		await press('KeyH');
		expect([box(h).hidden, status(h)]).toEqual([true, null]);
		await press('KeyH');
		expect([box(h).hidden, status(h)?.text]).toEqual([true, '1번 슬라이드에 요청을 남겼습니다']);
		await press('KeyR');
		expect(field(h).value).toBe('글');
	});

	it('H 로 숨겨 둔 동안 남기지 못한 것은 H 를 다시 눌러야 보인다', async () => {
		const { h, hub } = await present();
		const { answer, done } = held(() => refused(403, null));
		hub.next = answer;
		await leave(h, '글');
		await press('KeyH');
		await done();
		expect([box(h).hidden, status(h)]).toEqual([true, null]);
		await press('KeyH');
		expect(status(h)?.text).toBe('요청을 남기지 못했습니다.');
	});

	it('적는 동안 그림을 세워 두고, 그사이 화면 가리개를 걷어도 세워 둔다. 칸을 닫으면 이어 흐른다', async () => {
		const { h } = await present({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		await passFrames(h);
		await press('ArrowRight');
		for (let i = 0; i < 8; i++) {
			h.advance(200);
			h.frame();
			await flush();
		}
		expect(h.frames()).toBe(1);
		await press('KeyR');
		field(h).value = '글';
		field(h).blur();
		expect(h.frames()).toBe(0);
		await press('KeyB');
		await press('KeyB');
		expect([box(h).hidden, h.frames()]).toEqual([false, 0]);
		await press('Escape', { key: 'Escape' });
		expect(h.frames()).toBe(1);
	});

	it('넘어가는 가운데에 열면 닿을 화면에 바로 세워 가리키게 한다', async () => {
		const { h, hub } = await present({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		await passFrames(h);
		await press('ArrowRight');
		h.advance(200);
		h.frame();
		await flush();
		await press('KeyR');
		await passFrames(h);
		expect(seeks(h)).toEqual([0, 1]);
		expect([layer(h).hidden, h.frames()]).toEqual([false, 0]);
		await leave(h, '글');
		expect(hub.sent[0]?.body.target).toEqual({ segment: 's1', beat: 0.5 });
	});

	it('서 있는 그림에서 열면 건너뛰지 않는다', async () => {
		const { h } = await present();
		await press('ArrowRight');
		await press('KeyR');
		expect(seeks(h)).toEqual([0]);
	});

	it('문서를 닫으면 칸과 고르는 층을 거두고, 늦은 답은 아무것도 하지 않는다', async () => {
		const { h, hub } = await present();
		const { answer, done } = held(() => ({ status: 201, body: { id: 'late' } }));
		hub.next = answer;
		await leave(h, '글');
		h.close();
		expect(h.root.querySelector('.ph-request-dock, .ph-pointing')).toBeNull();
		await done();
		expect(hub.listening).toEqual([]);
	});

	it('요청을 받을 곳을 싣지 않았거나 보낼 길이 없는 문서에는 단추도 칸도 없고, R 은 아무 일도 하지 않는다', async () => {
		for (const o of [{ boot: deckBoot('present'), hub: {} }, { boot: deckBoot('present', { requests }) }]) {
			const h = start(o);
			h.begin(0);
			await flush();
			await press('KeyR');
			expect(h.root.querySelector('.ph-slide-request, .ph-request-dock, .ph-pointing')).toBeNull();
			h.close();
		}
	});
});

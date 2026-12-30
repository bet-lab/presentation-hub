/** 발표에서 보낸 글은 같은 칸과 대상이 유지되는 동안만 최신 권한 조회를 기다린다. */
import { expect, it } from 'vitest';
import { deferred, flush } from './deck-player-harness.client.ts';
import type { FoundObject } from './object.wire.ts';
import { box, cancel, field, firstMark, held, leave, present, press, refused, send, tap, thing } from './request-desk-harness.client.ts';
import type { RequestAccessJson } from './slide-request.wire.ts';

const allowed = { writable: false, canCreate: true, held: false };
const denied = { writable: false, held: false };

/** 권한 응답을 보류하고 물체를 하나 가리킨 상태에서 전송을 시작한다. */
async function submit(key = false) {
	const { h, hub } = await present();
	const access = Promise.withResolvers<RequestAccessJson>();
	hub.access = access.promise;
	hub.found = thing('막대', 200, 100);
	await press('KeyR');
	await tap(h, [220, 110]);
	field(h).value = '①를 키워 줘';
	if (key) await press('Enter', { ctrlKey: true });
	else await leave(h, field(h).value);
	return { h, hub, access };
}

it.each([false, true])('권한 대기 중 번호에 포인터나 초점이 닿아도 한 번만 보낸다 (단축키 %s)', async (key) => {
	const { h, hub, access } = await submit(key);
	const pick = firstMark(h).querySelector('button');
	if (!pick) throw new Error('번호 단추가 없다');
	pick.dispatchEvent(new PointerEvent('pointerenter'));
	pick.dispatchEvent(new PointerEvent('pointerleave'));
	pick.focus();
	pick.click();
	field(h).focus();
	send(h).click();
	await press('Enter', { metaKey: true });
	expect([send(h).disabled, send(h).getAttribute('aria-busy'), hub.sent]).toEqual([true, 'true', []]);
	access.resolve(allowed);
	await flush();
	expect(hub.sent).toMatchObject([{ body: { text: '①를 키워 줘', target: { marks: [{ n: 1, object: { name: '막대' } }] } } }]);
	// 탭은 열어 두고 빈 칸으로 돌아온다
	expect([box(h).hidden, field(h).value]).toEqual([false, '']);
});

it.each([
	{ code: 403, latest: '허용' }, { code: 403, latest: '읽기 전용' },
	{ code: 409, latest: '허용' }, { code: 409, latest: '읽기 전용' }, { code: 409, latest: '시간 초과' }
])('앞 요청의 $code 거절로 권한을 다시 물으면 새 응답($latest)에만 따른다', async ({ code, latest }) => {
	const { h, hub } = await present();
	const saving = held(() => refused(code, null));
	const { next } = hub;
	hub.next = saving.answer;
	await leave(h, '앞 요청');
	hub.next = next;
	const old = Promise.withResolvers<RequestAccessJson>();
	const fresh = Promise.withResolvers<RequestAccessJson>();
	hub.access = old.promise;
	await leave(h, '다음 요청');
	hub.access = fresh.promise;
	await saving.done();
	if (code === 403) old.resolve(allowed);
	await flush();
	expect([send(h).disabled, hub.sent.length]).toEqual([true, 1]);
	if (latest === '시간 초과') fresh.reject(new DOMException('권한 조회 시간 초과', 'TimeoutError'));
	else fresh.resolve(latest === '읽기 전용' ? denied : allowed);
	await flush();
	if (latest === '읽기 전용') {
		expect([box(h).hidden, send(h).disabled, field(h).value, hub.sent.length]).toEqual([false, true, '다음 요청', 1]);
	} else {
		expect(hub.sent.map(({ body }) => body.text)).toEqual(['앞 요청', '다음 요청']);
	}
	old.resolve(denied);
	await flush();
	expect(hub.sent).toHaveLength(latest === '읽기 전용' ? 1 : 2);
	expect(send(h).hasAttribute('aria-busy')).toBe(false);
});

it('조회 시간 초과 시 저장 권한을 서버가 확인하도록 전송하고 거절되면 초안을 남긴다', async () => {
	const { h, hub, access } = await submit();
	hub.next = () => refused(403, null);
	send(h).click();
	await press('Enter', { ctrlKey: true });
	access.reject(new DOMException('권한 조회 시간 초과', 'TimeoutError'));
	await flush();
	expect(hub.sent).toHaveLength(1);
	expect(send(h).hasAttribute('aria-busy')).toBe(false);
	expect(h.root.querySelector('.ph-request-detail')?.textContent).toContain('①를 키워 줘');
});

it.each(['Esc', '취소'])('조회 중 %s로 닫았다가 같은 칸을 다시 열어도 보내지 않는다', async (way) => {
	const { h, hub, access } = await submit();
	if (way === 'Esc') await press('Escape');
	else cancel(h).click();
	hub.access = allowed;
	await press('KeyR');
	access.resolve(allowed);
	await flush();
	expect([field(h).value, send(h).disabled, send(h).hasAttribute('aria-busy'), hub.sent]).toEqual([way === 'Esc' ? '①를 키워 줘' : '', false, false, []]);
});

it('권한을 기다리다 다시 고른 자리의 응답이 늦어도 앞 대상을 보내지 않는다', async () => {
	const { h, hub, access } = await submit();
	const answer = deferred<FoundObject | null>();
	hub.found = () => answer.promise;
	firstMark(h).querySelector<HTMLButtonElement>('[data-mark-act="reselect"]')?.click();
	await tap(h, [320, 160]);
	access.resolve(allowed);
	await flush();
	expect([send(h).disabled, hub.sent]).toEqual([false, []]);
	answer.resolve(thing('선', 400, 200));
	await flush();
	expect(field(h).value).toBe('①를 키워 줘');
	await press('Enter', { ctrlKey: true });
	expect(hub.sent).toMatchObject([{ body: { target: { marks: [{ n: 1, object: { name: '선' } }] } } }]);
});

it.each(['글', '대상'])('물체와 권한을 함께 기다리는 동안 %s을 고치면 보내지 않는다', async (change) => {
	const { h, hub } = await present();
	const answer = deferred<FoundObject | null>();
	const access = Promise.withResolvers<RequestAccessJson>();
	hub.access = access.promise;
	hub.found = () => answer.promise;
	await press('KeyR');
	await tap(h, [220, 110]);
	await leave(h, '원문');
	if (change === '글') {
		field(h).value = '고친 글';
		field(h).dispatchEvent(new Event('input'));
	} else {
		await tap(h, [320, 140], [340, 190]);
	}
	access.resolve(allowed);
	answer.resolve(thing('막대', 200, 100));
	await flush();
	expect([field(h).value, send(h).disabled, hub.sent]).toEqual([change === '글' ? '고친 글 ①' : '원문 ① ②', false, []]);
});

it.each([0, 1])('권한 대기 중 겹친 후보(%i)를 누르면 대상이 바뀐 경우에만 전송을 취소한다', async (index) => {
	const { h, hub } = await present();
	const access = Promise.withResolvers<RequestAccessJson>();
	hub.access = access.promise;
	hub.foundAll = [thing('막대', 200, 100), thing('선', 200, 100)];
	await press('KeyR');
	await tap(h, [220, 110]);
	await leave(h, '①를 키워 줘');
	firstMark(h).querySelectorAll<HTMLButtonElement>('.ph-request-candidate')[index].click();
	access.resolve(allowed);
	await flush();
	expect(hub.sent).toHaveLength(index === 0 ? 1 : 0);
	expect(send(h).disabled).toBe(false);
});

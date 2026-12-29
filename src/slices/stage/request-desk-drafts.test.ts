/** 같은 멈춤점에서 서로 다른 물체를 짚은 두 글이 이동과 새로고침 뒤에도 각각 남아야 한다. */
import { expect, it } from 'vitest';
import { flush } from './deck-player-harness.client.ts';
import { act, field, parked, present, press, refused, send, status, tap, thing } from './request-desk-harness.client.ts';

it.each(['다른 자리 열기', '다른 초안 이어쓰기'])('저장 실패 후 같은 자리에 쓴 초안과 다시 쓴 글을 모두 복원한다 — %s', async (move) => {
	const { h, hub } = await present();
	hub.next = () => refused(409, null);
	await press('KeyR');
	hub.found = thing('막대', 200, 100);
	await tap(h, [220, 110]);
	field(h).value += ' 키우기';
	send(h).click();
	await flush();

	await act(h, 'hide');
	expect(status(h)).toBeNull();
	await press('KeyR');
	expect(status(h)?.detail).toBe('1번 슬라이드 · ① 키우기');
	hub.found = thing('선', 600, 300);
	await tap(h, [420, 210]);
	field(h).value += ' 줄이기';
	await press('Escape');
	await press('ArrowRight');
	if (move === '다른 초안 이어쓰기') {
		await press('KeyR');
		field(h).value = '다른 멈춤점의 글';
		await press('Escape');
	}
	await press('ArrowRight');
	await press('KeyR');
	await act(h, 'rewrite');
	expect(field(h).value).toBe('① 키우기');
	expect(status(h)?.detail).toBe('1번 슬라이드 · ① 줄이기');
	if (move === '다른 초안 이어쓰기') {
		parked(h)?.querySelector<HTMLButtonElement>('[data-draft-act="resume"]')?.click();
		await flush();
		expect(field(h).value).toBe('다른 멈춤점의 글');
	} else {
		await press('Escape');
		await press('ArrowLeft');
		await press('KeyR');
	}
	hub.leave();
	h.close();

	const restored = await present({ kept: hub.kept, at: 1 });
	expect(status(restored.h)).toMatchObject({ detail: '1번 슬라이드 · ① 줄이기', acts: ['rewrite', 'hide'] });
	await act(restored.h, 'rewrite');
	send(restored.h).click();
	await flush();
	await act(restored.h, 'rewrite');
	send(restored.h).click();
	await flush();
	expect(restored.hub.sent.map(({ body }) => body)).toMatchObject([
		{ text: '① 줄이기', target: { segment: 's1', marks: [{ n: 1, object: { name: '선' }, region: { x: 600, y: 300 } }] } },
		{ text: '① 키우기', target: { segment: 's1', marks: [{ n: 1, object: { name: '막대' }, region: { x: 200, y: 100 } }] } }
	]);
	expect(restored.hub.sent.map(({ body }) => body.target.beat)).toEqual([undefined, undefined]);
});

it('이전 문서에서 같은 자리에 칸과 보류 초안을 함께 남겼어도 다른 장에 갔다 오면 두 글을 모두 보낸다', async () => {
	const spot = { slide: 1, segment: 's1' };
	const kept = JSON.stringify({
		draft: { spot, text: '다시 쓴 글', marks: [] }, open: false, held: [], sent: [], place: null,
		parked: [{ spot, text: '닫아 둔 글', marks: [] }]
	});
	const { h, hub } = await present({ kept, at: 2 });
	await press('KeyR');
	await press('Escape');
	await press('ArrowLeft');
	await press('ArrowLeft');
	for (let i = 0; i < 2; i++) {
		await press('KeyR');
		send(h).click();
		await flush();
	}
	expect(hub.sent.map(({ body }) => body.text).sort()).toEqual(['다시 쓴 글', '닫아 둔 글']);
});

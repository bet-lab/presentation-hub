/** 발표에서 누른 순서와 물체를 찾은 순서가 다를 때도 번호와 글, 저장하는 그림을 지킨다. */
import { expect, it } from 'vitest';
import { deferred, flush } from './deck-player-harness.client.ts';
import type { FoundObject } from './object.wire.ts';
import { createPointing } from './pointing.client.ts';
import { aim, box, cancel, field, firstMark, hover, layer, present, press, send, standingPicture, tap, thing } from './request-desk-harness.client.ts';

const bar = thing('막대', 200, 100);
const line = thing('선', 600, 300);
const pending = (h: Parameters<typeof box>[0]) => box(h).querySelector<HTMLElement>('.ph-request-pending')?.hidden === false;

it('두 번째 클릭과 영역 선택이 먼저 끝나도 번호와 저장한 대상은 손으로 가리킨 차례다', async () => {
	const { h, hub } = await present();
	const first = deferred<FoundObject | null>();
	hub.found = () => first.promise;
	await press('KeyR');
	await tap(h, [220, 110]);
	hub.found = line;
	await tap(h, [400, 200]);
	await tap(h, [300, 150], [350, 250]);
	send(h).click();
	await flush();
	expect(hub.sent).toEqual([]);
	first.resolve(bar);
	await flush();
	expect(hub.sent[0]?.body).toMatchObject({
		text: '① ② ③', target: { segment: 's1', marks: [
			{ n: 1, object: { name: '막대' } }, { n: 2, object: { name: '선' } }, { n: 3, region: { x: 400, y: 200, w: 100, h: 200 } }
		] }
	});
});

it('닫은 글의 답이 도착해도 새 글에서 기다리던 표시와 저장은 끝나지 않는다', async () => {
	const { h, hub } = await present();
	const first = deferred<FoundObject | null>();
	const second = deferred<FoundObject | null>();
	await press('KeyR');
	hub.found = () => first.promise;
	await tap(h, [220, 110]);
	cancel(h).click();
	await press('KeyR');
	field(h).value = '줄여 줘';
	hub.found = () => second.promise;
	await tap(h, [400, 200]);
	send(h).click();
	first.resolve(bar);
	await flush();
	expect([pending(h), hub.sent, field(h).value]).toEqual([true, [], '줄여 줘']);
	second.resolve(line);
	await flush();
	expect(pending(h)).toBe(false);
	expect(hub.sent[0]?.body).toMatchObject({ text: '줄여 줘 ①', target: { marks: [{ object: { name: '선' } }] } });
});

it.each(['pointerup', 'pointercancel'] as const)('누른 채 저장 단축키를 쓰면 %s까지 기다린다', async (end) => {
	const { h, hub } = await present();
	hub.found = bar;
	await press('KeyR');
	field(h).value = '조금 키워 줘';
	const point = { bubbles: true, pointerId: 1, isPrimary: true, clientX: 220, clientY: 110 };
	layer(h).dispatchEvent(new PointerEvent('pointerdown', point));
	await press('Enter', { key: 'Enter', ctrlKey: true });
	expect(hub.sent).toEqual([]);
	layer(h).dispatchEvent(new PointerEvent(end, point));
	await flush();
	expect(hub.sent.map(({ body }) => body.text)).toEqual([end === 'pointerup' ? '조금 키워 줘 ①' : '조금 키워 줘']);
	expect(pending(h)).toBe(false);
});

it.each(['마우스가 벗어난', '다른 그림으로 옮긴', '가렸다가 다시 연'] as const)('%s 뒤에 도착한 답으로 이전 윤곽을 살리지 않는다', async (action) => {
	const { h, hub } = await present();
	const answer = deferred<FoundObject | null>();
	hub.found = () => answer.promise;
	await press('KeyR');
	await hover(h, 220, 110);
	if (action === '마우스가 벗어난') layer(h).dispatchEvent(new PointerEvent('pointerleave'));
	else if (action === '다른 그림으로 옮긴') {
		cancel(h).click();
		await press('ArrowRight');
		await press('KeyR');
	} else {
		field(h).blur();
		await press('KeyB');
		await press('KeyB');
	}
	expect(layer(h).hidden).toBe(false);
	answer.resolve(bar);
	await flush();
	expect(aim(h).hidden).toBe(true);
});

it.each(['drop', 'close'] as const)('%s에서 물체와 시간 제한을 기다리던 저장도 즉시 풀린다', async (end) => {
	const on = await standingPicture();
	const answer = deferred<readonly FoundObject[]>();
	let timer = false, saved = false, picked = false;
	const pointing = createPointing({
		doc: document, picture: () => on, find: () => answer.promise, picked: () => { picked = true; },
		effects: { after: () => { timer = true; return () => { timer = false; }; } }
	});
	document.body.append(pointing.element);
	try {
		const point = { bubbles: true, isPrimary: true, pointerId: 1, clientX: 220, clientY: 110 };
		for (const event of ['pointerdown', 'pointerup']) pointing.element.dispatchEvent(new PointerEvent(event, point));
		expect(timer).toBe(true);
		void pointing.settled().then(() => { saved = true; });
		pointing[end]();
		await flush();
		expect([saved, timer]).toEqual([true, false]);
		answer.resolve([bar]);
		await flush();
		expect(picked).toBe(false);
	} finally {
		pointing.close();
	}
});

it('겹친 후보를 직접 골라 본 뒤에 도착한 마우스 아래의 답은 그 후보의 윤곽을 덮지 않는다', async () => {
	const { h, hub } = await present();
	const answer = deferred<readonly FoundObject[]>();
	hub.foundAll = [bar, line];
	await press('KeyR');
	await tap(h, [220, 110]);
	hub.foundAll = () => answer.promise;
	await hover(h, 220, 110);
	firstMark(h).querySelector<HTMLButtonElement>('[data-candidate-index="1"]')?.click();
	expect(aim(h).textContent).toContain('선');
	answer.resolve([bar]);
	await flush();
	expect(aim(h).textContent).toContain('선');
	send(h).click();
	await flush();
	expect(hub.sent[0]?.body.target.marks?.[0]?.object?.name).toBe('선');
});

it('누른 자리의 답을 기다리며 전송을 요청한 뒤 발표 자체를 닫으면 늦은 응답으로 전송하지 않는다', async () => {
	const { h, hub } = await present();
	const answer = deferred<FoundObject | null>();
	hub.found = () => answer.promise;
	await press('KeyR');
	field(h).value = '조금 키워 줘';
	await tap(h, [220, 110]);
	send(h).click();
	h.close();
	answer.resolve(bar);
	await flush();
	expect(hub.sent).toEqual([]);
});

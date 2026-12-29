/** 발표 때 받은 그림과, 새 내용을 열기 전에 번호를 고른 그림의 대조를 확인한다. */
import { expect, it } from 'vitest';
import { deckBoot, flush } from './deck-player-harness.client.ts';
import { act, aim, field, firstMark, leave, marksList, present, press, problem, refused, requests, send, status, tap, thing } from './request-desk-harness.client.ts';

const old = 'a'.repeat(64);
const fresh = 'b'.repeat(64);

/** 발표 문서에 구간마다 다른 그림을 싣고, 이 탭에서 이어 쓰는 글이 있으면 함께 연다. */
const open = (s1: string, kept: string | null = null) => present({
	boot: { ...deckBoot('present'), requests: { ...requests, pictures: { s1, s2: 'c'.repeat(64) } } }, kept
});

it('글만 보내면 확인 값을 빼고 가리킨 요청에는 그 구간을 그린 값만 보낸다', async () => {
	const { h, hub } = await open(old);
	await leave(h, '글만');
	await press('ArrowRight');
	await press('ArrowRight');
	await press('KeyR');
	await tap(h, [220, 110], [260, 180]);
	await leave(h, '① 넓혀 주세요');
	expect(hub.sent.map(({ body }) => body)).toEqual([
		{ deck: 'demo', target: { segment: 's1' }, text: '글만' },
		{ deck: 'demo', target: { segment: 's2', marks: [{ n: 1, region: { x: 240, y: 120, w: 80, h: 140 } }] }, text: '① 넓혀 주세요', picture: 'c'.repeat(64) }
	]);
});

it.each(['저장된 그림을 확인할 수 없습니다.', '발표를 연 뒤 그림이 바뀌었습니다.'])('그림을 대조한 까닭과 다시 여는 법을 한 번만 알린다. %s', async (reason) => {
	const { h, hub } = await open(old);
	hub.next = () => refused(409, {
		message: `${reason} 발표를 다시 열고 대상을 다시 가리켜 주세요.`,
		issues: [{ rule: 'request-picture', path: '/picture', message: reason }]
	});
	await press('KeyR');
	await tap(h, [240, 180], [280, 210]);
	await leave(h, '① 비우기');
	const guide = `${reason} 글은 그대로 남아 있습니다. 발표를 다시 열고 대상을 다시 가리켜 주세요.`;
	expect(status(h)?.text).toBe(guide);
	await act(h, 'rewrite');
	expect(problem(h)).toBe(guide);
});

it.each(['보류', '거절'])('새 문서에서 %s 초안의 옛 번호를 전부 다시 고른 뒤에만 새 그림의 요청으로 보낸다', async (way) => {
	const { h, hub } = await open(old);
	await press('KeyR');
	hub.found = thing('상자', 200, 100);
	await tap(h, [220, 110]);
	await tap(h, [240, 180], [280, 210]);
	field(h).value = '① 옮기고 ② 비우기';
	if (way === '거절') {
		hub.next = () => refused(409, { message: '그림이 바뀌었습니다.' });
		send(h).click();
		await flush();
		expect(hub.sent[0]?.body).toMatchObject({ picture: old });
	} else {
		await press('Escape');
		await press('ArrowRight');
		await press('KeyR');
		await press('Escape');
	}
	hub.leave();
	h.close();
	const next = await open(fresh, hub.kept);
	if (way === '거절') await act(next.h, 'rewrite');
	else await press('KeyR');
	expect(field(next.h).value).toBe('① 옮기고 ② 비우기');
	expect(problem(next.h)).toContain('다시 고르기');
	expect(next.h.root.querySelectorAll('.ph-mark')).toHaveLength(0);
	expect(send(next.h).disabled).toBe(true);
	/** 번호의 미리보기도 다시 가리킨 것만 보인다. */
	const preview = (index: number) => {
		const row = marksList(next.h)[index].querySelector<HTMLButtonElement>('.ph-request-mark-pick');
		if (!row) throw new Error('번호 목록이 없다');
		row.focus();
		row.dispatchEvent(new PointerEvent('pointerenter'));
		row.click();
		const visible = !aim(next.h).hidden;
		row.dispatchEvent(new PointerEvent('pointerleave'));
		row.blur();
		expect(aim(next.h).hidden).toBe(true);
		return visible;
	};
	expect(preview(0)).toBe(false);
	firstMark(next.h).querySelector<HTMLButtonElement>('[data-mark-act="reselect"]')?.click();
	await tap(next.h, [360, 230]);
	expect(preview(0)).toBe(true);
	expect(preview(1)).toBe(false);
	expect(send(next.h).disabled).toBe(true);
	field(next.h).focus();
	await press('Enter', { ctrlKey: true });
	expect(next.hub.sent).toHaveLength(0);
	marksList(next.h)[1].querySelector<HTMLButtonElement>('[data-mark-act="reselect"]')?.click();
	await tap(next.h, [420, 250], [460, 300]);
	send(next.h).click();
	await flush();
	expect(next.hub.sent.map(({ body }) => body)).toMatchObject([
		{ picture: fresh, text: '① 옮기고 ② 비우기', target: { marks: [{ n: 1 }, { n: 2 }] } }
	]);
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush } from './deck-player-harness.client.ts';
import type { RequestAccessJson } from './slide-request.wire.ts';
import { box, editor, field, hit, line, name, present, press, row, send, tab, tap, thing } from './request-desk-harness.client.ts';

// 요청 탭을 열어 둔 채 덱과 목록, 창이 바뀔 때 적던 글과 가리킨 자리를 지키는 일. 목록 자체는 request-desk-list.test.ts 가 본다.

type H = Awaited<ReturnType<typeof present>>['h'];
const problem = (h: H, id = 'a'): string => line(h, id)?.querySelector('.ph-request-problem')?.textContent ?? '';
const acts = (h: H, id = 'a'): string[] => [...line(h, id)?.querySelectorAll<HTMLButtonElement>('[data-list-act]') ?? []]
	.filter((one) => !one.disabled && one.closest('[hidden]') === null).map((one) => one.dataset.listAct ?? '');
const write = (h: H, text: string, id = 'a'): void => { Object.assign(editor(h, id) ?? {}, { value: text }); };
/** 발표자 보기나 클리커가 덱을 넘긴다. 글 칸의 초점은 그대로다 */
const next = async (h: H, times = 2): Promise<void> => {
	for (let i = 0; i < times; i += 1) {
		h.linkSource.onCommand({ action: 'next' });
		await flush();
	}
};
const widen = async (width: number, height: number): Promise<void> => {
	vi.stubGlobal('innerWidth', width);
	vi.stubGlobal('innerHeight', height);
	window.dispatchEvent(new Event('resize'));
	await flush();
};

afterEach(() => { vi.unstubAllGlobals(); });

describe('목록에서 고치던 글', () => {
	it('고치는 사이 다른 창에서 글을 바꾸면 그 글을 보이고, 이어서 고치기를 눌러야 그 위에 저장한다', async () => {
		const { h, hub } = await present();
		hub.rows = [row('a', '원래 글', {}, '"v1"')];
		await press('KeyR');
		await hit(h, 'edit', 'a');
		write(h, '내가 고친 글');
		hub.rows = [row('a', '다른 창의 글', {}, '"v2"')];
		await hub.notify('requests');
		expect([line(h, 'a')?.textContent, editor(h)?.value, acts(h)]).toEqual([expect.stringContaining('다른 창의 글'), '내가 고친 글', ['adopt', 'cancel']]);
		await press('Enter', { key: 'Enter', ctrlKey: true });
		expect(hub.writes).toEqual([]);
		await hit(h, 'adopt', 'a');
		await press('Enter', { key: 'Enter', ctrlKey: true });
		expect(hub.writes).toMatchObject([{ method: 'PUT', etag: '"v2"', body: { text: '내가 고친 글' } }]);
	});

	it('목록이 늦어 거절되면 고치기 시작한 판을 댔고, 다시 눌러도 덮지 않는다. 그만두면 까닭도 사라진다', async () => {
		const { h, hub } = await present();
		hub.rows = [row('a', '원래 글', {}, '"v1"')];
		hub.wrote = () => ({ status: 412, body: null, etag: null });
		await press('KeyR');
		await hit(h, 'edit', 'a');
		write(h, '내 글');
		hub.rows = [row('a', '다른 창의 글', {}, '"v2"')];
		await hit(h, 'save', 'a');
		expect([problem(h), acts(h)]).toEqual([expect.stringContaining('그사이 요청이 바뀌어'), ['adopt', 'cancel']]);
		await press('Enter', { key: 'Enter', ctrlKey: true });
		expect(hub.writes.map(({ etag }) => etag)).toEqual(['"v1"']);
		await hit(h, 'cancel', 'a');
		expect([line(h, 'a')?.querySelector('.ph-request-text')?.textContent, problem(h)]).toEqual(['다른 창의 글', '']);
	});

	it('답을 받지 못했어도 저장되어 있으면 다시 묻지 않는다', async () => {
		const { h, hub } = await present();
		hub.rows = [row('a', '원래 글', {}, '"v1"')];
		hub.wrote = () => { throw new Error('끊김'); };
		await press('KeyR');
		await hit(h, 'edit', 'a');
		write(h, '내 글');
		hub.rows = [row('a', '내 글', {}, '"v2"')];
		await hit(h, 'save', 'a');
		expect([problem(h), acts(h)]).toEqual(['', ['cancel', 'save']]);
	});

	it('다른 창에서 지워도 적던 글이 남고, 되살아나면 이어서 저장한다', async () => {
		const { h, hub } = await present();
		hub.rows = [row('a', '원래 글')];
		await press('KeyR');
		await hit(h, 'edit', 'a');
		write(h, '길게 고치던 글');
		hub.rows = [];
		await hub.notify('requests');
		expect([editor(h)?.value, problem(h), acts(h), document.activeElement]).toEqual(['길게 고치던 글', expect.stringContaining('다른 곳에서 삭제한'), ['cancel'], editor(h)]);
		expect(tab(h).querySelector('[data-list-act="all"]')?.textContent).toBe('전체 0');
		hub.rows = [row('a', '원래 글')];
		await hub.notify('requests');
		expect([editor(h)?.value, problem(h), acts(h)]).toEqual(['길게 고치던 글', '', ['cancel', 'save']]);
	});

	it('덱이 넘어가거나 요청이 완료되어도 고치던 줄이 남아, 치던 글이 덱의 키가 되지 않는다', async () => {
		const { h, hub } = await present();
		hub.rows = [row('a', '첫 장의 요청'), row('b', '둘째 장의 요청', { target: { segment: 's2' } })];
		await press('KeyR');
		await hit(h, 'edit', 'a');
		const area = editor(h);
		write(h, '쓰는 중');
		await next(h);
		expect([name(h), editor(h), document.activeElement]).toEqual(['2번 슬라이드에 요청', area, area]);
		expect(tab(h).querySelector('h3')?.textContent).toContain('2번 슬라이드 · 지금 보는 슬라이드');
		// 처음 자리로 돌아와 묶음의 차례가 다시 바뀌어도 초점이 든 줄은 떼지 않는다
		h.linkSource.onCommand({ action: 'prev' });
		await flush();
		h.linkSource.onCommand({ action: 'prev' });
		await flush();
		expect([editor(h), document.activeElement]).toEqual([area, area]);
		hub.rows = [row('a', '첫 장의 요청', { status: 'done', reply: '끝' })];
		await hub.notify('requests');
		expect([editor(h)?.value, document.activeElement, problem(h)]).toEqual(['쓰는 중', area, expect.stringContaining('에이전트가 받아')]);
	});

	it('문서를 다시 불러도 고치던 글과 그 판이 이어진다', async () => {
		const { h, hub } = await present();
		hub.rows = [row('a', '원래 글', {}, '"v1"'), row('b', '손대지 않은 글')];
		await press('KeyR');
		await hit(h, 'edit', 'b');
		await hit(h, 'edit', 'a');
		write(h, '고치던 글');
		hub.leave();
		const again = await present({ kept: hub.kept });
		again.hub.rows = [row('a', '다른 창의 글', {}, '"v2"'), row('b', '손대지 않은 글')];
		await again.hub.notify('requests');
		expect([tab(again.h).hidden, editor(again.h)?.value, editor(again.h, 'b')]).toEqual([false, '고치던 글', null]);
		expect(acts(again.h)).toEqual(['adopt', 'cancel']);
	});
});

describe('열어 둔 탭의 적는 칸', () => {
	it('가리킨 대상을 찾는 사이 덱이 넘어가도 그 번호는 누른 슬라이드의 것이다', async () => {
		const { h, hub } = await present();
		await press('KeyR');
		field(h).blur();
		await flush();
		const found = Promise.withResolvers<ReturnType<typeof thing>>();
		hub.found = () => found.promise;
		await tap(h, [300, 200]);
		await next(h);
		expect(name(h)).toBe('1번 슬라이드에 요청');
		found.resolve(thing('첫 장의 물체', 100, 100));
		await flush();
		expect([name(h), field(h).value]).toEqual(['1번 슬라이드에 요청', '①']);
		send(h).click();
		await flush();
		expect(hub.sent.map(({ body }) => body.target.segment)).toEqual(['s1']);
	});

	it('찾는 사이 다른 슬라이드에서 R 을 누르면 앞에서 가리킨 자리를 버리고 새로 적는다', async () => {
		const { h, hub } = await present();
		await press('KeyR');
		field(h).blur();
		await flush();
		const found = Promise.withResolvers<ReturnType<typeof thing>>();
		hub.found = () => found.promise;
		await tap(h, [300, 200]);
		await next(h);
		await press('KeyR');
		found.resolve(thing('첫 장의 물체', 100, 100));
		await flush();
		expect([name(h), field(h).value]).toEqual(['2번 슬라이드에 요청', '']);
	});

	it('권한을 기다리는 사이 다른 슬라이드에서 R 을 누르면 보내지 않고 초안으로만 남긴다', async () => {
		const { h, hub } = await present();
		const access = Promise.withResolvers<RequestAccessJson>();
		hub.access = access.promise;
		await press('KeyR');
		field(h).value = '첫 장의 글';
		await press('Enter', { key: 'Enter', ctrlKey: true });
		field(h).blur();
		await next(h);
		await press('KeyR');
		field(h).value = '둘째 장의 글';
		access.resolve({ writable: true, held: false });
		await flush();
		expect([hub.sent.length, name(h), field(h).value]).toEqual([0, '2번 슬라이드에 요청', '둘째 장의 글']);
		expect(box(h).textContent).toContain('1번 초안 이어쓰기');
	});

	it('좁은 창에서 접힌 칸을 넓은 창으로 옮기면 바로 적을 수 있다', async () => {
		vi.stubGlobal('innerWidth', 800);
		vi.stubGlobal('innerHeight', 700);
		const { h } = await present();
		await press('KeyR');
		expect(box(h).hasAttribute('data-collapsed')).toBe(true);
		await widen(1440, 900);
		expect([tab(h).contains(box(h)), box(h).hasAttribute('data-collapsed'), field(h).closest('[hidden]')]).toEqual([true, false, null]);
	});

	it('쓰던 것 없이 열어만 둔 탭은 다음 발표에서 저절로 열리지 않는다', async () => {
		const { h, hub } = await present();
		await press('KeyR');
		hub.leave();
		expect([tab(h).hidden, hub.kept]).toEqual([false, null]);
	});

	it('저장 보류는 알림 없이 풀려도 5초마다 다시 읽어, 단추와 적는 칸을 함께 푼다', async () => {
		const { h, hub } = await present();
		hub.rows = [row('a', '글')];
		hub.writable = false;
		hub.held = true;
		hub.access = { writable: false, held: true };
		await press('KeyR');
		const notice = (): boolean => h.root.querySelector<HTMLElement>('.ph-request-access')?.hidden === false;
		expect([acts(h), notice(), tab(h).querySelector('.ph-request-note')?.textContent]).toEqual([[], true, expect.stringContaining('저장할 수 없어')]);
		hub.writable = true;
		hub.held = false;
		hub.access = { writable: true, held: false };
		h.fire(5000);
		await flush();
		expect([acts(h), notice()]).toEqual([['edit', 'remove'], false]);
	});
});

describe('탭 안의 키보드', () => {
	it('줄의 단추에 초점이 있어도 방향키는 덱을 넘기고 R 은 적게 한다', async () => {
		const { h, hub } = await present();
		hub.rows = [row('a', '글')];
		await press('KeyR');
		line(h, 'a')?.querySelector<HTMLElement>('[data-list-act="edit"]')?.focus();
		const before = h.playback.events.length;
		await press('ArrowRight');
		expect(h.playback.events.slice(before).some((e) => 'next' in e)).toBe(true);
		await press('KeyR');
		expect(document.activeElement).toBe(field(h));
	});

	it('목록을 다시 그려도 누르던 단추에 초점이 남는다', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T01:00:30Z') });
		try {
			const { h, hub } = await present();
			hub.rows = [row('a', '글')];
			await press('KeyR');
			const edit = (): Element | null | undefined => line(h, 'a')?.querySelector('[data-list-act="edit"]');
			line(h, 'a')?.querySelector<HTMLElement>('[data-list-act="edit"]')?.focus();
			const before = edit();
			vi.setSystemTime(new Date('2026-12-29T01:02:30Z'));
			await hub.notify('requests');
			expect([line(h, 'a')?.textContent, document.activeElement, edit()]).toEqual([expect.stringContaining('2분 전'), before, before]);
			hub.rows = [row('a', '바뀐 글', {}, '"v2"')];
			await hub.notify('requests');
			expect(edit()).not.toBe(before);
			expect(document.activeElement).toBe(edit());
		} finally {
			vi.useRealTimers();
		}
	});
});

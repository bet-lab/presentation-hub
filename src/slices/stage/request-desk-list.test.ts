import { afterEach, describe, expect, it, vi } from 'vitest';
import { FLOW, fakePlayback, flush, passFrames } from './deck-player-harness.client.ts';
import { box, field, name, opener, present, press, requests, row, send, status } from './request-desk-harness.client.ts';
import { ago } from './request-list.client.ts';

// 발표 화면의 요청 탭. 적는 칸은 request-desk.test.ts, 남긴 요청의 알림은 request-desk-follow.test.ts 가 본다.

type H = Awaited<ReturnType<typeof present>>['h'];
const tab = (h: H): HTMLElement => {
	const found = h.root.querySelector<HTMLElement>('.ph-request-tab');
	if (found === null) throw new Error('탭이 없다');
	return found;
};
const line = (h: H, id: string): HTMLElement | null => tab(h).querySelector<HTMLElement>(`[data-request-id="${id}"]`);
const texts = (h: H): string[] => [...tab(h).querySelectorAll('.ph-request-text')].map((one) => one.textContent ?? '');
const acts = (h: H, id: string): string[] => [...line(h, id)?.querySelectorAll<HTMLElement>('[data-list-act]') ?? []].map((one) => one.dataset.listAct ?? '');
const hit = async (h: H, act: string, id?: string): Promise<void> => {
	const from = id === undefined ? tab(h) : line(h, id);
	const button = from?.querySelector<HTMLButtonElement>(`[data-list-act="${act}"]`);
	if (!button) throw new Error(`${act} 단추가 없다`);
	button.click();
	await flush();
};
const side = (h: H): string => h.root.style.getPropertyValue('--ph-side');
const url = (id: string): string => `${requests.url}/decks/demo/${id}`;
const nexts = (h: H): number => h.playback.events.filter((e) => 'next' in e).length;
const COMMIT = 'a'.repeat(40);

afterEach(() => { vi.unstubAllGlobals(); });

describe('발표 화면의 요청 탭', () => {
	it('R 을 누르면 무대가 비켜서고 적는 칸과 이 덱의 요청이 함께 보인다. 닫으면 제자리로 돌아오고 더 듣지 않는다', async () => {
		const { h, hub } = await present();
		hub.rows = [
			row('a', '첫 장의 요청'), row('b', '둘째 장의 요청', { target: { segment: 's2' } }), row('c', '없어진 장', { target: { segment: 'gone' } }),
			{ ...row('d', '다른 덱'), deck: 'other' }
		];
		expect([tab(h).hidden, hub.lists]).toEqual([true, 0]);
		await press('KeyR');
		expect([tab(h).hidden, side(h), document.activeElement]).toEqual([false, '360px', field(h)]);
		expect(tab(h).contains(box(h))).toBe(true);
		expect(texts(h)).toEqual(['첫 장의 요청']);
		expect([...tab(h).querySelectorAll('.ph-request-filter button')].map((one) => one.textContent)).toEqual(['이 슬라이드 1', '전체 3']);
		await hit(h, 'all');
		expect(texts(h)).toEqual(['첫 장의 요청', '둘째 장의 요청', '없어진 장']);
		expect([...tab(h).querySelectorAll('h3 span')].map((one) => one.textContent))
			.toEqual(['1번 슬라이드 · 지금 보는 슬라이드', '2번 슬라이드', '이 발표에 없는 슬라이드']);
		await press('Escape');
		expect([tab(h).hidden, box(h).hidden, side(h), hub.listening]).toEqual([true, true, '0px', []]);
	});

	it('남긴 뒤에도 탭이 열려 있고 초점을 놓아, 넘기면 칸이 새 슬라이드를 따라간다. R 은 다시 적게 한다', async () => {
		const { h, hub } = await present();
		await press('KeyR');
		field(h).value = '첫 글';
		hub.rows = [row('r1', '첫 글', {}, '')];
		// 마우스로 누른 단추에 초점이 남으면 다음에 누른 키가 덱에 닿지 않는다
		send(h).focus();
		send(h).click();
		await flush();
		expect([box(h).hidden, field(h).value, document.activeElement]).toEqual([false, '', document.body]);
		expect(texts(h)).toEqual(['첫 글']);
		// 목록이 보이는 동안에는 남겼다는 말을 되풀이하지 않는다
		expect(status(h)).toBeNull();
		await press('ArrowRight');
		await press('ArrowRight');
		expect([nexts(h), name(h)]).toEqual([2, '2번 슬라이드에 요청']);
		expect(tab(h).textContent).toContain('이 슬라이드에 남긴 요청이 없습니다.');
		await press('KeyR');
		expect([tab(h).hidden, document.activeElement]).toEqual([false, field(h)]);
		await press('Escape');
		expect(status(h)?.text).toBe('1번 슬라이드에 요청을 남겼습니다');
	});

	it('쓰던 글이 있으면 넘겨도 그 슬라이드의 글이고, R 을 누르면 초안으로 두고 새로 적는다', async () => {
		const { h } = await present();
		await press('KeyR');
		field(h).value = '첫 장의 글';
		field(h).blur();
		await press('ArrowRight');
		await press('ArrowRight');
		expect([name(h), field(h).value]).toEqual(['1번 슬라이드에 요청', '첫 장의 글']);
		await press('KeyR');
		expect([name(h), field(h).value]).toEqual(['2번 슬라이드에 요청', '']);
		expect(box(h).textContent).toContain('1번 초안 이어쓰기');
	});

	it('탭이 열려 있어도 적지 않는 동안에는 그림이 흐르고, 적기 시작하면 선다', async () => {
		const { h } = await present({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		await passFrames(h);
		await press('ArrowRight');
		for (let i = 0; i < 8; i++) {
			h.advance(200);
			h.frame();
			await flush();
		}
		await press('KeyR');
		expect(h.frames()).toBe(0);
		field(h).blur();
		await flush();
		expect(h.frames()).toBe(1);
		field(h).focus();
		await flush();
		expect(h.frames()).toBe(0);
	});

	it('대기 중인 요청만 고치고 지운다. 고치는 중이면 잠그고, 완료한 것은 답과 함께 접어 둔다', async () => {
		const { h, hub } = await present();
		hub.rows = [
			row('open', '대기'), row('doing', '받은 것', { status: 'doing' }), row('done', '끝난 것', { status: 'done', reply: '고쳤습니다' }),
			row('again', '처음 글\n\n[이전 답]\n고쳤습니다\n\n[더 필요한 점]\n더 크게')
		];
		await press('KeyR');
		expect([acts(h, 'open'), acts(h, 'doing'), line(h, 'done')]).toEqual([['edit', 'remove'], [], null]);
		expect(line(h, 'doing')?.textContent).toContain('수정하거나 삭제할 수 없습니다');
		// 답을 받고 다시 연 요청의 글에는 이전 답이 이어져 있다
		expect(acts(h, 'again')).toEqual(['remove']);
		await hit(h, 'fold');
		expect([line(h, 'done')?.textContent, acts(h, 'done')]).toEqual([expect.stringContaining('고쳤습니다'), []]);
		// 키로 접으면 새로 그린 단추에서 이어 누른다
		tab(h).querySelector<HTMLElement>('[data-list-act="fold"]')?.focus();
		await hit(h, 'fold');
		expect([line(h, 'done'), document.activeElement?.textContent]).toEqual([null, '완료 1개 보기']);
	});

	it('저장할 수 없는 공간에서는 목록만 보인다', async () => {
		const { h, hub } = await present();
		hub.rows = [row('a', '대기')];
		hub.writable = false;
		await press('KeyR');
		expect([texts(h), acts(h, 'a')]).toEqual([['대기'], []]);
	});

	it('그 자리에서 고쳐 화면이 본 판에 저장한다. 그만두면 보내지 않고 탭은 열려 있다', async () => {
		const { h, hub } = await present();
		hub.rows = [row('a', '고칠 글')];
		await press('KeyR');
		await hit(h, 'edit', 'a');
		const area = (): HTMLTextAreaElement | null => line(h, 'a')?.querySelector('textarea') ?? null;
		expect([area()?.value, document.activeElement]).toEqual(['고칠 글', area()]);
		await press('Escape', { key: 'Escape' });
		expect([area(), tab(h).hidden, hub.writes]).toEqual([null, false, []]);

		await hit(h, 'edit', 'a');
		Object.assign(area() ?? {}, { value: ' 고친 글 ' });
		// 그사이 다른 요청이 생겨 목록을 다시 그려도 적던 글과 초점은 그대로다
		hub.rows = [row('b', '새 요청', { at: '2026-12-29T02:00:00.000Z' }), ...hub.rows];
		await hub.notify('request-list');
		expect([texts(h), area()?.value, document.activeElement]).toEqual([['새 요청'], ' 고친 글 ', area()]);
		hub.rows = [hub.rows[0], row('a', '고친 글', {}, '"new"')];
		await press('Enter', { key: 'Enter', ctrlKey: true });
		expect(hub.writes).toEqual([{ path: url('a'), method: 'PUT', etag: '"a"', body: { text: '고친 글' } }]);
		expect([texts(h), acts(h, 'a')]).toEqual([['새 요청', '고친 글'], ['edit', 'remove']]);
	});

	it.each([
		['다른 창이 먼저 고쳤으면', 412, '그사이 요청이 바뀌어'],
		['에이전트가 받았으면', 422, '에이전트가 받아'],
		['답을 받지 못했으면', 503, '결과를 확인하지 못했습니다']
	])('%s 적던 글을 두고 까닭을 알린다', async (_, code, message) => {
		const { h, hub } = await present();
		hub.rows = [row('a', '고칠 글')];
		hub.wrote = () => ({ status: code, body: null, etag: null });
		await press('KeyR');
		await hit(h, 'edit', 'a');
		const area = line(h, 'a')?.querySelector('textarea');
		Object.assign(area ?? {}, { value: '고친 글' });
		if (code === 422) hub.rows = [row('a', '고칠 글', { status: 'doing' }, '"b"')];
		await hit(h, 'save', 'a');
		expect(line(h, 'a')?.querySelector('textarea')?.value).toBe('고친 글');
		expect(line(h, 'a')?.querySelector('.ph-request-problem')?.textContent).toContain(message);
	});

	it('지우면 되돌리기로 바뀌고, 되돌리면 그 커밋을 지목한다', async () => {
		const { h, hub } = await present();
		const kept = row('a', '지울 글');
		hub.rows = [kept];
		await press('KeyR');
		hub.wrote = () => ({ status: 200, body: { commit: COMMIT }, etag: null });
		hub.rows = [];
		await hit(h, 'remove', 'a');
		expect(hub.writes).toEqual([{ path: url('a'), method: 'DELETE', etag: '"a"', undo: 'watch' }]);
		expect([line(h, 'a')?.textContent, acts(h, 'a')]).toEqual([expect.stringContaining('요청을 삭제했습니다.'), ['undo']]);
		expect(tab(h).querySelector('[data-list-act="all"]')?.textContent).toBe('전체 0');
		hub.wrote = () => ({ status: 201, body: null, etag: '"a"' });
		hub.rows = [kept];
		await hit(h, 'undo', 'a');
		expect(hub.writes.at(-1)).toEqual({ path: url('a'), method: 'POST', body: { undelete: COMMIT } });
		expect([texts(h), acts(h, 'a')]).toEqual([['지울 글'], ['edit', 'remove']]);
	});

	it('30초가 지나면 되돌리기를 거두고 허브에도 알린다. 탭을 닫았다 열어도 그 안에는 되돌릴 수 있다', async () => {
		const { h, hub } = await present();
		hub.rows = [row('a', '지울 글')];
		await press('KeyR');
		hub.wrote = () => ({ status: 200, body: { commit: COMMIT }, etag: null });
		hub.rows = [];
		await hit(h, 'remove', 'a');
		await press('Escape');
		await press('KeyR');
		expect(acts(h, 'a')).toEqual(['undo']);
		h.fire(30_000);
		await flush();
		expect(line(h, 'a')).toBeNull();
		expect(hub.writes.at(-1)).toEqual({ path: url('a'), method: 'POST', undo: 'closed', body: { toast: COMMIT } });
	});

	it('목록을 읽지 못하면 그렇다고 알리고 3초 뒤에 다시 읽는다', async () => {
		const { h, hub } = await present();
		hub.rows = [row('a', '글')];
		hub.down = true;
		await press('KeyR');
		expect(tab(h).textContent).toContain('요청을 불러오지 못했습니다');
		hub.down = false;
		h.fire(3000);
		await flush();
		expect(texts(h)).toEqual(['글']);
	});

	it('좁은 화면에서는 칸이 그림 위에 뜨고, 「목록」이 목록만 연다. 새 요청으로 돌아오고 Esc 로 닫는다', async () => {
		vi.stubGlobal('innerWidth', 390);
		vi.stubGlobal('innerHeight', 844);
		const { h, hub } = await present();
		hub.rows = [row('a', '글')];
		await press('KeyR');
		expect([tab(h).hidden, tab(h).contains(box(h)), side(h), hub.lists]).toEqual([true, false, '', 0]);
		h.root.querySelector<HTMLButtonElement>('[data-request-act="list"]')?.click();
		await flush();
		expect([tab(h).hidden, box(h).hidden, texts(h)]).toEqual([false, true, ['글']]);
		// 세로로 든 휴대폰에서는 아래를 쓴다
		expect([tab(h).hasAttribute('data-below'), h.root.style.getPropertyValue('--ph-below')]).toEqual([true, '490px']);
		await hit(h, 'write');
		expect([tab(h).hidden, box(h).hidden]).toEqual([true, false]);
		h.root.querySelector<HTMLButtonElement>('[data-request-act="list"]')?.click();
		await flush();
		await press('Escape', { key: 'Escape' });
		expect([tab(h).hidden, box(h).hidden, h.root.style.getPropertyValue('--ph-below')]).toEqual([true, true, '0px']);
	});

	it('말풍선 단추는 탭을 여닫고, H 로 단추를 숨기면 탭도 닫힌다', async () => {
		const { h } = await present();
		opener(h).click();
		await flush();
		expect(tab(h).hidden).toBe(false);
		opener(h).click();
		await flush();
		expect(tab(h).hidden).toBe(true);
		opener(h).click();
		await flush();
		field(h).blur();
		await press('KeyH');
		expect(tab(h).hidden).toBe(true);
	});
});

it('남긴 때를 짧게 적는다', () => {
	const now = new Date(2026, 11, 29, 15, 0).getTime();
	const said = (...at: [number, number, number, number?, number?]): string => ago(new Date(...at).toISOString(), now);
	expect([said(2026, 11, 29, 15), said(2026, 11, 29, 14, 50), said(2026, 11, 29, 9), said(2026, 11, 28, 23), said(2026, 11, 3), said(2025, 0, 2), ago('모름', now)])
		.toEqual(['방금', '10분 전', '6시간 전', '어제', '12월 3일', '2025년 1월 2일', '']);
});

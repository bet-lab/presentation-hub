/** 고른 뒤에 목록이 바뀌거나 삭제의 답을 잃었을 때, 화면이 본 적 없는 판을 지우거나 이미 지운 것을 되살려 보이지 않는지 본다. */
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { UnusedRow } from './unused-scenes.client.ts';
import { showUnused } from './unused-scenes-harness.client.ts';

const { showResult, showFailure } = vi.hoisted(() => ({
	showResult: vi.fn<(message: string, options?: { action?: { run(): void } }) => void>(), showFailure: vi.fn<(message: string) => void>()
}));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, showWorking: vi.fn(), hideResult: vi.fn() }));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure }));

const row = (id: string, tag = 'old', ...others: string[]): UnusedRow => ({ id, name: id, tag, with: others });
type Listing = { message: string | null; scenes: UnusedRow[] | null };
type Hub = { listing: Listing; sent: unknown[]; answer: () => Response | Promise<Response> };
let hub: Hub;

beforeEach(() => {
	vi.clearAllMocks();
	// 화면을 닫은 뒤에 거두도록 먼저 적는다. 나중에 적은 것부터 돈다.
	onTestFinished(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
	hub = { listing: { message: null, scenes: [row('wave'), row('grid', 'old', 'dense'), row('dense')] }, sent: [], answer: () => Response.json({ commit: 'c'.repeat(40) }) };
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		if (url === '/unused') return Response.json({ writable: true, held: false, ...hub.listing });
		hub.sent.push(JSON.parse(String(init?.body)));
		return hub.answer();
	});
	vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }));
	vi.stubGlobal('IntersectionObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
});

async function show() {
	const events = Object.assign(new EventTarget(), { close() {} });
	const { target, close } = showUnused(events);
	onTestFinished(close);
	const button = (name: string) => {
		const found = [...target.querySelectorAll('button')].find((entry) => (entry.getAttribute('aria-label') ?? entry.textContent.trim()) === name);
		if (!found) throw new Error(`「${name}」 단추가 없다`);
		return found;
	};
	const names = () => [...target.querySelectorAll('[data-unused-scene]')].map((entry) => entry.getAttribute('data-unused-scene'));
	await vi.waitFor(() => { expect(names()).not.toEqual([]); });
	return {
		target, names,
		press: async (name: string) => { const found = button(name); found.focus(); found.click(); await vi.waitFor(() => {}); return found; },
		bar: () => target.querySelector('[data-pick-bar] [role=status]')?.textContent,
		/** 목록이 바뀌었다는 알림을 받고 새 목록을 그린다. */
		async refresh(listing: Partial<Listing>) {
			hub.listing = { ...hub.listing, ...listing };
			events.dispatchEvent(new Event('build'));
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
	};
}
const old = (...ids: string[]) => ({ remove: ids.map((id) => ({ id, tag: 'old' })) });

it('고른 뒤에 슬라이드가 바뀌면 고를 때 본 판을 보내, 서버가 바뀐 것을 알아보게 한다', async () => {
	const { press, refresh, names } = await show();
	await press('「wave」 고르기');
	await refresh({ scenes: [row('wave', 'new'), row('lone', 'new')] });
	expect(names()).toEqual(['wave', 'lone']);
	await press('모두 고르기');
	hub.answer = () => Response.json({ message: '그 사이 슬라이드가 바뀌어 삭제하지 않았습니다.' }, { status: 412 });
	await press('삭제');
	await vi.waitFor(() => { expect(showFailure).toHaveBeenCalledOnce(); });
	expect(hub.sent).toEqual([{ remove: [{ id: 'wave', tag: 'old' }, { id: 'lone', tag: 'new' }] }]);
});

it('고른 것 하나가 쓰이기 시작해 목록에서 빠져도 나머지만 지우지 않고 고른 것을 모두 보낸다', async () => {
	const { press, refresh, bar } = await show();
	await press('「wave」 고르기');
	await press('「dense」 고르기');
	await refresh({ scenes: [row('dense')] });
	expect(bar()).toBe('2장 고름');
	await press('삭제');
	expect(hub.sent).toEqual([old('wave', 'dense')]);
	await vi.waitFor(() => { expect(showResult).toHaveBeenCalledOnce(); });
});

it('모두 고르면 「모두 해제」로, 모두 해제하면 구역으로 초점을 옮긴다', async () => {
	const { press, target } = await show();
	await press('「dense」 고르기');
	await press('모두 고르기');
	expect(document.activeElement?.textContent.trim()).toBe('모두 해제');
	await press('모두 해제');
	expect(document.activeElement).toBe(target.querySelector('[data-unused-scenes]'));
	await press('「wave」 고르기');
	await press('모두 고르기');
	await press('삭제');
	expect(document.activeElement).toBe(target);
	await vi.waitFor(() => { expect(showResult).toHaveBeenCalledOnce(); });
});

it('답을 잃으면 다시 보내 되돌릴 수 있게 하고, 끝내 모르면 새 목록을 받을 때까지 감춰 둔다', async () => {
	const { press, names, refresh } = await show();
	vi.useFakeTimers();
	const lost = [new TypeError('끊김')];
	hub.answer = () => { const error = lost.pop(); if (error) throw error; return Response.json({ commit: 'c'.repeat(40) }); };
	await press('「wave」 고르기');
	await press('삭제');
	await vi.advanceTimersByTimeAsync(2_000);
	await vi.waitFor(() => { expect(showResult).toHaveBeenCalledOnce(); });
	expect(hub.sent).toEqual([old('wave'), old('wave')]);
	expect(showResult.mock.lastCall?.[1]?.action).toBeDefined();

	hub.listing = { message: '아직', scenes: null };
	hub.answer = () => { throw new TypeError('끊김'); };
	await press('「dense」 고르기');
	await press('삭제');
	await vi.advanceTimersByTimeAsync(13_000);
	await vi.waitFor(() => { expect(showFailure).toHaveBeenCalledOnce(); });
	expect(showFailure.mock.lastCall?.[0]).toBe('「dense」 슬라이드: 삭제했는지 확인하지 못했습니다. 목록을 확인해 주세요.');
	expect(names()).not.toContain('dense');
	vi.useRealTimers();
	await refresh({ message: null, scenes: [row('grid', 'old', 'dense'), row('dense')] });
	expect(names()).toEqual(['grid', 'dense']);
});

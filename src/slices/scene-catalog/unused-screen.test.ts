/** 고른 뒤에 목록이 바뀌거나 삭제의 답을 잃었을 때, 화면이 본 적 없는 판을 지우거나 이미 지운 것을 되살려 보이지 않는지 본다. */
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { UnusedListing, UnusedRow } from './unused-scenes.client.ts';
import { showUnused } from './unused-scenes-harness.client.ts';

const { showResult, showFailure, goto } = vi.hoisted(() => ({
	showResult: vi.fn<(message: string, options?: { action?: { run(): void } }) => void>(),
	showFailure: vi.fn<(message: string, check?: () => void) => void>(), goto: vi.fn<(path: string) => Promise<void>>(async () => {})
}));
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, showWorking: vi.fn(), hideResult: vi.fn() }));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure }));
/** 머리줄의 「최근 삭제」가 읽는 목록을 그대로 본다. */
const recent = vi.hoisted((): { list: Map<string, { name: string; restore(): void }> } => ({ list: new Map() }));
vi.mock('$hub-ui/parts/recent-removals.svelte.ts', async (original) => {
	const real = await original<{ recentRemovals: typeof recent.list }>();
	recent.list = real.recentRemovals;
	return real;
});

const row = (id: string, tag = 'old', ...others: string[]): UnusedRow => ({ id, name: id, tag, with: others });
/** 목록 응답과 삭제 응답을 따로 늦춰 화면이 받은 순서를 바꾼다. */
type Hub = {
	listing: UnusedListing; read: number; sent: unknown[]; numbers: (string | null)[];
	list: () => Response | Promise<Response>; answer: () => Response | Promise<Response>;
};
let hub: Hub;
const done = () => Response.json({ commit: 'c'.repeat(40) });

beforeEach(() => {
	vi.clearAllMocks();
	recent.list.clear();
	// 화면을 닫은 뒤에 거두도록 먼저 적는다. 나중에 적은 것부터 돈다.
	onTestFinished(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
	hub = {
		listing: { writable: true, held: false, unread: null, scenes: [row('wave'), row('grid', 'old', 'dense'), row('dense')] },
		read: 0, sent: [], numbers: [], answer: done,
		list: () => Response.json(hub.listing, { headers: { 'X-Hub-Event-Revision': 'now' } })
	};
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		if (url === '/unused') { hub.read += 1; return hub.list(); }
		// 본문이 없는 것은 앞의 삭제를 마쳤는지 묻는 GET이다.
		if (init?.method) hub.sent.push(JSON.parse(String(init.body)));
		hub.numbers.push(init?.method ? new Headers(init.headers).get('x-hub-removal') : url);
		return hub.answer();
	});
	vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }));
	vi.stubGlobal('IntersectionObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
});

/** 화면을 띄우고 첫 목록을 받을 때까지 기다린다. */
async function show() {
	const events = Object.assign(new EventTarget(), { readyState: 1, close() {} });
	const { target, whole, drawn: redrawn, close } = showUnused(events);
	onTestFinished(close);
	const button = (name: string) => {
		const found = [...target.querySelectorAll('button')].find((entry) => (entry.getAttribute('aria-label') ?? entry.textContent.trim()) === name);
		if (!found) throw new Error(`「${name}」 단추가 없다`);
		return found;
	};
	/** 새로 시작한 조회의 답을 그릴 때까지 기다린다. */
	const drawn = async (from: number) => {
		await vi.waitFor(() => { expect(hub.read).toBeGreaterThan(from); });
		await vi.waitFor(() => { expect(shownNow()).toEqual(hub.listing.scenes?.map(({ id }) => id) ?? []); });
	};
	const shownNow = () => [...target.querySelectorAll('[data-unused-scene]')].map((entry) => entry.getAttribute('data-unused-scene'));
	await drawn(0);
	return {
		target, whole, close, names: shownNow, disabled: (name: string) => button(name).disabled,
		focus(name: string) {
			const found = button(name);
			found.focus();
			return found;
		},
		async press(name: string) {
			const found = button(name);
			found.focus();
			found.click();
			await redrawn();
		},
		bar: () => target.querySelector('[data-pick-bar] [role=status]')?.textContent,
		/** 목록이 바뀌었다는 알림을 받고 새 목록을 그린다. */
		async refresh(listing: Partial<UnusedListing>, type = 'build') {
			hub.listing = { ...hub.listing, ...listing };
			const from = hub.read;
			events.dispatchEvent(new Event(type));
			await drawn(from);
		}
	};
}
const old = (...ids: string[]) => ({ remove: ids.map((id) => ({ id, tag: 'old' })) });

/** 늦은 첫 응답과 같은 알림 연결에서 오는 인사와 변경을 구별한다. */
function pending() {
	const first = Promise.withResolvers<Response>();
	const list = hub.list;
	hub.list = () => hub.read === 1 ? first.promise : list();
	const events = Object.assign(new EventTarget(), { readyState: 1, close() {} });
	const { target, close } = showUnused(events);
	onTestFinished(close);
	return {
		first, events,
		tell: (type: string) => events.dispatchEvent(new MessageEvent(type, { lastEventId: 'greeting:now' })),
		rows: () => [...target.querySelectorAll('[data-unused-scene]')].map((node) => node.getAttribute('data-unused-scene'))
	};
}

it('미사용 목록의 판이 같으면 인사로 다시 읽지 않고, 끊겼다 붙으면 인사를 포함해 한 번 더 읽는다', async () => {
	const { events, first, tell, rows } = pending();
	for (const type of ['subscribed', 'build', 'decks']) tell(type);
	first.resolve(Response.json(hub.listing, { headers: { 'X-Hub-Event-Revision': 'now' } }));
	await vi.waitFor(() => expect(rows()).toEqual(['wave', 'grid', 'dense']));
	expect(hub.read).toBe(1);
	events.dispatchEvent(new Event('error'));
	hub.listing.scenes = [row('restored')];
	events.dispatchEvent(new Event('open'));
	for (const type of ['subscribed', 'build', 'decks']) tell(type);
	await vi.waitFor(() => expect(rows()).toEqual(['restored']));
	expect(hub.read).toBe(2);
});

it.each(['earlier', ''])('구독 전에 미사용 목록의 판(%s)이 다르거나 빠졌으면 빌드·덱 인사 없이도 다시 읽는다', async (revision) => {
	const { first, tell, rows } = pending();
	first.resolve(Response.json(hub.listing, { headers: revision ? { 'X-Hub-Event-Revision': revision } : {} }));
	await vi.waitFor(() => expect(rows()).toContain('wave'));
	hub.listing.scenes = [row('later')];
	tell('subscribed');
	await vi.waitFor(() => expect(rows()).toEqual(['later']));
	expect(hub.read).toBe(2);
});

it('인사를 기다리는 중에도 실제 발표 알림으로 갱신하고 늦은 답과 빌드 인사는 새 목록을 덮지 않는다', async () => {
	const { first, events, tell, rows } = pending();
	const old = Response.json(hub.listing);
	tell('subscribed');
	hub.listing.scenes = [row('free')];
	events.dispatchEvent(new Event('presents'));
	await vi.waitFor(() => expect(rows()).toEqual(['free']));
	first.resolve(old);
	tell('build');
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect([rows(), hub.read]).toEqual([['free'], 2]);
});

it('고른 뒤에 슬라이드가 바뀌면 고를 때 본 판을 보내, 서버가 바뀐 것을 알아보게 한다', async () => {
	const { press, refresh, names, bar } = await show();
	await press('「wave」 고르기');
	await refresh({ scenes: [row('wave', 'new'), row('lone', 'new')] });
	await press('모두 고르기');
	hub.answer = () => Response.json({ message: '그 사이 슬라이드가 바뀌어 삭제하지 않았습니다.' }, { status: 412 });
	await press('삭제');
	await vi.waitFor(() => { expect(showFailure).toHaveBeenCalledOnce(); });
	expect(hub.sent).toEqual([{ remove: [{ id: 'wave', tag: 'old' }, { id: 'lone', tag: 'new' }] }]);
	// 바뀐 것을 다시 볼 수 있게 목록에 되살리고, 저절로 다시 고르지는 않는다.
	expect(names()).toEqual(['wave', 'lone']);
	expect(bar()).toBeUndefined();
});

it('고른 것 하나가 쓰이기 시작하면 서버가 모두 남기고, 화면은 쓰는 것만 빼고 다시 골라 둔다', async () => {
	const { press, refresh, bar, names } = await show();
	await press('「wave」 고르기');
	await press('「dense」 고르기');
	await refresh({ scenes: [row('grid'), row('dense')] });
	expect(bar()).toBe('2장 고름');
	const message = '쓰는 곳이 있어 삭제하지 않았습니다. 「wave」(덱 「책」)';
	hub.answer = () => Response.json({ message, used: [{ id: 'wave', name: 'wave', users: '덱 「책」' }] }, { status: 409 });
	await press('삭제');
	await vi.waitFor(() => { expect(showFailure).toHaveBeenCalledOnce(); });
	expect(showFailure.mock.lastCall?.[0]).toBe('슬라이드 2장: ' + message);
	expect(names()).toEqual(['grid', 'dense']);
	await vi.waitFor(() => { expect(bar()).toBe('1장 고름'); });

	// 아직 반영하는 중이라는 답처럼 고른 것이 그대로면 모두 다시 골라 둔다.
	hub.answer = () => Response.json({ message: '잠시 뒤 다시 삭제해 주세요.' }, { status: 409 });
	await press('삭제');
	await vi.waitFor(() => { expect(showFailure).toHaveBeenCalledTimes(2); });
	await vi.waitFor(() => { expect(bar()).toBe('1장 고름'); });

	hub.answer = done;
	await press('삭제');
	await vi.waitFor(() => { expect(showResult).toHaveBeenCalledOnce(); });
	expect(hub.sent).toEqual([old('wave', 'dense'), old('dense'), old('dense')]);
});

it('알림을 놓쳐도 「최근 삭제」에서 그 커밋을 지목해 한 번만 되돌린다', async () => {
	const { press, names: shownIds } = await show();
	const commits = [...'abcdef'].map((letter) => letter.repeat(40));
	const left = [...commits];
	hub.answer = () => Response.json({ commit: left.shift() });
	await press('「wave」 고르기');
	await press('삭제');
	await vi.waitFor(() => { expect(showResult).toHaveBeenCalledOnce(); });
	await press('「grid」 고르기');
	await press('삭제');
	await vi.waitFor(() => { expect(showResult).toHaveBeenCalledTimes(2); });
	const names = () => [...recent.list.values()].map(({ name }) => name);
	expect(names()).toEqual(['라이브 · 슬라이드 · wave', '라이브 · 슬라이드 2장 · 「grid」, 「dense」']);
	const [, both] = recent.list.values();
	both.restore();
	showResult.mock.lastCall?.[1]?.action?.run();
	await vi.waitFor(() => { expect(showResult.mock.lastCall?.[0]).toBe('슬라이드 2장을 되돌렸습니다.'); });
	expect(hub.sent.slice(2)).toEqual([{ undelete: commits[1] }]);
	expect(names()).toEqual(['라이브 · 슬라이드 · wave']);

	// 다른 창에서 되돌린 것을 다른 차례로 골라 다시 삭제하면, 지난 커밋을 지목하는 줄은 남지 않는다.
	for (const [first, second, listed] of [['grid', 'wave', '「grid」, 「dense」, 「wave」'], ['wave', 'grid', '「wave」, 「grid」, 「dense」']]) {
		await vi.waitFor(() => { expect(shownIds()).toEqual(['wave', 'grid', 'dense']); });
		await press(`「${first}」 고르기`);
		await press(`「${second}」 고르기`);
		await press('삭제');
		await vi.waitFor(() => { expect(names()).toEqual(['라이브 · 슬라이드 · wave', '라이브 · 슬라이드 3장 · ' + listed]); });
	}
});

it('답을 기다리는 동안 다른 것을 고르기 시작했으면, 거절한 답이 와도 앞에 고른 것을 섞지 않는다', async () => {
	const { press, refresh, bar } = await show();
	await press('「wave」 고르기');
	await press('「dense」 고르기');
	const late = Promise.withResolvers<Response>();
	hub.answer = () => late.promise;
	await press('삭제');
	await refresh({ scenes: [row('grid'), row('lone')] });
	await press('「lone」 고르기');
	hub.listing = { ...hub.listing, scenes: [row('wave'), row('grid'), row('dense'), row('lone')] };
	late.resolve(Response.json({ message: '쓰는 곳이 있습니다.', used: [{ id: 'wave' }] }, { status: 409 }));
	await vi.waitFor(() => { expect(showFailure).toHaveBeenCalledOnce(); });
	await vi.waitFor(() => { expect(bar()).toBe('1장 고름'); });
	hub.answer = done;
	await press('삭제');
	expect(hub.sent).toEqual([old('wave', 'dense'), old('lone')]);
	await vi.waitFor(() => { expect(showResult).toHaveBeenCalledOnce(); });
});

it('다른 화면으로 간 뒤에 거절한 답이 오면 「목록 확인」으로 이 목록이 있는 화면에 간다', async () => {
	const { press, close } = await show();
	await press('「wave」 고르기');
	const late = Promise.withResolvers<Response>();
	hub.answer = () => late.promise;
	await press('삭제');
	await close();
	const read = hub.read;
	late.resolve(Response.json({ message: '쓰는 곳이 있습니다.' }, { status: 409 }));
	await vi.waitFor(() => { expect(showFailure).toHaveBeenCalledOnce(); });
	expect(goto).not.toHaveBeenCalled();
	showFailure.mock.lastCall?.[1]?.();
	expect(goto).toHaveBeenCalledExactlyOnceWith('/(hub)/(live)/slides');
	expect(hub.read).toBe(read);
});

it('찾거나 덱 하나를 보느라 구역이 가려졌으면, 「목록 확인」은 다시 읽고 모든 덱을 보이는 주소로도 간다', async () => {
	const { press, whole, names } = await show();
	const fail = async () => {
		hub.answer = () => Response.json({ message: '쓰는 곳이 있습니다.' }, { status: 409 });
		const count = showFailure.mock.calls.length;
		await press('「wave」 고르기').catch(() => {});
		await press('삭제');
		await vi.waitFor(() => { expect(showFailure).toHaveBeenCalledTimes(count + 1); });
	};
	const look = async () => {
		const from = hub.read;
		showFailure.mock.lastCall?.[1]?.();
		await vi.waitFor(() => { expect(hub.read).toBe(from + 1); });
	};
	await fail();
	await look();
	expect(goto).not.toHaveBeenCalled();
	whole(false);
	expect(names()).toEqual([]);
	await look();
	expect(goto).toHaveBeenCalledExactlyOnceWith('/(hub)/(live)/slides');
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

it('답을 잃으면 삭제했는지 물어 되돌릴 수 있게 하고, 끝내 모르면 새 목록을 받을 때까지 감춰 둔다', async () => {
	const { press, names, refresh } = await show();
	vi.useFakeTimers();
	const lost = [new TypeError('끊김')];
	hub.answer = () => { const error = lost.pop(); if (error) throw error; return done(); };
	await press('「wave」 고르기');
	await press('삭제');
	await vi.advanceTimersByTimeAsync(2_000);
	await vi.waitFor(() => { expect(showResult).toHaveBeenCalledOnce(); });
	expect(hub.sent).toEqual([old('wave')]);
	const [number] = hub.numbers;
	expect(number).toMatch(/^[0-9a-f-]{36}$/);
	expect(hub.numbers).toEqual([number, '/removals?number=' + number]);
	expect(showResult.mock.lastCall?.[1]?.action).toBeDefined();

	hub.listing = { ...hub.listing, scenes: null };
	hub.answer = () => { throw new TypeError('끊김'); };
	await press('「dense」 고르기');
	await press('삭제');
	await vi.advanceTimersByTimeAsync(13_000);
	await vi.waitFor(() => { expect(showFailure).toHaveBeenCalledOnce(); });
	expect(showFailure.mock.lastCall?.[0]).toBe('「dense」 슬라이드: 삭제했는지 확인하지 못했습니다. 목록을 확인해 주세요.');
	expect(names()).not.toContain('dense');
	vi.useRealTimers();
	await refresh({ scenes: [row('grid', 'old', 'dense'), row('dense')] });
});

it('읽지 못한 파일이 있으면 목록 대신 그 파일을 알리고, 고치면 고른 것까지 다시 보인다', async () => {
	const { press, refresh, whole, target, bar } = await show();
	await press('「wave」 고르기');
	vi.useFakeTimers();
	const path = 'decks/book/requests/a.json';
	await refresh({ unread: path, scenes: null });
	expect(target.querySelector('[data-unused-scenes]')?.textContent).toContain('읽지 못한 파일이 있어 목록을 만들지 못했습니다: ' + path);
	expect(bar()).toBeUndefined();
	// 덱 하나를 보거나 찾는 동안에는 이 알림도 감춘다.
	whole(false);
	expect(target.textContent).not.toContain(path);
	whole(true);
	expect(target.textContent).toContain(path);
	// 알림이 오지 않아도 다시 읽는다.
	hub.listing = { ...hub.listing, unread: null, scenes: [row('wave')] };
	await vi.advanceTimersByTimeAsync(15_000);
	await vi.waitFor(() => { expect(bar()).toBe('1장 고름'); });
	expect(target.textContent).not.toContain(path);
});

it('고르지 않은 것이 남지 않아 「모두 고르기」가 없어지면 「모두 해제」로 초점을 옮긴다', async () => {
	const { press, focus, refresh } = await show();
	await press('「wave」 고르기');
	focus('모두 고르기');
	await refresh({ scenes: [row('wave')] });
	await vi.waitFor(() => { expect(document.activeElement?.textContent.trim()).toBe('모두 해제'); });
});

it('알림을 받고 초점이 있던 단추가 없어지면 이 구역에, 구역까지 없어지면 본문에 초점을 둔다', async () => {
	const { refresh, target, focus } = await show();
	const section = () => target.querySelector('[data-unused-scenes]');
	focus('「wave」 고르기');
	await refresh({ scenes: [row('grid', 'old', 'dense'), row('dense')] }, 'presents');
	await vi.waitFor(() => { expect(document.activeElement).toBe(section()); });
	// 남은 단추에 있던 초점은 그대로 둔다.
	const kept = focus('「dense」 고르기');
	await refresh({ scenes: [row('dense')] });
	expect(document.activeElement).toBe(kept);
	await refresh({ writable: false });
	await vi.waitFor(() => { expect(document.activeElement).toBe(section()); });
	await refresh({ writable: true });
	await vi.waitFor(() => { focus('「dense」 고르기'); });
	await refresh({ scenes: [] });
	await vi.waitFor(() => { expect(document.activeElement).toBe(target); });
	// 이 구역 밖의 초점은 옮기지 않는다.
	target.blur();
	await refresh({ scenes: [row('wave')] });
	expect(document.activeElement).toBe(document.body);
});

it('참고가 바뀌었거나 저장 전에 발표를 열었다는 알림에도 다시 읽고, 외부 변경으로 잠긴 동안에는 알림이 없어도 다시 읽어 풀린 것을 안다', async () => {
	const { refresh, target, press, bar, disabled } = await show();
	await refresh({ scenes: [row('wave')] }, 'presents');
	await refresh({ scenes: [row('wave'), row('freed')] }, 'library');
	const picks = () => target.querySelectorAll('[data-unused-scene] button').length;
	expect(picks()).toBe(2);
	await press('「wave」 고르기');

	vi.useFakeTimers();
	hub.listing = { ...hub.listing, writable: false, held: true };
	await refresh({});
	await vi.waitFor(() => { expect(picks()).toBe(0); });
	// 골라 둔 것은 남기되 삭제하거나 더 고르지 못하게 한다. 해제는 할 수 있다.
	expect(bar()).toBe('1장 고름');
	expect([disabled('삭제'), disabled('모두 해제')]).toEqual([true, false]);
	expect(() => disabled('모두 고르기')).toThrow();
	hub.listing = { ...hub.listing, writable: true, held: false };
	const read = hub.read;
	await vi.advanceTimersByTimeAsync(5_000);
	await vi.waitFor(() => { expect(picks()).toBe(2); });
	expect([disabled('삭제'), disabled('모두 고르기')]).toEqual([false, false]);
	// 풀린 뒤에는 알림을 기다린다.
	await vi.advanceTimersByTimeAsync(60_000);
	expect(hub.read).toBe(read + 1);
});

it('덱 하나를 보거나 찾는 동안에는 감추고, 돌아오면 고른 것이 그대로다', async () => {
	const { press, whole, target, bar } = await show();
	await press('「wave」 고르기');
	whole(false);
	expect(target.querySelector('[data-unused-scenes]')).toBeNull();
	whole(true);
	expect(bar()).toBe('1장 고름');
});

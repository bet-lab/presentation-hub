/** 「이 덱에 쓰기」를 누른 뒤 저장이 끝날 때까지 몇 초 동안, 누른 것이 받아들여졌는지 화면만 보고 알 수 있어야 한다. */
import { afterEach, expect, it, vi } from 'vitest';
import { showThemes } from './compare-harness.svelte.ts';
import { deckThemes } from './deck-theme.svelte.ts';
import { legacyTheme } from './theme.wire.ts';

const { showResult, showWorking, hideResult, showFailure } = vi.hoisted(() => ({
	showResult: vi.fn<(message: string, o?: { action?: { run: () => void } }) => void>(),
	showWorking: vi.fn<(id: string, message: string) => void>(), hideResult: vi.fn<(id: string) => void>(),
	showFailure: vi.fn<(message: string, retry: () => void) => void>()
}));
vi.mock('$app/paths', () => ({
	resolve: (_route: string, { id }: { id: string }) => '/decks/' + id + '/edit'
}));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, showWorking, hideResult }));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure, clearFailure: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

const TAG = '"' + '0'.repeat(64) + '"';
const nothing = async () => {};
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** 덱 하나를 보는 화면. PUT 은 answer 가 풀릴 때까지 답하지 않는다. listed 는 테마 목록을 물을 때마다 답할 id 다. */
async function screen(answer: Promise<Response>, listed: () => Promise<string[]> = async () => ['paper', 'night', 'ink']) {
	const puts: string[] = [];
	const deck = { v: 1, id: 'rules', title: '규칙', theme: 'ink', segments: [{ id: 'a', seed: 1, props: {} }] };
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		if (url === '/api/themes') {
			return Response.json({
				themes: (await listed()).map((id) => ({ ...legacyTheme(id), name: id })), reasons: { v: 1, like: [], dislike: [] },
				issues: [], decks: [{ id: 'rules', theme: deck.theme }], writable: true, held: false
			});
		}
		if (url === '/decks.json') return Response.json({ decks: [] });
		if (url === '/decks/rules/stops') {
			return Response.json({
				title: deck.title, canvas: { w: 1280, h: 720 }, stops: 1, slideStops: [1], generation: 'one', input: 'in1'
			});
		}
		if (url !== '/api/decks/rules') return Response.json({}, { status: 404 });
		if (init?.method !== 'PUT') return Response.json(deck, { headers: { etag: TAG, 'x-deck-writable': '1' } });
		puts.push(JSON.parse(String(init.body)).theme);
		const result = await answer;
		if (result.status === 204) deck.theme = JSON.parse(String(init.body)).theme;
		return result;
	});
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('EventSource', { OPEN: 1, CLOSED: 2 });
	const moves: string[] = [];
	const idle = { base: null, remote: null, draft: null, editable: false, saving: false, saved: false, failure: '', readError: '' };
	const { target, close } = showThemes({
		eventsUrl: '/events', query: '?deck=rules&theme=paper', move: async (search) => { moves.push(search); }, refresh: nothing, pending: false,
		generation: { id: 'one', scenes: [], themeErrors: [], themeStyles: {} },
		openEditor: () => ({ ...idle, change: vi.fn(), discard: vi.fn(), refresh: nothing, reload: nothing, submit: nothing }),
		keepDrafts: vi.fn(), openEvents: () => Object.assign(new EventTarget(), { readyState: 1, close() {} }),
		watchPicture: () => () => {}, format: () => null, readDirectory: () => null
	});
	await settle();
	const use = (id: string) => target.querySelector<HTMLButtonElement>(`[data-use="${id}"]`);
	return {
		target, close, moves, puts, use,
		order: () => [...target.querySelectorAll('[data-theme-row]')].map((row) => row.getAttribute('data-theme-row'))
	};
}

it('저장하는 동안 누른 단추에 「적용 중」을 적고 그 테마를 고른 테마로 삼으며, 끝나도 줄의 차례를 바꾸지 않는다', async () => {
	const { promise, resolve } = Promise.withResolvers<Response>();
	const { target, close, moves, use, order } = await screen(promise);
	const before = order();
	expect(before).toEqual(['ink', 'night', 'paper']);
	use('night')?.click();
	await settle();
	expect(use('night')?.textContent).toBe('적용 중');
	expect(use('night')?.disabled).toBe(true);
	expect(use('paper')?.textContent).toBe('이 덱에 쓰기');
	expect(use('paper')?.disabled).toBe(true);
	expect(moves.map((search) => new URLSearchParams(search).get('theme'))).toEqual(['night']);

	resolve(new Response(null, { status: 204 }));
	await vi.waitFor(() => expect(target.querySelector('[data-using="night"]')).not.toBeNull());
	expect(use('ink')?.textContent).toBe('이 덱에 쓰기');
	expect(order()).toEqual(before);
	await close();
});

it('다른 덱을 바꾸는 동안 알림에서 누른 되돌리기는 앞의 것이 끝난 뒤에 한다', async () => {
	const gates = [1, 2, 3].map(() => Promise.withResolvers<Response>());
	const decks: Record<string, string> = { a: 'ink', b: 'ink' };
	const saved: string[] = [];
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		const id = url.slice(url.lastIndexOf('/') + 1);
		if (init?.method !== 'PUT') return Response.json({ v: 1, id, title: id, theme: decks[id], segments: [{}] }, { headers: { etag: TAG, 'x-deck-writable': '1' } });
		const response = await gates[saved.push(id) - 1].promise;
		decks[id] = JSON.parse(String(init.body)).theme;
		return response;
	});
	let shown = 'a';
	const themes = deckThemes(nothing, { current: ({ target }) => shown === target.id, reload: vi.fn(), refusal: () => '' });
	const job = (id: string) => ({
		url: '/api/decks/' + id, title: id, target: { id, title: id, slides: 1 },
		from: { id: 'ink', name: '잉크' }, to: { id: 'night', name: '밤' }
	});
	const first = themes.change(job('a'));
	gates[0].resolve(new Response(null, { status: 204 }));
	await first;
	const undo = showResult.mock.lastCall?.[1]?.action?.run;
	shown = 'b';
	void themes.change(job('b'));
	hideResult.mockClear();
	undo?.();
	await settle();
	expect(saved).toEqual(['a', 'b']);
	// 차례를 기다리는 동안에도 누른 것이 받아들여졌다고 보인다
	expect(showWorking.mock.lastCall?.[1]).toBe('‘a’ 덱을 ‘잉크’ 테마로 되돌리는 중입니다.');
	const working = showWorking.mock.lastCall?.[0];
	expect(hideResult).not.toHaveBeenCalledWith(working);
	gates[1].resolve(new Response(null, { status: 204 }));
	gates[2].resolve(new Response(null, { status: 204 }));
	await vi.waitFor(() => expect(decks).toEqual({ a: 'ink', b: 'night' }));
	await vi.waitFor(() => expect(themes.busy).toBe(false));
	expect(showResult.mock.lastCall?.[0]).toBe('‘a’ 덱을 ‘잉크’ 테마로 되돌렸습니다.');
	expect(hideResult).toHaveBeenLastCalledWith(working);
});

it('저장하지 못하면 단추를 다시 누를 수 있게 돌려놓는다', async () => {
	const { promise, resolve } = Promise.withResolvers<Response>();
	const { target, close, use } = await screen(promise);
	use('night')?.click();
	await settle();
	expect(use('night')?.textContent).toBe('적용 중');
	resolve(Response.json({}, { status: 403 }));
	await vi.waitFor(() => expect(use('night')?.disabled).toBe(false));
	expect(use('night')?.textContent).toBe('이 덱에 쓰기');
	expect(target.querySelector('[data-using="ink"]')).not.toBeNull();
	await close();
});

it('누른 뒤 새 목록을 받기 전에 화면을 떠나면 앞서 읽은 목록으로 저장하지 않고 알린다', async () => {
	const later = Promise.withResolvers<string[]>();
	let asked = 0;
	const { close, puts, use } = await screen(Promise.resolve(new Response(null, { status: 204 })), () => asked++ ? later.promise : Promise.resolve(['paper', 'night', 'ink']));
	use('night')?.click();
	await vi.waitFor(() => expect(asked).toBeGreaterThan(1));
	await close();
	later.resolve(['paper', 'night', 'ink']);
	await vi.waitFor(() => expect(showFailure.mock.lastCall?.[0]).toContain('화면을 옮겨 덱의 테마를 바꾸지 않았습니다'));
	expect(puts).toEqual([]);
});

it('누른 뒤 그 테마가 삭제됐으면 저장하지 않고 알린다', async () => {
	let asked = 0;
	const { target, close, puts, use } = await screen(Promise.resolve(new Response(null, { status: 204 })), async () => asked++ ? ['paper', 'ink'] : ['paper', 'night', 'ink']);
	use('night')?.click();
	await vi.waitFor(() => expect(showFailure.mock.lastCall?.[0]).toContain('테마를 찾지 못했습니다'));
	expect(puts).toEqual([]);
	expect(target.querySelector('[data-using="ink"]')).not.toBeNull();
	await close();
});

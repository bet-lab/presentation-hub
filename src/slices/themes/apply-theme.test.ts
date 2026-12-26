/** 「이 덱에 쓰기」를 누른 뒤 저장이 끝날 때까지 몇 초 동안, 누른 것이 받아들여졌는지 화면만 보고 알 수 있어야 한다. */
import { afterEach, expect, it, vi } from 'vitest';
import { showThemes } from './compare-harness.client.ts';
import { legacyTheme } from './theme.wire.ts';

afterEach(() => vi.unstubAllGlobals());

const TAG = '"' + '0'.repeat(64) + '"';
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** 덱 하나를 보는 화면. PUT 은 answer 가 풀릴 때까지 답하지 않는다. */
async function screen(answer: Promise<Response>) {
	const deck = { v: 1, id: 'rules', title: '규칙', theme: 'ink', segments: [{ id: 'a', seed: 1, props: {} }] };
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		if (url === '/api/themes') {
			return Response.json({
				themes: ['paper', 'night', 'ink'].map((id) => ({ ...legacyTheme(id), name: id })), reasons: { v: 1, like: [], dislike: [] },
				issues: [], decks: [{ id: 'rules', theme: deck.theme }], writable: true, held: false
			});
		}
		if (url === '/decks.json') return Response.json({ decks: [] });
		if (url !== '/api/decks/rules') return Response.json({}, { status: 404 });
		if (init?.method !== 'PUT') return Response.json(deck, { headers: { etag: TAG, 'x-deck-writable': '1' } });
		const result = await answer;
		if (result.status === 204) deck.theme = JSON.parse(String(init.body)).theme;
		return result;
	});
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('EventSource', { CLOSED: 2 });
	const nothing = async () => {};
	const moves: string[] = [];
	const idle = { base: null, remote: null, draft: null, editable: false, saving: false, saved: false, failure: '', readError: '' };
	const { target, close } = showThemes({
		eventsUrl: '/events', query: '?deck=rules&theme=paper', move: async (search) => { moves.push(search); }, refresh: nothing, pending: false,
		generation: { id: 'one', scenes: [], themeErrors: [] },
		openEditor: () => ({ ...idle, change: vi.fn(), discard: vi.fn(), refresh: nothing, reload: nothing, submit: nothing }),
		keepDrafts: vi.fn(), openEvents: () => Object.assign(new EventTarget(), { readyState: 1, close() {} }),
		watchPicture: () => () => {}, format: () => null, readDirectory: () => null
	});
	await settle();
	const use = (id: string) => target.querySelector<HTMLButtonElement>(`[data-use="${id}"]`);
	return {
		target, close, moves, use,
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

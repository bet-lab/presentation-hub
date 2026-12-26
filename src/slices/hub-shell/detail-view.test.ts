import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDetailView, type DetailGo } from './detail-view.svelte.ts';

type Snapshot = { capture: () => unknown; restore: (value: unknown) => void; reset: () => void };

// SvelteKit 의 방문 기록을 흉내 낸다. 기록마다 주소와 상태를 갖고, 되짚으면 다음 차례에 도착해 자리를 돌린다.
const kit = vi.hoisted(() => {
	const stand: { page: { url: URL; shallow: null; state: App.PageState }; saved: Snapshot | null } =
		{ page: { url: new URL('http://hub.test/library'), shallow: null, state: {} }, saved: null };
	return stand;
});
vi.mock('$app/state', () => ({ page: kit.page }));
vi.mock('$app/navigation', () => ({ snapshot: (value: Snapshot) => { kit.saved = value; } }));
vi.mock('svelte', async (load) => ({ ...await load<object>(), onMount: (run: () => void) => { run(); } }));

type Entry = { search: string; state: App.PageState; saved?: unknown };
let entries: Entry[];
let at: number;
const show = () => {
	kit.page.url = new URL('http://hub.test/library' + entries[at].search);
	kit.page.state = entries[at].state;
};
const go: DetailGo = async (search, { replace, state }) => {
	await Promise.resolve();
	if (replace) entries[at] = { search, state };
	else {
		entries[at].saved = kit.saved?.capture();
		entries = [...entries.slice(0, at + 1), { search, state }];
		at++;
	}
	show();
	kit.saved?.reset();
};
const searches = () => entries.map((entry) => entry.search);

beforeEach(() => {
	entries = [{ search: '?tag=a', state: {} }];
	at = 0;
	show();
	vi.stubGlobal('scrollTo', vi.fn());
	vi.spyOn(history, 'back').mockImplementation(() => {
		setTimeout(() => {
			entries[at].saved = kit.saved?.capture();
			at -= 1;
			show();
			kit.saved?.restore(entries[at].saved);
		});
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it('닫힌 화면에서 여는 이동만 쌓고, 항목을 넘기거나 거르는 이동은 바꿔 쓴다', async () => {
	const view = createDetailView(go, ['item']);
	await view.move('?tag=b');
	await view.move('?tag=b&item=one');
	await view.move('?tag=b&item=two');
	expect(searches()).toEqual(['?tag=b', '?tag=b&item=two']);
	expect(entries.map((entry) => entry.state)).toEqual([{}, { opened: true }]);
});

it('닫으면 연 기록을 되짚고, 닫으며 바뀐 거르개는 닫힌 기록에 옮긴다', async () => {
	const view = createDetailView(go, ['item']);
	await view.move('?tag=a&item=one');
	const closing = view.move('?tag=b');
	expect(view.search).toBe('?tag=b');
	await closing;
	expect(at).toBe(0);
	expect(searches()).toEqual(['?tag=b', '?tag=a&item=one']);
	expect(view.search).toBe('?tag=b');
});

it('닫는 동안 온 이동은 닫힌 기록에 도착한 뒤에 한다', async () => {
	const view = createDetailView(go, ['item']);
	await view.move('?tag=a&item=one');
	await Promise.all([view.move('?tag=a'), view.move('?tag=a&q=x')]);
	expect(at).toBe(0);
	expect(searches()[0]).toBe('?tag=a&q=x');
});

it('주소로 바로 연 상세는 되짚지 않고 그 기록에서 닫는다', async () => {
	entries = [{ search: '?item=one', state: {} }];
	show();
	await createDetailView(go, ['item']).move('');
	expect(history.back).not.toHaveBeenCalled();
	expect(searches()).toEqual(['']);
});

it('되짚은 이동이 끝났다는 알림이 오지 않아도 닫은 채로 남는다', async () => {
	vi.useFakeTimers();
	const view = createDetailView(go, ['item']);
	await view.move('?item=one');
	vi.mocked(history.back).mockImplementation(() => {});
	const closing = view.move('');
	await vi.runAllTimersAsync();
	await closing;
	expect(view.search).toBe('');
	expect(entries.at(-1)?.search).toBe('');
});

it('양식은 쌓지 않고, 저장해 여는 상세는 목록 위에 쌓는다', async () => {
	const view = createDetailView(go, ['item'], ['new']);
	await view.move('?new=1');
	expect(searches()).toEqual(['?new=1']);
	await view.move('?item=one');
	expect(searches()).toEqual(['', '?item=one']);
});

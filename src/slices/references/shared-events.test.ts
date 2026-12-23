/** 한 화면의 부품들이 같은 알림 주소를 들을 때 연결이 하나인지, 하나가 닫혀도 나머지가 계속 듣는지 본다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openEvents } from './shared-events.client.ts';

type Source = EventTarget & { url: string; readyState: number; close: () => void };
let sources: Source[];

beforeEach(() => {
	sources = [];
	vi.stubGlobal('EventSource', Object.assign(function Source(url: string) {
		const source: Source = Object.assign(new EventTarget(), {
			url, readyState: 0, close: vi.fn(() => { source.readyState = 2; })
		});
		sources.push(source);
		return source;
	}, { CONNECTING: 0, OPEN: 1, CLOSED: 2 }));
});
afterEach(() => vi.unstubAllGlobals());

const change = () => new MessageEvent('decks', { data: '{"revision":"next"}', lastEventId: 'change' });
const opened = (source: Source) => {
	source.readyState = 1;
	source.dispatchEvent(new Event('open'));
};

it('같은 주소는 연결 하나로 듣고, 하나를 닫아도 나머지는 계속 듣는다', () => {
	const [screen, panel] = [openEvents('/events'), openEvents('/events')];
	const [first, second] = [vi.fn(), vi.fn()];
	screen.addEventListener('decks', first);
	panel.addEventListener('decks', second);
	expect(sources.map((source) => source.url)).toEqual(['/events']);
	sources[0].dispatchEvent(change());
	for (const heard of [first, second]) {
		expect(heard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ data: '{"revision":"next"}', lastEventId: 'change' }));
	}

	screen.close();
	screen.close();
	expect(screen.readyState).toBe(2);
	expect(panel.readyState).toBe(0);
	expect(sources[0].close).not.toHaveBeenCalled();
	sources[0].dispatchEvent(change());
	expect(first).toHaveBeenCalledTimes(1);
	expect(second).toHaveBeenCalledTimes(2);

	panel.close();
	expect(sources[0].close).toHaveBeenCalledTimes(1);
	openEvents('/events').close();
	expect(sources).toHaveLength(2);
});

it('주소가 다르면 연결을 나누지 않는다', () => {
	const lines = ['/events', '/w/paper/events'].map(openEvents);
	expect(sources.map((source) => source.url)).toEqual(['/events', '/w/paper/events']);
	for (const line of lines) line.close();
});

it('이미 열린 연결에 늦게 붙어도 열렸다고 한 번 알리고, 그 사이 닫았으면 알리지 않는다', async () => {
	const screen = openEvents('/events');
	const early = vi.fn();
	screen.addEventListener('open', early);
	opened(sources[0]);
	const [panel, gone] = [openEvents('/events'), openEvents('/events')];
	const [late, never] = [vi.fn(), vi.fn()];
	panel.addEventListener('open', late);
	gone.addEventListener('open', never);
	gone.close();
	expect(late).not.toHaveBeenCalled();
	await Promise.resolve();
	expect(late).toHaveBeenCalledTimes(1);
	expect(never).not.toHaveBeenCalled();
	expect(early).toHaveBeenCalledTimes(1);
	for (const line of [screen, panel]) line.close();
});

it('끝난 연결에는 붙지 않고 새로 열며, 옛 연결을 닫아도 새 연결은 남는다', () => {
	const old = openEvents('/events');
	const failed = vi.fn();
	old.addEventListener('error', failed);
	sources[0].readyState = 2;
	sources[0].dispatchEvent(new Event('error'));
	expect(failed).toHaveBeenCalledTimes(1);
	expect(old.readyState).toBe(2);
	const [again, panel] = [openEvents('/events'), openEvents('/events')];
	expect(sources).toHaveLength(2);
	old.close();
	const joined = openEvents('/events');
	expect(joined.readyState).toBe(0);
	expect(sources).toHaveLength(2);
	expect(sources[1].close).not.toHaveBeenCalled();
	for (const line of [again, panel, joined]) line.close();
	expect(sources[1].close).toHaveBeenCalledTimes(1);
});

it('구독을 거두면 그 부품만 듣지 않는다', () => {
	const [screen, panel] = [openEvents('/events'), openEvents('/events')];
	const listeners = new AbortController();
	const [first, second, third] = [vi.fn(), vi.fn(), vi.fn()];
	screen.addEventListener('decks', first, { signal: listeners.signal });
	screen.addEventListener('decks', second);
	panel.addEventListener('decks', third);
	listeners.abort();
	screen.removeEventListener('decks', second);
	sources[0].dispatchEvent(change());
	expect(first).not.toHaveBeenCalled();
	expect(second).not.toHaveBeenCalled();
	expect(third).toHaveBeenCalledTimes(1);
	for (const line of [screen, panel]) line.close();
});

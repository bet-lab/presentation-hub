import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SlideListJson } from './slide-list.wire.ts';
import { createSlideSource } from './slide-source.svelte.ts';

const listOf = (generation: string): SlideListJson => ({ generation, decks: [], unreadable: [] });

let turn = 0;
let list: string;
let events: EventTarget & { readyState: number; close(): void };
let answer: () => Promise<Response>;
let asked: string[];
let permit: { writable: boolean; held: boolean };
let stop: () => void;
let source: ReturnType<typeof createSlideSource>;

const told = (type: string, data?: unknown) => events.dispatchEvent(data === undefined ? new Event(type) : new MessageEvent(type, { data: JSON.stringify(data) }));
const lists = () => asked.filter((url) => url === list).length;

beforeEach(async () => {
	// 목록은 주소마다 화면보다 오래 남으므로 시험마다 다른 주소를 쓴다
	list = `/slides-${++turn}.json`;
	asked = [];
	permit = { writable: true, held: false };
	answer = async () => Response.json(listOf('one'));
	events = Object.assign(new EventTarget(), { readyState: 1, close: vi.fn() });
	vi.stubGlobal('fetch', async (url: string) => {
		asked.push(url);
		return url === list ? await answer() : Response.json(permit);
	});
	source = createSlideSource(() => ({ list, events: '/events', access: '/access', openEvents: () => events }));
	stop = source.follow();
	await vi.waitFor(() => expect(source.list).toEqual(listOf('one')));
	await vi.waitFor(() => expect(source.access).toEqual({ writable: true, held: false }));
});

afterEach(() => {
	stop();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it('덱이 바뀌거나 새 세대가 오면 다시 받고, 이미 받은 세대와 커밋만 알리는 소식에는 받지 않는다', async () => {
	told('build', { ok: true, generation: 'one' });
	told('build', { ok: false, rule: 'scene', message: '깨짐' });
	told('decks', { revision: 'r1', saved: { id: 'book' } });
	expect(lists()).toBe(1);
	answer = async () => Response.json(listOf('two'));
	told('build', { ok: true, generation: 'two' });
	await vi.waitFor(() => expect(source.list).toEqual(listOf('two')));
	told('decks', { revision: 'r2' });
	expect(lists()).toBe(3);
});

it('받지 못하면 앞 목록을 남기고 알리며, 다시 받으면 걷는다', async () => {
	answer = async () => new Response(null, { status: 503 });
	await source.load();
	expect([source.failed, source.list]).toEqual([true, listOf('one')]);
	answer = async () => Response.json({ generation: 'two', decks: '덱' });
	await source.load();
	expect([source.failed, source.list]).toEqual([true, listOf('one')]);
	answer = async () => Response.json(listOf('two'));
	await source.load();
	expect([source.failed, source.list]).toEqual([false, listOf('two')]);
});

it('겹쳐 받으면 늦게 시작한 답만 쓴다', async () => {
	let late: (response: Response) => void = () => {};
	answer = () => new Promise((resolve) => { late = resolve; });
	const first = source.load();
	answer = async () => Response.json(listOf('three'));
	await source.load();
	late(Response.json(listOf('two')));
	await first;
	expect(source.list).toEqual(listOf('three'));
});

it('다른 화면이 먼저 청한 답이 늦게 와도 나중에 받은 목록을 덮지 않는다', async () => {
	let late: (response: Response) => void = () => {};
	answer = () => new Promise((resolve) => { late = resolve; });
	const first = source.load();
	answer = async () => Response.json(listOf('three'));
	await createSlideSource(() => ({ list, events: '/events', openEvents: () => events })).load();
	late(Response.json(listOf('two')));
	await first;
	expect(source.list).toEqual(listOf('three'));
});

it('바깥 변경 때문에 잠긴 동안에는 풀릴 때까지 권한을 다시 묻는다', async () => {
	stop();
	vi.useFakeTimers();
	const asks = () => asked.filter((url) => url === '/access').length;
	permit = { writable: false, held: true };
	stop = source.follow();
	await vi.advanceTimersByTimeAsync(0);
	expect([source.access, asks()]).toEqual([permit, 2]);
	permit = { writable: true, held: false };
	await vi.advanceTimersByTimeAsync(5000);
	expect([source.access, asks()]).toEqual([permit, 3]);
	await vi.advanceTimersByTimeAsync(30_000);
	expect(asks()).toBe(3);
	permit = { writable: false, held: true };
	told('library');
	await vi.advanceTimersByTimeAsync(0);
	stop();
	await vi.advanceTimersByTimeAsync(30_000);
	expect(asks()).toBe(4);
});

it('끊겼다 다시 붙으면 목록과 권한을 다시 받고, 아주 닫히면 더 따라가지 못한다고 알린다', async () => {
	events.readyState = 0;
	told('error');
	expect([source.ended, lists()]).toEqual([false, 1]);
	events.readyState = 1;
	told('open');
	expect([lists(), asked.filter((url) => url === '/access').length]).toEqual([2, 2]);
	told('open');
	expect(lists()).toBe(2);
	events.readyState = 2;
	told('error');
	expect([source.ended, lists()]).toEqual([true, 2]);
});

it('다시 열면 앞서 받은 목록부터 보이고, 그만두면 알림을 닫고 듣지 않는다', () => {
	const again = createSlideSource(() => ({ list, events: '/events', openEvents: () => events }));
	expect(again.list).toEqual(listOf('one'));
	stop();
	expect(events.close).toHaveBeenCalledOnce();
	told('decks', { revision: 'r9' });
	expect(lists()).toBe(1);
});

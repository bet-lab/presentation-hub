import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBus, hubWindow, type Bus } from './hub-harness.client.ts';
import { startPresenterLink, startStageLink } from './index.ts';
import { SEEK_AFTER_MS, YIELDED_WAIT_MS, seekKey } from './seek.client.ts';

// 발표 화면이 닫힌 뒤 다시 잇는 두 길: 발표자 보기가 새 토큰으로 다시 열고 옮겨 간다, 목록에서 새로 연 발표 화면을 찾아 그 토큰으로 옮긴다.

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const PRESENTER = '/decks/demo/presenter';
const address = (path: string): string => `https://hub.test${path}`;

const run = async (ms: number): Promise<void> => {
	for (let t = 0; t < ms; t += 100) await vi.advanceTimersByTimeAsync(100);
};

let teardown: (() => void)[] = [];
beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	for (const f of teardown) f();
	teardown = [];
	vi.useRealTimers();
});

/** 발표 화면. hash 가 비면 목록에서 연 새 발표다 */
function stage(bus: Bus, o: { hash?: string; deck?: string; at?: number; sourceStops?: number[]; query?: string } = {}) {
	const deck = o.deck ?? 'demo';
	const win = hubWindow(bus, o.hash ?? '', address(`/decks/${deck}/present`));
	const at = o.at ?? 0;
	const orders: string[] = [];
	const link = startStageLink(win, { ...(o.sourceStops && { sourceStops: o.sourceStops }), state: () => ({ at, total: 9, time: 0, elapsedMs: 0 }), onCommand: (c) => orders.push(c.action) }, `/decks/${deck}/presenter` + (o.query ?? ''));
	link.publish();
	teardown.push(link.close);
	/** 탭을 닫는다 */
	const close = (): void => {
		win.fire('pagehide');
		link.close();
	};
	return { win, link, orders, close };
}

function presenter(bus: Bus, token = TOKEN, query = '') {
	const opened: string[] = [];
	let child: unknown = null;
	const saved = new Map<string, string>();
	const shown: { at: number; connected: boolean }[] = [];
	const win = Object.assign(hubWindow(bus, `#presenter&s=${token}`, address(PRESENTER + query)), {
		open: (url: string) => {
			opened.push(url);
			return child;
		},
		sessionStorage: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) }
	});
	const link = startPresenterLink(win, { onState: (s) => shown.push(s) });
	teardown.push(link.close);
	return { win, link, opened, saved, opens: (next: unknown) => (child = next), last: () => shown.at(-1) };
}

describe('닫힌 발표 화면을 다시 연다', () => {
	it.each([true, false])('마지막 상태의 자동 반복 시간과 발표 구성을 복구한다 (끝냄 %s)', async ended => {
		const bus = fakeBus();
		const v = presenter(bus, TOKEN, '?run=short');
		const channel = bus.sent.find(({ name }) => name.endsWith(TOKEN))?.name;
		if (!channel) throw new Error('발표 채널을 열지 않았다');
		const state = { restart: 'live', rev: 1, at: 1, total: 2, time: 0, elapsedMs: 0 };
		bus.inject(channel, { t: 'state', state: { ...state, looping: true, loopSeconds: 2.5, loopPaused: true } });
		if (ended) bus.inject(channel, { t: 'state', state: { ...state, rev: 2 } });
		bus.inject(channel, { t: 'gone', restart: 'live' });
		await run(4000);
		v.link.reopen();
		const url = new URL(v.opened.at(-1) ?? '');
		expect(url.searchParams.get('run')).toBe('short');
		expect(url.searchParams.get('loop')).toBe(ended ? null : '2.5');
	});

	it.each([
		{ at: 1, original: 5, marker: '&shown=1' },
		{ at: 2, original: 6, marker: '' }
	])('발표 순서 $at 에서 다시 열 때 창을 열었던 표시와 무관하게 원본 $original 로 간다', async ({ at, original, marker }) => {
		const bus = fakeBus();
		const s = stage(bus, { hash: `#s=${TOKEN}&at=${original}`, at, sourceStops: [0, 5, 6] });
		const v = presenter(bus, TOKEN + marker);
		await run(1000);
		expect(v.last()?.at).toBe(at);
		s.close();
		await run(4000);
		v.link.reopen();
		expect(v.opened[0]).toMatch(new RegExp('&at=' + original + '$'));
	});

	it.each(['', '&shown=1'])('원본 자리가 없는 옛 화면은 기존 주소 표시 %s 를 따른다', async (marker) => {
		const bus = fakeBus();
		const v = presenter(bus, TOKEN + marker);
		const channel = bus.sent.find(({ name }) => name.endsWith(TOKEN))?.name;
		if (!channel) throw new Error('발표 채널을 열지 않았다');
		bus.inject(channel, { t: 'state', state: { restart: 'old', rev: 1, at: 1, total: 2, time: 0, elapsedMs: 0 } });
		bus.inject(channel, { t: 'gone', restart: 'old' });
		await run(4000);
		v.link.reopen();
		expect(v.opened[0]).toMatch(new RegExp('&at=1' + marker + '$'));
	});

	it('새 토큰과 마지막 자리로 열어 그 창으로 옮기고, 지난 시간을 새 창이 읽을 곳에 적는다', async () => {
		const bus = fakeBus();
		const s = stage(bus, { hash: `#s=${TOKEN}&at=4`, at: 4 });
		const v = presenter(bus);
		await run(1000);
		v.link.reopen();
		// 이어져 있는 동안에는 열지 않는다
		expect(v.opened).toEqual([]);
		s.close();
		await run(4000);
		expect(v.last()).toMatchObject({ connected: false });
		// 창이 막히면 제 토큰에 남는다
		v.link.reopen();
		expect(v.win.location.hash).toBe(`#presenter&s=${TOKEN}`);
		v.opens({ closed: false, focus: vi.fn() });
		v.link.reopen();
		const hash = new URL(v.opened.at(-1) ?? '').hash;
		const token = /^#s=([0-9a-f]{32})&at=4$/.exec(hash)?.[1] ?? '';
		expect(token).not.toBe(TOKEN);
		expect([v.win.location.hash, v.win.name]).toEqual([`#presenter&s=${token}`, `ph-presenter-${token}`]);
		const start = Number(v.saved.get(`ph-clock-${token}`));
		expect(Date.now() - start).toBeGreaterThanOrEqual(4000);
		stage(bus, { hash, at: 4 });
		await run(2000);
		expect(v.last()).toMatchObject({ connected: true, at: 4 });
	});

	it('앞의 발표 화면이 느려졌을 뿐 남아 있어도 다시 연 창과 이어진다', async () => {
		const bus = fakeBus();
		const v = presenter(bus);
		const first = stage(bus, { hash: `#s=${TOKEN}&at=4`, at: 4 });
		await run(1000);
		// 박동 없이 토큰 물음에만 답한다
		first.close();
		const slow = new bus.FakeChannel(`ph-presenter-claim-${TOKEN}`);
		slow.addEventListener('message', (e) => {
			const asked: unknown = e.data;
			if (typeof asked === 'object' && asked !== null && 'restart' in asked) slow.postMessage({ t: 'taken', restart: asked.restart });
		});
		await run(4000);
		v.opens({ closed: false, focus: vi.fn() });
		v.link.reopen();
		stage(bus, { hash: new URL(v.opened.at(-1) ?? '').hash, at: 4 });
		await run(2000);
		expect(v.last()).toMatchObject({ connected: true, at: 4 });
	});
});

describe('다시 여는 단추를 또 누른다', () => {
	it('연 창이 아직 이어지지 않았으면 창을 더 열지 않고 그 창을 앞으로 가져온다. 닫았거나 오래 걸리면 새로 연다', async () => {
		const bus = fakeBus();
		const s = stage(bus, { hash: `#s=${TOKEN}&at=4`, at: 4 });
		const v = presenter(bus);
		await run(1000);
		s.close();
		await run(4000);
		const child = { closed: false, focus: vi.fn() };
		v.opens(child);
		v.link.reopen();
		await run(800);
		v.link.reopen();
		expect(v.opened).toHaveLength(1);
		expect(child.focus).toHaveBeenCalledTimes(1);
		child.closed = true;
		v.link.reopen();
		expect(v.opened).toHaveLength(2);
		v.opens({ closed: false, focus: vi.fn() });
		v.link.reopen();
		await run(11_000);
		v.link.reopen();
		expect(v.opened).toHaveLength(4);
	});
});

describe('주소를 복사해 연 발표 화면이 함께 열려 있다', () => {
	it('원래 화면이 오래 끊겨도 발표자 보기는 복사본으로 옮기지 않고, 돌아온 원래 화면과 잇는다', async () => {
		const bus = fakeBus();
		const first = stage(bus, { hash: `#s=${TOKEN}&at=3`, at: 3 });
		const v = presenter(bus);
		await run(1000);
		const copy = stage(bus, { hash: `#s=${TOKEN}&at=6`, at: 6 });
		await run(1000);
		expect(copy.link.token).not.toBe(TOKEN);
		first.close();
		await run(SEEK_AFTER_MS + 2000);
		const back = stage(bus, { hash: `#s=${TOKEN}&at=3`, at: 3 });
		await run(2000);
		expect(v.last()).toMatchObject({ connected: true, at: 3 });
		v.link.send('next');
		await run(200);
		expect([back.orders, copy.orders]).toEqual([['next'], []]);
	});

	it('원래 화면이 끝내 돌아오지 않으면 남은 복사본과 이어진다', async () => {
		const bus = fakeBus();
		const first = stage(bus, { hash: `#s=${TOKEN}&at=3`, at: 3 });
		const v = presenter(bus);
		await run(1000);
		stage(bus, { hash: `#s=${TOKEN}&at=6`, at: 6 });
		await run(1000);
		first.close();
		await run(SEEK_AFTER_MS + YIELDED_WAIT_MS - 1000);
		expect(v.last()).toMatchObject({ connected: false });
		await run(3000);
		expect(v.last()).toMatchObject({ connected: true, at: 6 });
	});

	it('발표 화면에서 P 를 눌러 이 창의 해시가 바뀌면 그 발표 화면으로 옮긴다', async () => {
		const bus = fakeBus();
		stage(bus, { hash: `#s=${TOKEN}&at=4`, at: 4 });
		const other = stage(bus, { at: 2 });
		const v = presenter(bus);
		await run(1000);
		expect(v.last()).toMatchObject({ connected: true, at: 4 });
		v.win.location.hash = `#presenter&s=${other.link.token}`;
		v.win.fire('hashchange');
		await run(1000);
		expect(v.last()).toMatchObject({ connected: true, at: 2 });
	});
});

describe('목록에서 다시 연 발표 화면', () => {
	it('저장본의 짝을 잃으면 사본과 이어지지 않고 저장본을 다시 열 수 있다', async () => {
		const bus = fakeBus();
		const first = stage(bus, { hash: `#s=${TOKEN}&at=4`, at: 4, query: '?source=saved' });
		const v = presenter(bus, TOKEN, '?source=saved&layout=focus');
		await run(1000);
		first.close();
		const copy = stage(bus, { query: '?copy=' + 'a'.repeat(64) });
		await run(SEEK_AFTER_MS * 2);
		expect(v.last()).toMatchObject({ connected: false });
		v.link.send('next');
		v.link.reopen();
		expect(v.opened[0]).toContain('/present?source=saved&layout=focus#s=');
		expect(copy.orders).toEqual([]);
	});

	it('다른 사본은 지나치고 같은 사본을 다시 열면 배치가 달라도 잇는다', async () => {
		const bus = fakeBus();
		const copy = '?copy=' + 'a'.repeat(64);
		const v = presenter(bus, TOKEN, copy + '&layout=pair');
		stage(bus, { query: '?copy=' + 'b'.repeat(64) });
		stage(bus);
		await run(SEEK_AFTER_MS * 2);
		expect(v.last()).toBeUndefined();
		stage(bus, { query: copy, at: 3 });
		await run(2000);
		expect(v.last()).toMatchObject({ connected: true, at: 3 });
	});

	it('짝을 잃은 발표자 보기가 새 토큰으로 옮겨 잇고, 해시도 고친다', async () => {
		const bus = fakeBus();
		const first = stage(bus, { hash: `#s=${TOKEN}&at=4`, at: 4 });
		const v = presenter(bus);
		await run(200);
		first.close();
		await run(1000);
		const again = stage(bus);
		expect(again.link.token).not.toBe(TOKEN);
		await run(SEEK_AFTER_MS + 1500);
		expect(v.last()).toMatchObject({ connected: true, at: 0 });
		expect(v.win.location.hash).toBe(`#presenter&s=${again.link.token}`);
		v.link.send('next');
		await run(200);
		expect(again.orders).toEqual(['next']);
	});

	it('이어져 있거나 잠깐 끊긴 발표자 보기는 옮기지 않는다', async () => {
		const bus = fakeBus();
		const first = stage(bus, { hash: `#s=${TOKEN}&at=4`, at: 4 });
		const v = presenter(bus);
		await run(200);
		const other = stage(bus);
		await run(SEEK_AFTER_MS * 2);
		expect(v.last()).toMatchObject({ connected: true, at: 4 });
		// 발표 화면을 다시 불러오는 동안
		first.close();
		await run(2000);
		stage(bus, { hash: `#s=${TOKEN}&at=4`, at: 4 });
		await run(SEEK_AFTER_MS * 2);
		expect(v.last()).toMatchObject({ connected: true, at: 4 });
		expect(other.orders).toEqual([]);
	});

	it('다른 덱의 발표 화면과, 이미 발표자 보기가 붙은 발표 화면으로는 옮기지 않는다', async () => {
		const bus = fakeBus();
		const lost = presenter(bus);
		stage(bus, { deck: 'pages' });
		const taken = stage(bus);
		const mine = presenter(bus, taken.link.token);
		await run(SEEK_AFTER_MS * 2);
		expect(mine.last()).toMatchObject({ connected: true });
		expect(lost.last()).toBeUndefined();
	});
});

describe('짝을 찾는 발표자 주소', () => {
	const copy = '?copy=' + 'a'.repeat(64);
	it('노트를 저장해 사본 주소가 바뀌면 다음 물음부터 새 주소의 발표 화면을 찾는다', async () => {
		const bus = fakeBus();
		const v = presenter(bus, TOKEN, copy);
		await run(SEEK_AFTER_MS * 2);
		v.win.history.replaceState(null, '', address(PRESENTER) + v.win.location.hash);
		await run(SEEK_AFTER_MS);
		expect(bus.openCount()).toBe(2);
		stage(bus, { query: copy, at: 3 });
		await run(SEEK_AFTER_MS * 2);
		expect(v.last()).toBeUndefined();
		stage(bus, { at: 5 });
		await run(SEEK_AFTER_MS * 2);
		expect(v.last()).toMatchObject({ connected: true, at: 5 });
	});

	it.each([
		[PRESENTER + '?source=saved', PRESENTER, false],
		[PRESENTER + '?run=short', PRESENTER + '?run=long', false],
		[PRESENTER + '?run=short&order=first', PRESENTER + '?run=short&order=next', false],
		[PRESENTER + '?run=short&source=saved', PRESENTER + '?saved=tag&run=short', true],
		[PRESENTER, PRESENTER + '?layout=focus', true],
		[PRESENTER + '?saved=tag', PRESENTER + '?source=saved', true],
		[PRESENTER + copy, PRESENTER + copy + '&layout=pair#presenter&s=' + TOKEN, true],
		[PRESENTER, PRESENTER + copy, false],
		[PRESENTER + '?source=saved', PRESENTER + copy, false],
		[PRESENTER + copy, PRESENTER + '?copy=' + 'b'.repeat(64), false],
		[PRESENTER + copy, '/w/note' + PRESENTER + copy, false],
		[PRESENTER, '/decks/pages/presenter', false]
	] as const)('%s와 %s', (left, right, same) => {
		expect(seekKey(new URL(address(left))) === seekKey(new URL(address(right)))).toBe(same);
	});
});

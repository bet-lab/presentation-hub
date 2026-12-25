import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBus, hubWindow, type Bus } from './hub-harness.client.ts';
import { startPresenterLink, startStageLink } from './index.ts';
import { SEEK_AFTER_MS } from './seek.client.ts';

// 발표 화면이 닫힌 뒤 다시 잇는 두 길: 발표자 보기가 같은 토큰으로 다시 연다, 목록에서 새로 연 발표 화면을 찾아 그 토큰으로 옮긴다.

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
function stage(bus: Bus, o: { hash?: string; deck?: string; at?: number } = {}) {
	const deck = o.deck ?? 'demo';
	const win = hubWindow(bus, o.hash ?? '', address(`/decks/${deck}/present`));
	const at = o.at ?? 0;
	const orders: string[] = [];
	const link = startStageLink(win, { state: () => ({ at, total: 9, time: 0, elapsedMs: 0 }), onCommand: (c) => orders.push(c.action) }, `/decks/${deck}/presenter`);
	link.publish();
	teardown.push(link.close);
	/** 탭을 닫는다 */
	const close = (): void => {
		win.fire('pagehide');
		link.close();
	};
	return { win, link, orders, close };
}

function presenter(bus: Bus, token = TOKEN) {
	const opened: string[] = [];
	const saved = new Map<string, string>();
	const shown: { at: number; connected: boolean }[] = [];
	const win = Object.assign(hubWindow(bus, `#presenter&s=${token}`, address(PRESENTER)), {
		open: (url: string) => {
			opened.push(url);
			return null;
		},
		sessionStorage: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) }
	});
	const link = startPresenterLink(win, { onState: (s) => shown.push(s) });
	teardown.push(link.close);
	return { win, link, opened, saved, last: () => shown.at(-1) };
}

describe('닫힌 발표 화면을 다시 연다', () => {
	it('같은 토큰과 마지막 자리로 열고, 지난 시간을 새 창이 읽을 곳에 적는다', async () => {
		const bus = fakeBus();
		const s = stage(bus, { hash: `#s=${TOKEN}&at=4`, at: 4 });
		const v = presenter(bus);
		await run(500);
		v.link.reopen();
		// 이어져 있는 동안에는 열지 않는다
		expect(v.opened).toEqual([]);
		s.close();
		await run(4000);
		expect(v.last()).toMatchObject({ connected: false });
		v.link.reopen();
		expect(v.opened).toEqual([`${address('/decks/demo/present')}#s=${TOKEN}&at=4`]);
		const start = Number(v.saved.get(`ph-clock-${TOKEN}`));
		expect(Date.now() - start).toBeGreaterThanOrEqual(4000);
	});
});

describe('목록에서 다시 연 발표 화면', () => {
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

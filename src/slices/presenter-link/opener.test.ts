import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readRole, startPresenterLink, startStageLink } from './index.ts';
import type { LinkWindow } from './opener.client.ts';
import type { OfferEvent } from './port-transport.client.ts';

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

type FakeWindow = {
	opener: LinkWindow['opener'];
	location: { href: string; hash: string };
	history: { replaceState(data: null, unused: string, url: string): void };
	opens: { url: string; name: string; features: string }[];
	blockOpen: boolean;
	open(url: string, name: string, features: string): unknown;
	postMessage(data: unknown, targetOrigin: string, transfer: MessagePort[]): void;
	addEventListener(type: 'message', listener: (e: OfferEvent) => void): void;
	removeEventListener(type: 'message', listener: (e: OfferEvent) => void): void;
};

// 가짜 창: postMessage 가 받는 창 쪽에 { data, ports } 로 도착한다.
// replaceState 에 넘긴 주소는 브라우저처럼 문서의 기준 주소(<base> 가 있으면 그것)로 푼다.
function fakeWindow(hash = '', page = 'file:///deck/index.html', base = page): FakeWindow {
	const listeners = new Set<(e: OfferEvent) => void>();
	const win: FakeWindow = {
		opener: null,
		location: { href: `${page}${hash}`, hash },
		history: {
			replaceState: (_data, _unused, url) => {
				const resolved = new URL(url, base);
				win.location.hash = resolved.hash;
				win.location.href = resolved.href;
			}
		},
		opens: [],
		blockOpen: false,
		open: (url, name, features) => {
			win.opens.push({ url, name, features });
			return win.blockOpen ? null : {};
		},
		postMessage: (data, _targetOrigin, transfer) => {
			queueMicrotask(() => {
				for (const l of listeners) l({ data, ports: transfer });
			});
		},
		addEventListener: (_type, l) => {
			listeners.add(l);
		},
		removeEventListener: (_type, l) => {
			listeners.delete(l);
		}
	};
	return win;
}

// 실제 MessagePort 전달은 가짜 시계와 무관하게 비동기다. 타이머를 0ms 만큼 돌려 대기 중인 일을 끝낸다.
const settle = async (): Promise<void> => {
	for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(0);
};

let teardown: Array<() => void> = [];
beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	for (const f of teardown) f();
	teardown = [];
	vi.useRealTimers();
});

const source = (at = 0) => ({
	state: () => ({ at, total: 5, time: 0, elapsedMs: 0 }),
	onCommand: () => {}
});

describe('발표자 보기 열기', () => {
	it('openPresenter 를 두 번 불러도 window.open 의 이름이 같다(ph-presenter-<토큰>)', () => {
		const win = fakeWindow();
		const link = startStageLink(win, source());
		teardown.push(link.close);
		expect(link.openPresenter()).toBe('opened');
		expect(link.openPresenter()).toBe('opened');
		expect(win.opens).toHaveLength(2);
		expect(win.opens[0]?.name).toBe(`ph-presenter-${link.token}`);
		expect(win.opens[1]?.name).toBe(win.opens[0]?.name);
		expect(win.opens[0]?.url).toBe(`file:///deck/index.html#presenter&s=${link.token}`);
	});

	it('발표자 보기는 탭이 아니라 별도 창(popup)으로, 크기를 정해 연다', () => {
		const win = fakeWindow();
		const link = startStageLink(win, source());
		teardown.push(link.close);
		link.openPresenter();
		const features = win.opens[0]?.features ?? '';
		expect(features.split(',')).toContain('popup');
		expect(features).toMatch(/(^|,)width=\d+(,|$)/);
		expect(features).toMatch(/(^|,)height=\d+(,|$)/);
	});

	it('주소에 이미 해시가 있어도 발표자 보기 주소는 해시만 바뀐다', () => {
		const win = fakeWindow(`#s=${TOKEN}&at=2`);
		const link = startStageLink(win, source());
		teardown.push(link.close);
		link.openPresenter();
		expect(win.opens[0]?.url).toBe(`file:///deck/index.html#presenter&s=${TOKEN}`);
	});

	it('window.open 이 null 을 주면 blocked 를 돌려준다', () => {
		const win = fakeWindow();
		win.blockOpen = true;
		const link = startStageLink(win, source());
		teardown.push(link.close);
		expect(link.openPresenter()).toBe('blocked');
	});
});

describe('isOpenKey', () => {
	let stage: ReturnType<typeof startStageLink>;
	beforeEach(() => {
		stage = startStageLink(fakeWindow(), source());
	});
	afterEach(() => stage.close());

	it('code 가 KeyP 면 key 가 ㅔ 여도 참이다', () => {
		expect(stage.isOpenKey(new KeyboardEvent('keydown', { code: 'KeyP', key: 'ㅔ' }))).toBe(true);
		expect(stage.isOpenKey(new KeyboardEvent('keydown', { code: 'KeyP', key: 'p' }))).toBe(true);
	});

	it('다른 자판은 거짓이다', () => {
		expect(stage.isOpenKey(new KeyboardEvent('keydown', { code: 'KeyX', key: 'p' }))).toBe(false);
	});

	it('⌘·Ctrl·Alt 와 함께면 거짓이고, 한글 조합 중(isComposing)에도 거짓이다', () => {
		for (const mod of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { isComposing: true }]) {
			expect(stage.isOpenKey(new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', ...mod })), JSON.stringify(mod)).toBe(
				false
			);
		}
	});
});

describe('발표 화면의 시작', () => {
	it('해시가 없으면 새 토큰과 initialAt null 이고, publish 가 해시에 자리를 적는다', () => {
		const win = fakeWindow();
		const link = startStageLink(win, source(3));
		teardown.push(link.close);
		expect(link.token).toMatch(/^[0-9a-f]{32}$/);
		expect(link.initialAt).toBeNull();
		link.publish();
		expect(win.location.hash).toBe(`#s=${link.token}&at=3`);
	});

	it('#s=<토큰>&at=2 로 열린 창에서 startStageLink 의 initialAt 이 2 이고, 첫 publish 전에는 발표자 보기가 상태를 받지 않는다', async () => {
		const stage = fakeWindow(`#s=${TOKEN}&at=2`);
		const link = startStageLink(stage, source(2));
		teardown.push(link.close);
		expect(link.initialAt).toBe(2);
		expect(link.token).toBe(TOKEN);

		const presenter = fakeWindow(`#presenter&s=${TOKEN}`);
		presenter.opener = stage;
		const states: unknown[] = [];
		const p = startPresenterLink(presenter, { onState: (s) => states.push(s) });
		teardown.push(p.close);
		await vi.advanceTimersByTimeAsync(3500);
		await settle();
		expect(states).toEqual([]);

		link.publish();
		await vi.advanceTimersByTimeAsync(1500);
		await settle();
		expect(states.length).toBeGreaterThan(0);
		expect(states.at(-1)).toEqual({ at: 2, total: 5, time: 0, elapsedMs: 0, connected: true });
	});

	it('remember 는 해시에 토큰과 지금 자리를 적지만, 첫 publish 전에는 발표자 보기에 상태를 보내지 않는다', async () => {
		let at = 0;
		const stage = fakeWindow();
		const link = startStageLink(stage, { state: () => ({ at, total: 5, time: 0, elapsedMs: 0 }), onCommand: () => {} });
		teardown.push(link.close);
		at = 1;
		link.remember();
		expect(stage.location.hash).toBe(`#s=${link.token}&at=1`);

		const presenter = fakeWindow(`#presenter&s=${link.token}`);
		presenter.opener = stage;
		const states: unknown[] = [];
		const p = startPresenterLink(presenter, { onState: (s) => states.push(s) });
		teardown.push(p.close);
		at = 2;
		link.remember();
		expect(stage.location.hash).toBe(`#s=${link.token}&at=2`);
		await vi.advanceTimersByTimeAsync(3500);
		await settle();
		expect(states).toEqual([]);

		link.publish();
		await vi.advanceTimersByTimeAsync(1500);
		await settle();
		expect(states.at(-1)).toEqual({ at: 2, total: 5, time: 0, elapsedMs: 0, connected: true });
	});

	it('openPresenter 는 첫 publish 전에도 해시에 토큰과 지금 자리를 적어, 다시 불러온 문서가 같은 세션과 자리로 선다', () => {
		const win = fakeWindow();
		const link = startStageLink(win, source(1));
		teardown.push(link.close);
		link.openPresenter();
		expect(win.location.hash).toBe(`#s=${link.token}&at=1`);

		const again = startStageLink(fakeWindow(win.location.hash), source(1));
		teardown.push(again.close);
		expect(again.token).toBe(link.token);
		expect(again.initialAt).toBe(1);
	});

	it('덱 밖의 자리(at ≥ total)는 해시에 적지 않고, 앞에 적은 자리를 그대로 둔다(remember, openPresenter, publish)', () => {
		let at = 1;
		const win = fakeWindow();
		const link = startStageLink(win, { state: () => ({ at, total: 3, time: 0, elapsedMs: 0 }), onCommand: () => {} });
		teardown.push(link.close);
		link.remember();
		const kept = `#s=${link.token}&at=1`;
		expect(win.location.hash).toBe(kept);
		at = 3;
		link.remember();
		expect(win.location.hash).toBe(kept);
		link.openPresenter();
		expect(win.location.hash).toBe(kept);
		link.publish();
		expect(win.location.hash).toBe(kept);
		// 덱 안으로 돌아오면 다시 적는다
		at = 2;
		link.remember();
		expect(win.location.hash).toBe(`#s=${link.token}&at=2`);
	});

	it('<base> 가 있는 문서에서 remember() 뒤에도 경로가 그대로다', () => {
		const page = 'https://hub.test/decks/demo/present';
		const win = fakeWindow('', page, 'https://hub.test/g/gen-1/');
		const link = startStageLink(win, source(2));
		teardown.push(link.close);
		link.remember();
		expect(win.location.href).toBe(`${page}#s=${link.token}&at=2`);
		link.publish();
		expect(win.location.href).toBe(`${page}#s=${link.token}&at=2`);
	});

	it('#s=<맞는 토큰> 에 at 이 없으면 토큰을 지키고 자리 0 에서 연다', () => {
		const win = fakeWindow(`#s=${TOKEN}`);
		const link = startStageLink(win, source(0));
		teardown.push(link.close);
		expect(link.token).toBe(TOKEN);
		expect(link.initialAt).toBe(0);
	});

	it('발표자 보기가 아닌 해시로는 발표자 연결이 아무것도 하지 않는다', async () => {
		const stage = fakeWindow();
		const link = startStageLink(stage, source());
		teardown.push(link.close);
		const win = fakeWindow(`#s=${TOKEN}&at=1`);
		win.opener = stage;
		const states: unknown[] = [];
		const p = startPresenterLink(win, { onState: (s) => states.push(s) });
		p.send('next');
		await vi.advanceTimersByTimeAsync(2000);
		expect(states).toEqual([]);
		p.close();
	});
});

describe('readRole', () => {
	it('#presenter&s=<토큰> 에서 presenter, 그 밖에는 stage 다', () => {
		expect(readRole(`#presenter&s=${TOKEN}`)).toBe('presenter');
		expect(readRole(`#s=${TOKEN}&at=1`)).toBe('stage');
		expect(readRole('')).toBe('stage');
		expect(readRole('#presenter')).toBe('stage');
		expect(readRole('#presenter&s=bad')).toBe('stage');
	});
});

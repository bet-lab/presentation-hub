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
	addEventListener: LinkWindow['addEventListener'];
	removeEventListener: LinkWindow['removeEventListener'];
	/** 사람이 주소 창에서 해시를 고친 것처럼 해시를 바꾸고 hashchange 를 일으킨다 */
	editHash(hash: string): void;
	/** 창이 닫힐 때까지 남는 저장소. 다시 불러온 문서에도 같은 것을 넘긴다 */
	sessionStorage?: LinkWindow['sessionStorage'];
};

// 가짜 창: postMessage 가 받는 창 쪽에 { data, ports } 로 도착한다.
// replaceState 에 넘긴 주소는 브라우저처럼 문서의 기준 주소(<base> 가 있으면 그것)로 푼다.
function fakeWindow(hash = '', page = 'file:///deck/index.html', base = page): FakeWindow {
	const byType = new Map<string, Set<(e: OfferEvent) => void>>();
	const listenersOf = (type: string): Set<(e: OfferEvent) => void> => {
		const found = byType.get(type);
		if (found !== undefined) return found;
		const made = new Set<(e: OfferEvent) => void>();
		byType.set(type, made);
		return made;
	};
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
				for (const l of listenersOf('message')) l({ data, ports: transfer });
			});
		},
		addEventListener: (type: string, l: (e: OfferEvent) => void) => {
			listenersOf(type).add(l);
		},
		removeEventListener: (type: string, l: (e: OfferEvent) => void) => {
			listenersOf(type).delete(l);
		},
		editHash: (next) => {
			win.location.hash = next;
			win.location.href = `${page}${next}`;
			for (const l of listenersOf('hashchange')) l({ data: null, ports: [] });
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
	it('구운 파일의 발표자 주소에 자동 반복을 남기지 않아 종료 후 다시 열어도 반복하지 않는다', () => {
		const win = fakeWindow('', 'file:///deck/index.html?loop=5&mode=show');
		const link = startStageLink(win, source());
		teardown.push(link.close);
		link.openPresenter();
		expect(win.opens[0]?.url).toBe(`file:///deck/index.html?mode=show#presenter&s=${link.token}`);
		expect(new URL(win.location.href).searchParams.get('loop')).toBe('5');
	});

	it('처음 연 두 창은 확인한 태그만 소진하고 저장본 선택과 세션·자리·나머지 주소를 지킨다', () => {
		const base = 'https://hub.test/w/test/decks/talk/';
		const first = '?view=talk&saved=' + 'a'.repeat(64);
		const later = '?view=talk&source=saved';
		const stageHash = '#s=' + TOKEN + '&at=2';
		const presenterHash = '#presenter&s=' + TOKEN;
		const stage = fakeWindow(stageHash, base + 'present' + first);
		const presenter = fakeWindow(presenterHash, base + 'presenter' + first);
		const link = startStageLink(stage, source(2), '/w/test/decks/talk/presenter?source=saved');
		const desk = startPresenterLink(presenter, { onState() {} });
		teardown.push(link.close, desk.close);
		expect(stage.location.href).toBe(base + 'present' + later + stageHash);
		expect(presenter.location.href).toBe(base + 'presenter' + later + presenterHash);
		expect(link.initialAt).toBe(2);
		expect(link.token).toBe(TOKEN);
	});

	it.each(['', '?copy=' + 'b'.repeat(64), '?source=saved'])('이미 열린 저장본과 일반 발표·사본의 조건은 건드리지 않는다 (%s)', (query) => {
		const base = 'https://hub.test/decks/talk/';
		const stage = fakeWindow('#s=' + TOKEN + '&at=0', base + 'present' + query);
		const presenter = fakeWindow('#presenter&s=' + TOKEN, base + 'presenter' + query);
		const link = startStageLink(stage, source(), '/decks/talk/presenter' + query);
		const desk = startPresenterLink(presenter, { onState() {} });
		teardown.push(link.close, desk.close);
		expect(new URL(stage.location.href).search).toBe(query);
		expect(new URL(presenter.location.href).search).toBe(query);
	});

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

describe('여러 화면에서 발표자 보기 열기', () => {
	const primary = { availLeft: 0, availTop: 24, availWidth: 1920, availHeight: 1040, isPrimary: true, isInternal: false };
	const builtIn = { ...primary, availLeft: -1440, availWidth: 1440, availHeight: 900, isPrimary: false, isInternal: true };
	const upper = { ...primary, availTop: -720, availWidth: 1024, availHeight: 720, isPrimary: false };
	const screens = [upper, primary, builtIn];
	const child = () => ({
		closed: false, outerWidth: 1120, outerHeight: 800,
		moveTo: vi.fn(), resizeTo: vi.fn(), focus: vi.fn(), location: { href: 'about:blank', replace: vi.fn() }
	});
	const stage = (presenter: string | null = null) => {
		const popup = child();
		const open = vi.fn<(url: string, name: string, features: string) => typeof popup | null>(() => popup);
		const getScreenDetails = vi.fn(async () => ({ currentScreen: { ...primary }, screens }));
		const win = Object.assign(fakeWindow('', presenter ? 'https://hub.test/decks/demo/present' : undefined), {
			screen: { isExtended: true }, open, getScreenDetails
		});
		const link = startStageLink(win, source(2), presenter);
		teardown.push(link.close);
		return { win, link, popup, open, getScreenDetails };
	};

	it('권한을 물은 입력에서 바로 빈 창을 연다. 답을 기다리는 동안 연타해도 한 번만 옮기고 그 뒤에 노트를 연다', async () => {
		const { link, open, popup, getScreenDetails } = stage();
		const prompt = Promise.withResolvers<Awaited<ReturnType<typeof getScreenDetails>>>();
		getScreenDetails.mockReturnValue(prompt.promise);
		link.publish();
		expect(getScreenDetails).not.toHaveBeenCalled();
		expect(link.openPresenter()).toBe('opened');
		expect(getScreenDetails).toHaveBeenCalledBefore(open);
		expect(open).toHaveBeenCalledWith('', `ph-presenter-${link.token}`, 'popup,width=1100,height=760');
		expect(link.openPresenter()).toBe('opened');
		expect(getScreenDetails).toHaveBeenCalledTimes(1);
		expect(open).toHaveBeenCalledTimes(1);
		expect(popup.location.replace).not.toHaveBeenCalled();
		prompt.resolve({ currentScreen: upper, screens });
		await settle();
		expect(popup.moveTo).toHaveBeenCalledWith(-1280, 74);
		expect(popup.moveTo).toHaveBeenCalledBefore(popup.location.replace);
		expect(popup.location.replace).toHaveBeenCalledWith(`file:///deck/index.html#presenter&s=${link.token}`);
	});

	it('슬라이드를 내장 화면으로 옮긴 뒤 다시 누르면 같은 발표자 창을 주 화면으로 옮긴다', async () => {
		const { link, open, popup, getScreenDetails } = stage('/decks/demo/presenter');
		link.openPresenter();
		await settle();
		expect(popup.moveTo).toHaveBeenCalledWith(-1280, 74);
		expect(popup.location.replace).toHaveBeenCalledWith(`/decks/demo/presenter#presenter&s=${link.token}`);
		popup.location.href = `https://hub.test/decks/demo/presenter?layout=focus#presenter&s=${link.token}`;
		getScreenDetails.mockResolvedValue({ currentScreen: { ...builtIn }, screens });
		link.openPresenter();
		await settle();
		expect(open.mock.calls[1]?.[1]).toBe(open.mock.calls[0]?.[1]);
		expect(popup.moveTo).toHaveBeenLastCalledWith(400, 144);
		expect(popup.location.replace).toHaveBeenCalledTimes(1);
		expect(popup.focus).toHaveBeenCalledTimes(2);
	});

	it.each(['단일', '확장', '권한 거절'])('%s 화면에서 노트 저장으로 사본 주소가 바뀌어도 같은 세션의 창을 다시 싣지 않는다', async (mode) => {
		const { win, link, popup, open, getScreenDetails } = stage('/decks/demo/presenter?copy=' + 'a'.repeat(64));
		win.screen.isExtended = mode !== '단일';
		if (mode === '권한 거절') getScreenDetails.mockRejectedValue(new DOMException('거절', 'NotAllowedError'));
		popup.location.href = `https://hub.test/decks/demo/presenter#presenter&s=${link.token}`;
		expect(link.openPresenter()).toBe('opened');
		await settle();
		expect(open.mock.calls[0]?.[0]).toBe('');
		expect(popup.location.replace).not.toHaveBeenCalled();
		expect(popup.focus).toHaveBeenCalledOnce();
		expect(popup.moveTo).toHaveBeenCalledTimes(mode === '확장' ? 1 : 0);
	});

	it('창 이름이 같아도 다른 경로, 출처, 세션, 역할이거나 주소를 읽을 수 없으면 발표자 주소를 연다', async () => {
		const { link, popup } = stage('/decks/demo/presenter');
		const target = `/decks/demo/presenter#presenter&s=${link.token}`;
		for (const href of [
			'https://hub.test/w/other' + target,
			'https://other.test' + target,
			`https://hub.test/decks/demo/presenter#presenter&s=${TOKEN}`,
			`https://hub.test/decks/demo/presenter#s=${link.token}&at=0`
		]) {
			popup.location.href = href;
			link.openPresenter();
			await settle();
			expect(popup.location.replace).toHaveBeenCalledWith(target);
			popup.location.replace.mockClear();
		}
		Object.defineProperty(popup.location, 'href', { get() { throw new DOMException('다른 출처', 'SecurityError'); } });
		link.openPresenter();
		await settle();
		expect(popup.location.replace).toHaveBeenCalledWith(target);
	});

	it('위에 있는 작은 화면만 남으면 그 작업 영역에 창 테두리까지 맞춘다', async () => {
		const { link, popup, getScreenDetails } = stage();
		getScreenDetails.mockResolvedValue({ currentScreen: { ...primary }, screens: [primary, upper] });
		link.openPresenter();
		await settle();
		expect(popup.resizeTo).toHaveBeenCalledWith(1024, 720);
		expect(popup.moveTo).toHaveBeenCalledWith(0, -720);
	});

	it('화면이 하나면 권한을 묻지 않고 바로 연다', () => {
		const { win, link, open, getScreenDetails } = stage();
		win.screen.isExtended = false;
		link.openPresenter();
		expect(getScreenDetails).not.toHaveBeenCalled();
		expect(open.mock.calls[0]?.[0]).toBe(`file:///deck/index.html#presenter&s=${link.token}`);
	});

	it('권한 거절, 화면 분리, 이동 실패 때도 원래 주소로 연다', async () => {
		const { link, popup, getScreenDetails } = stage();
		getScreenDetails.mockRejectedValueOnce(new DOMException('거절', 'NotAllowedError'));
		getScreenDetails.mockResolvedValueOnce({ currentScreen: primary, screens: [primary] });
		popup.moveTo.mockImplementation(() => { throw new DOMException('이동 거절', 'SecurityError'); });
		for (let i = 1; i <= 3; i++) {
			expect(link.openPresenter()).toBe('opened');
			await settle();
			expect(popup.location.replace).toHaveBeenCalledTimes(i);
			expect(popup.location.replace).toHaveBeenLastCalledWith(`file:///deck/index.html#presenter&s=${link.token}`);
		}
		expect(popup.moveTo).toHaveBeenCalledTimes(1);
	});

	it('차단은 즉시 알린다. 권한 응답 전에 닫은 창과 그 뒤에 연 창을 구분한다', async () => {
		const { link, open, popup, getScreenDetails } = stage();
		open.mockReturnValueOnce(null);
		getScreenDetails.mockRejectedValueOnce(new DOMException('거절', 'NotAllowedError'));
		expect(link.openPresenter()).toBe('blocked');
		expect(link.openPresenter()).toBe('opened');
		popup.closed = true;
		const next = child();
		open.mockReturnValueOnce(next);
		expect(link.openPresenter()).toBe('opened');
		await settle();
		expect(popup.location.replace).not.toHaveBeenCalled();
		expect(next.moveTo).toHaveBeenCalledTimes(1);
		expect(next.location.replace).toHaveBeenCalledTimes(1);
	});

	it('발표를 닫은 뒤에 온 응답으로는 창을 옮기거나 노트를 열지 않는다', async () => {
		const { link, popup } = stage();
		link.openPresenter();
		link.close();
		await settle();
		expect(popup.moveTo).not.toHaveBeenCalled();
		expect(popup.location.replace).not.toHaveBeenCalled();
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

describe('발표 시계의 시작', () => {
	/** 창마다 따로인 저장소. 적힌 값을 시험이 들여다본다 */
	const storage = () => {
		const kept = new Map<string, string>();
		return {
			kept,
			getItem: (key: string) => kept.get(key) ?? null,
			setItem: (key: string, value: string) => {
				kept.set(key, value);
			}
		};
	};
	/** 발표 화면처럼 시계를 재고 알린다. depart 가 처음 넘긴 때다 */
	const open = (store: LinkWindow['sessionStorage'], hash = '') => {
		const win = fakeWindow(hash);
		win.sessionStorage = store;
		let from: number | null = null;
		const link = startStageLink(win, {
			state: () => ({ at: 0, total: 5, time: 0, ...(from === null ? { clockWaiting: true as const, elapsedMs: 0 } : { elapsedMs: Date.now() - from }) }),
			onCommand: (order) => {
				if (order.action === 'resetClock') from = Date.now();
			}
		});
		if (link.initialElapsedMs !== null) from = Date.now() - link.initialElapsedMs;
		teardown.push(link.close);
		return {
			win,
			link,
			depart: () => {
				from = Date.now();
				link.publish();
			}
		};
	};

	it('새 발표는 재지 않은 채로 시작하고, 재기 시작한 뒤 다시 불러온 문서는 그동안 흐른 시간을 이어 받는다', () => {
		const store = storage();
		const first = open(store);
		expect(first.link.initialElapsedMs).toBeNull();
		first.link.publish();
		vi.advanceTimersByTime(30_000);
		expect(open(store, first.win.location.hash).link.initialElapsedMs).toBeNull();
		first.depart();
		vi.advanceTimersByTime(754_000);
		const again = open(store, first.win.location.hash);
		expect(again.link.token).toBe(first.link.token);
		expect(again.link.initialElapsedMs).toBe(754_000);
		// 두 번 다시 불러와도 처음 연 때부터 센다
		again.link.publish();
		vi.advanceTimersByTime(6_000);
		expect(open(store, again.win.location.hash).link.initialElapsedMs).toBe(760_000);
	});

	it('다시 재기를 받은 뒤에 다시 불러오면 다시 잰 때부터 센다', async () => {
		const store = storage();
		const { win, link, depart } = open(store);
		depart();
		const presenter = fakeWindow(`#presenter&s=${link.token}`);
		presenter.opener = win;
		const states: unknown[] = [];
		const p = startPresenterLink(presenter, { onState: (s) => states.push(s) });
		teardown.push(p.close);
		await vi.advanceTimersByTimeAsync(60_000);
		await settle();
		expect(states.length).toBeGreaterThan(0);
		p.send('next');
		await settle();
		expect(open(store, win.location.hash).link.initialElapsedMs).toBe(60_000);
		p.send('resetClock');
		await settle();
		vi.advanceTimersByTime(2_500);
		expect(open(store, win.location.hash).link.initialElapsedMs).toBe(2_500);
	});

	it('다른 발표의 시작은 쓰지 않고, 재지 않은 문서는 아무것도 적지 않는다', () => {
		const store = storage();
		const { link, depart } = open(store);
		link.openPresenter();
		link.publish();
		expect([...store.kept]).toEqual([]);
		depart();
		expect(store.kept.size).toBe(1);
		vi.advanceTimersByTime(9_000);
		expect(open(store, `#s=${TOKEN}&at=0`).link.initialElapsedMs).toBeNull();
		expect(open(store).link.initialElapsedMs).toBeNull();
	});

	it.each(['', 'abc', '-5', '1e3', '12.5', '99999999999999'])('적힌 값이 %j 처럼 지난 때가 아니면 재지 않은 것으로 연다', (raw) => {
		const store = storage();
		const first = open(store);
		first.depart();
		for (const key of store.kept.keys()) store.kept.set(key, raw);
		expect(open(store, first.win.location.hash).link.initialElapsedMs).toBeNull();
	});

	it('저장소가 없거나 막혀 있어도 발표는 이어진다', () => {
		const refused = {
			getItem: () => {
				throw new DOMException('막힘', 'SecurityError');
			},
			setItem: () => {
				throw new DOMException('가득 참', 'QuotaExceededError');
			}
		};
		for (const store of [undefined, refused]) {
			const { win, link, depart } = open(store);
			expect(link.initialElapsedMs).toBeNull();
			depart();
			expect(win.location.hash).toBe(`#s=${link.token}&at=0`);
		}
		// 저장소를 막은 브라우저는 창의 칸을 읽는 것부터 던진다
		const win = fakeWindow();
		Object.defineProperty(win, 'sessionStorage', {
			get: () => {
				throw new DOMException('막힘', 'SecurityError');
			}
		});
		const link = startStageLink(win, source());
		teardown.push(link.close);
		link.publish();
		expect([link.initialElapsedMs, win.location.hash]).toEqual([null, `#s=${link.token}&at=0`]);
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

	it('발표자 보기 주소를 따로 받은 문서(허브의 발표 문서)는 해시가 발표자 보기를 가리켜도 발표 화면으로 서고, 해시를 새 토큰으로 다시 적는다', () => {
		const win = fakeWindow(`#presenter&s=${TOKEN}`, 'https://hub.test/decks/demo/present');
		const replace = vi.fn();
		win.open = () => ({ closed: false, location: { href: 'about:blank', replace }, focus: vi.fn() });
		const link = startStageLink(win, source(2), '/decks/demo/presenter');
		teardown.push(link.close);
		expect(link.initialAt).toBeNull();
		expect(link.token).not.toBe(TOKEN);
		link.publish();
		expect(win.location.hash).toBe(`#s=${link.token}&at=2`);
		expect(link.openPresenter()).toBe('opened');
		expect(replace).toHaveBeenCalledWith(`/decks/demo/presenter#presenter&s=${link.token}`);
	});

	it('발표자 보기 주소가 없는 문서(구운 파일)는 해시가 발표자 보기를 가리키면 발표 화면 쪽이 아무것도 하지 않는다', () => {
		const win = fakeWindow(`#presenter&s=${TOKEN}`);
		const link = startStageLink(win, source(2));
		teardown.push(link.close);
		link.publish();
		link.remember();
		expect(win.location.hash).toBe(`#presenter&s=${TOKEN}`);
		expect(link.openPresenter()).toBe('blocked');
		expect(win.opens).toEqual([]);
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

describe('열린 발표 탭에서 주소의 자리를 고치기', () => {
	// 받은 명령대로 자리를 옮기는 발표 화면. 덱 밖의 자리로는 가지 않는다
	const moving = (total = 5) => {
		let at = 0;
		const orders: { action: string; at?: number }[] = [];
		return {
			orders,
			source: {
				state: () => ({ at, total, time: 0, elapsedMs: 0 }),
				onCommand: (c: { action: 'next' | 'prev' | 'goto' | 'resetClock'; at?: number }) => {
					orders.push(c);
					if (c.action === 'goto' && c.at !== undefined && c.at < total) at = c.at;
				}
			}
		};
	};

	it('해시의 at 을 고치면 그 자리로 가는 명령을 내고, 해시에 이 세션의 토큰과 간 자리를 적는다', () => {
		const win = fakeWindow(`#s=${TOKEN}&at=1`);
		const { orders, source: src } = moving();
		const link = startStageLink(win, src);
		teardown.push(link.close);
		link.publish();
		win.editHash(`#s=${TOKEN}&at=3`);
		expect(orders).toEqual([{ action: 'goto', at: 3 }]);
		expect(win.location.hash).toBe(`#s=${TOKEN}&at=3`);
	});

	it('고친 해시가 덱 밖의 자리면 가지 않고, 해시를 지금 자리로 되돌린다', () => {
		const win = fakeWindow(`#s=${TOKEN}&at=2`);
		const { source: src } = moving();
		const link = startStageLink(win, src);
		teardown.push(link.close);
		src.onCommand({ action: 'goto', at: 2 });
		link.publish();
		win.editHash(`#s=${TOKEN}&at=40`);
		expect(win.location.hash).toBe(`#s=${TOKEN}&at=2`);
	});

	it('해시를 지우거나 발표 화면이 아닌 해시로 고치면 움직이지 않고 지금 자리를 다시 적는다', () => {
		const win = fakeWindow(`#s=${TOKEN}&at=1`);
		const { orders, source: src } = moving();
		const link = startStageLink(win, src);
		teardown.push(link.close);
		src.onCommand({ action: 'goto', at: 1 });
		orders.length = 0;
		link.publish();
		win.editHash('');
		expect(win.location.hash).toBe(`#s=${TOKEN}&at=1`);
		win.editHash(`#presenter&s=${TOKEN}`);
		expect(win.location.hash).toBe(`#s=${TOKEN}&at=1`);
		expect(orders).toEqual([]);
	});

	it('다른 세션의 토큰으로 고치면 가지 않고, 이 세션의 토큰과 지금 자리를 다시 적는다', () => {
		const win = fakeWindow(`#s=${TOKEN}&at=1`);
		const { orders, source: src } = moving();
		const link = startStageLink(win, src);
		teardown.push(link.close);
		src.onCommand({ action: 'goto', at: 1 });
		orders.length = 0;
		link.publish();
		win.editHash('#s=00000000000000000000000000000001&at=2');
		expect(orders).toEqual([]);
		expect(win.location.hash).toBe(`#s=${TOKEN}&at=1`);
	});

	it('발표 화면을 닫은 뒤에는 해시를 고쳐도 아무것도 하지 않는다', () => {
		const win = fakeWindow(`#s=${TOKEN}&at=0`);
		const { orders, source: src } = moving();
		const link = startStageLink(win, src);
		link.publish();
		link.close();
		win.editHash(`#s=${TOKEN}&at=2`);
		expect(orders).toEqual([]);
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

it.each([['1', 1], ['2', 1], ['3', 1], ['4', 1], ['5', 2], ['6', 2], ['2&shown=1', 2]])(
	'원본과 발표용 주소의 멈춤 번호를 구별한다 (%s)', (address, expected) => {
		const stage = fakeWindow(`#s=${TOKEN}&at=${address}`);
		const link = startStageLink(stage, { ...source(expected), sourceStops: [0, 4, 5] });
		teardown.push(link.close);
		expect(link.initialAt).toBe(expected);
		link.publish();
		expect(stage.location.hash).toBe(`#s=${TOKEN}&at=${[0, 4, 5][expected]}`);
	}
);

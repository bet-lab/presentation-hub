import { afterEach, describe, expect, it } from 'vitest';
import type { Motion, Motions } from './animations.client.ts';
import {
	FLOW,
	GEN,
	PLAN,
	WAITING,
	abs,
	deckBoot,
	deckMessage,
	deferred,
	errorBoot,
	fakePlayback,
	fakeScene,
	flush,
	isUpdate,
	key,
	lastInput,
	passFrames,
	start,
	stops,
	themeLinks,
	themeRoot,
	type Harness
} from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';
import { WARM_UP_REST_MS } from './warm-up.client.ts';

// 발표·캡처 문서의 행동. 부모 창의 메시지를 기다리지 않고 부트 값의 덱으로 시작한다. 발표 문서는 해시의 자리에서 열고 정지 자리에
// 닿을 때마다 해시에 자리를 적게 하며 문서의 키를 듣는다. 캡처 문서는 캡처 창구로만 움직인다. embed 문서는 그대로다.

/** 문서에 키 사건을 낸다. 막았는지(preventDefault)를 돌려준다 */
const press = (type: 'keydown' | 'keyup', init: KeyboardEventInit, target: EventTarget = document): boolean => {
	const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
	target.dispatchEvent(event);
	return event.defaultPrevented;
};
/** 키를 한 번 눌렀다 뗀다 */
const tap = (code: string): void => {
	press('keydown', { code, key: code });
	press('keyup', { code, key: code });
};

/** 발표 문서를 해시의 자리 at 에서 시작해 그 자리에 닿게 한다 */
async function presenting(at: number | null, o: Parameters<typeof start>[0] = {}): Promise<Harness> {
	const h = start({ boot: deckBoot('present'), ...o });
	h.begin(at);
	await flush();
	return h;
}

const modes = (h: Harness): unknown[] => [...h.mounts, ...h.updates].filter(isUpdate).map((u) => u.input.mode);

afterEach(() => {
	document.body.replaceChildren();
});

describe('발표 문서: 시작', () => {
	it('부모 창의 메시지 없이 부트 값의 덱을 펴서 해시의 자리에서 열고, 부모 창에 답하지 않는다', async () => {
		const h = await presenting(2);
		expect(h.expandCalls).toHaveLength(1);
		expect(h.playback.starts).toEqual([{ at: 2, now: 0 }]);
		expect(themeRoot(h.root).textContent).toBe('b:둘');
		expect(lastInput(h, 'b')).toMatchObject({ progress: 1, time: 2.25, phase: 'active' });
		expect(h.deck.stops()).toBe(3);
		await expect(h.deck.ready()).resolves.toBeUndefined();
		expect(h.replies).toEqual([]);
	});

	it('해시가 없으면 첫 자리에서 열고, 덱 밖의 자리도 첫 자리에서 연다', async () => {
		const none = await presenting(null);
		expect(none.playback.starts).toEqual([{ at: 0, now: 0 }]);
		expect(themeRoot(none.root).textContent).toBe('a:하나');
		none.close();
		const outside = await presenting(9);
		expect(outside.playback.starts).toEqual([{ at: 0, now: 0 }]);
		expect(outside.remembered).toEqual([0, 0]);
	});

	it('시작할 때 한 번, 그리고 그 자리의 그림이 나올 때와 닿을 때마다 해시에 자리를 적게 한다', async () => {
		const h = start({ boot: deckBoot('present'), heldFrames: true });
		h.begin(1);
		// 닿기 전에 한 번 적는다(해시가 없던 주소에 토큰과 자리가 달린다)
		expect(h.remembered).toEqual([1]);
		await passFrames(h);
		expect(h.remembered).toEqual([1, 1]);
		tap('End');
		await flush();
		// 그 자리의 그림이 나오면 적고, 닿으면 다시 적는다
		expect(h.remembered).toEqual([1, 1, 2]);
		await passFrames(h);
		expect(h.remembered).toEqual([1, 1, 2, 2]);
	});

	it('준비되지 못한 자리도 해시에 적어, 다시 불러오면 그 자리로 열리게 한다', async () => {
		const h = start({ boot: deckBoot('present'), fontsReady: () => new Promise<void>(() => {}) });
		h.begin(2);
		await flush();
		h.elapse();
		await flush();
		await expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-timeout' });
		expect(h.remembered).toEqual([2, 2]);
	});

	it('허브의 메시지는 듣지 않는다', async () => {
		const h = await presenting(0);
		h.send(deckMessage(1, { at: 2 }));
		h.send(key('End'));
		await flush();
		expect(h.expandCalls).toHaveLength(1);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(h.replies).toEqual([]);
	});

	it('정지 자리에 서 있으면 남은 구간의 파일을 미리 받는다. 이동하는 동안에는 받지 않고, 찍는 문서는 받지 않는다', async () => {
		const media = 'media:' + '1'.repeat(64);
		const withMedia = (mode: 'present' | 'capture') => ({
			...deckBoot(mode), deck: { v: 1, id: 'demo', segments: [{ scene: 'a' }, { scene: 'a' }, { scene: 'a' }, { scene: 'a', props: { image: media } }] }
		});
		const read: string[] = [];
		const readFile = async (url: string): Promise<void> => { read.push(url); };
		const h = await presenting(0, { boot: withMedia('present'), readFile, heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		await passFrames(h);
		expect(h.timers()).toContain(WARM_UP_REST_MS);
		tap('ArrowRight');
		expect(h.timers()).not.toContain(WARM_UP_REST_MS);
		h.close();
		const still = await presenting(0, { boot: withMedia('present'), readFile });
		for (let i = 0; i < 2; i++) {
			still.elapse();
			await flush();
		}
		expect(read).toEqual([media]);
		still.close();
		const captured = start({ boot: withMedia('capture'), readFile });
		captured.begin(null);
		await flush();
		expect(captured.timers()).not.toContain(WARM_UP_REST_MS);
	});

	it('미리 받을 파일은 지금 선 구간으로 가린다. 무대가 올린 앞뒤 구간의 파일이면 받지 않는다', async () => {
		const boot = { ...deckBoot('present'), deck: { v: 1, id: 'demo', segments: [{ scene: 'a' }, { scene: 'a' }, { scene: 'a', props: { image: 'media:' + '1'.repeat(64) } }] } };
		const far = await presenting(0, { boot });
		expect(far.timers()).toContain(WARM_UP_REST_MS);
		far.close();
		const near = await presenting(2, { boot });
		expect(near.timers()).not.toContain(WARM_UP_REST_MS);
	});

	it('장면은 mode 로 present 를 받는다', async () => {
		const h = await presenting(1);
		tap('ArrowLeft');
		await flush();
		expect(modes(h).length).toBeGreaterThan(2);
		expect(new Set(modes(h))).toEqual(new Set(['present']));
	});

	it('걸지 못한 테마 스타일은 스스로 다시 시도하지 않는다', async () => {
		const asked: string[] = [];
		const h = await presenting(0, {
			styleLoaded: (link) => {
				if (link.dataset.themeStyle === undefined) return Promise.resolve();
				asked.push(link.dataset.themeStyle);
				return link.dataset.themeStyle === 'brand' ? Promise.reject(new Error('받지 못했다')) : Promise.resolve();
			}
		});
		// 덱의 테마 brand 를 걸지 못해 default 로 그렸다
		expect(asked).toEqual(['brand', 'default']);
		expect(themeLinks().map((l) => l.theme)).toEqual(['default']);
		// 시간이 지나고, 탭이 숨었다 보이고, 자리를 옮겨도 brand 를 다시 받지 않는다
		h.advance(600_000);
		h.elapse();
		h.setHidden(true);
		h.setHidden(false);
		tap('End');
		await flush();
		tap('Home');
		await flush();
		// 끝 자리와 처음 자리에 닿아 준비되었다(그 사이에도 brand 를 다시 받지 않았다)
		expect(h.remembered).toEqual([0, 0, 2, 2, 0, 0]);
		await expect(h.deck.ready()).resolves.toBeUndefined();
		expect(asked).toEqual(['brand', 'default']);
		expect(themeLinks().map((l) => l.theme)).toEqual(['default']);
	});

	it('받지 못한 글꼴은 스스로 다시 받지 않고 대체 글꼴로 그린 그대로 둔다', async () => {
		const h = await presenting(0, { fontLoaded: (url) => (url.endsWith('/b1.woff2') ? Promise.reject(new Error('404')) : Promise.resolve()) });
		const asked = (name: string): number => h.fontCalls.filter((call) => call.url.endsWith(`/${name}`)).length;
		// 덱의 테마 brand 를 걸었고, 그 글꼴 둘 가운데 b1 을 받지 못했다
		expect(themeLinks().map((l) => l.theme)).toEqual(['brand']);
		expect(asked('b1.woff2')).toBe(1);
		expect(asked('b2.woff2')).toBe(1);
		// 시간이 지나고, 탭이 숨었다 보이고, 자리를 옮겨도 받지 못한 글꼴은 다시 받지 않는다. 받은 글꼴은 자리마다 준비를 다시 본다
		h.advance(600_000);
		h.elapse();
		h.setHidden(true);
		h.setHidden(false);
		tap('End');
		await flush();
		tap('Home');
		await flush();
		expect(h.remembered).toEqual([0, 0, 2, 2, 0, 0]);
		await expect(h.deck.ready()).resolves.toBeUndefined();
		expect(asked('b2.woff2')).toBeGreaterThan(1);
		expect(asked('b1.woff2')).toBe(1);
		expect(themeLinks().map((l) => l.theme)).toEqual(['brand']);
	});
});

describe('발표 문서: 키', () => {
	it('문서의 키를 물리 키로 읽어 재생에 넣는다. Home·End 는 처음과 끝이다', async () => {
		const h = await presenting(0);
		const fed = (): unknown[] => h.playback.events.filter((e) => !('settled' in e) && !('seek' in e) && !('tick' in e));
		tap('ArrowRight');
		tap('PageDown');
		await flush();
		expect(fed()).toEqual([{ next: true }, { next: true }]);
		tap('Home');
		tap('End');
		tap('ArrowLeft');
		await flush();
		expect(fed().slice(2)).toEqual([{ first: true }, { last: true }, { prev: true }]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(h.remembered.at(-1)).toBe(1);
	});

	it('누른 채로 두어 되풀이되는 키와 놓기 전에 다시 온 keydown 은 버린다', async () => {
		const h = await presenting(0);
		const nexts = (): number => h.playback.events.filter((e) => 'next' in e).length;
		press('keydown', { code: 'ArrowRight', key: 'ArrowRight' });
		for (let i = 0; i < 5; i++) press('keydown', { code: 'ArrowRight', key: 'ArrowRight', repeat: true });
		press('keydown', { code: 'ArrowRight', key: 'ArrowRight' });
		expect(nexts()).toBe(1);
		press('keyup', { code: 'ArrowRight', key: 'ArrowRight' });
		tap('ArrowRight');
		expect(nexts()).toBe(2);
	});

	it('한글 입력 상태의 방향키(조합 중 표시가 붙은 keydown 과 보통의 keydown)도 한 번의 누름이다', async () => {
		const h = await presenting(0);
		press('keydown', { code: 'ArrowRight', key: 'Process', isComposing: true });
		press('keydown', { code: 'ArrowRight', key: 'ArrowRight' });
		press('keyup', { code: 'ArrowRight', key: 'ArrowRight' });
		expect(h.playback.events.filter((e) => 'next' in e)).toHaveLength(1);
	});

	it('받는 키의 기본 동작을 막고, 그 밖의 키와 Ctrl·Meta·Alt 가 붙은 누름은 건드리지 않는다', async () => {
		const h = await presenting(0);
		const before = h.playback.events.length;
		expect(press('keydown', { code: 'Space', key: ' ', repeat: true })).toBe(true);
		expect(press('keydown', { code: 'KeyA', key: 'a' })).toBe(false);
		expect(press('keydown', { code: 'ArrowRight', key: 'ArrowRight', metaKey: true })).toBe(false);
		expect(press('keydown', { code: 'ArrowLeft', key: 'ArrowLeft', ctrlKey: true })).toBe(false);
		expect(press('keydown', { code: 'End', key: 'End', altKey: true })).toBe(false);
		expect(h.playback.events).toHaveLength(before);
	});

	it('Cmd 를 놓거나 창이 초점을 잃으면 놓기를 못 받은 키도 다음 누름에 받는다', async () => {
		const h = await presenting(0);
		const nexts = (): number => h.playback.events.filter((e) => 'next' in e).length;
		press('keydown', { code: 'ArrowRight', key: 'ArrowRight' });
		press('keyup', { code: 'MetaLeft', key: 'Meta' });
		press('keydown', { code: 'ArrowRight', key: 'ArrowRight' });
		expect(nexts()).toBe(2);
		window.dispatchEvent(new Event('blur'));
		press('keydown', { code: 'ArrowRight', key: 'ArrowRight' });
		expect(nexts()).toBe(3);
	});

	it('글을 넣는 요소와 단추에 초점이 있을 때의 키는 그 요소의 것이다', async () => {
		const h = await presenting(0);
		const before = h.playback.events.length;
		const input = document.createElement('input');
		const button = document.createElement('button');
		h.root.append(input, button);
		expect(press('keydown', { code: 'ArrowRight', key: 'ArrowRight' }, input)).toBe(false);
		expect(press('keydown', { code: 'Space', key: ' ' }, button)).toBe(false);
		expect(h.playback.events).toHaveLength(before);
	});

	it('닫은 뒤에는 키를 듣지 않는다', async () => {
		const h = await presenting(0);
		const before = h.playback.events.length;
		expect(press('keydown', { code: 'PageDown', key: 'PageDown', repeat: true })).toBe(true);
		h.close();
		// 키의 기본 동작도 더는 막지 않는다
		expect(press('keydown', { code: 'ArrowRight', key: 'ArrowRight' })).toBe(false);
		expect(h.playback.events).toHaveLength(before);
	});
});

describe('발표 문서: 숨은 탭', () => {
	it('앞으로 가서 머물던 문서가 숨었다 다시 보이면 지금 자리의 기준 화면으로 다시 그리고 해시를 다시 적는다', async () => {
		const h = start({ boot: deckBoot('present'), heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		h.begin(0);
		await passFrames(h);
		tap('ArrowRight');
		await flush();
		for (const ms of [16, 800]) {
			h.advance(ms);
			h.frame();
			await flush();
		}
		await passFrames(h);
		h.advance(500);
		h.frame();
		await flush();
		// 머무는 동안 시각이 흘렀다
		expect(lastInput(h, 'a')?.time).toBeGreaterThan(0.8);
		expect(h.remembered).toEqual([0, 0, 1, 1]);
		h.setHidden(true);
		h.setHidden(false);
		await passFrames(h);
		expect(h.playback.events.filter((e) => 'seek' in e).at(-1)).toEqual({ seek: 1 });
		expect(lastInput(h, 'a')).toMatchObject({ progress: 0.5, time: 0.8, phase: 'active' });
		expect(h.remembered).toEqual([0, 0, 1, 1, 1]);
	});
});

describe('발표 문서: 발표자 보기와 잇는 면', () => {
	it('작업 공간에서 연 문서의 화면 서명은 자리를 옮겨도 같다', async () => {
		const screen = 'a'.repeat(64);
		const h = await presenting(0, { boot: { ...deckBoot('present'), screen } });
		expect(h.linkSource.state()).toMatchObject({ at: 0, screen });
		h.linkSource.onCommand({ action: 'goto', at: 2 });
		await flush();
		expect(h.linkSource.state()).toMatchObject({ at: 2, screen });
	});

	it('지금 자리와 정지 자리 수, 장면 시각, 발표 시계를 읽게 한다', async () => {
		const h = start({ boot: deckBoot('present') });
		h.begin(1, undefined, 0);
		await flush();
		h.advance(1234.4);
		expect(h.linkSource.state()).toEqual({ at: 1, total: 3, time: 0.8, elapsedMs: 1234, spot: { id: 's1', progress: 0.5 }, zoomTurn: expect.any(Number), tool: 'off' });
	});

	it('다시 불러온 문서는 배선이 넘긴 흐른 시간에서 발표 시계를 잇고, 시계 다시 명령에는 0 으로 돌아간다', async () => {
		const h = start({ boot: deckBoot('present') });
		h.begin(1, undefined, 60_000);
		await flush();
		h.advance(1500);
		expect(h.linkSource.state().elapsedMs).toBe(61_500);
		h.linkSource.onCommand({ action: 'resetClock' });
		h.advance(250);
		expect(h.linkSource.state().elapsedMs).toBe(250);
	});

	it('다음·이전·자리로 명령을 재생에 넣고, 시계 다시 명령은 발표 시계를 0 으로 돌린다', async () => {
		const h = await presenting(0);
		h.linkSource.onCommand({ action: 'next' });
		h.linkSource.onCommand({ action: 'goto', at: 2 });
		h.linkSource.onCommand({ action: 'prev' });
		// 덱 밖의 자리로는 가지 않는다
		h.linkSource.onCommand({ action: 'goto', at: 9 });
		h.linkSource.onCommand({ action: 'goto' });
		await flush();
		expect(h.playback.events.filter((e) => !('settled' in e)).slice(1)).toEqual([{ next: true }, { seek: 2 }, { prev: true }]);
		h.advance(5000);
		h.linkSource.onCommand({ action: 'resetClock' });
		h.advance(250);
		expect(h.linkSource.state().elapsedMs).toBe(250);
	});
});

describe('발표 문서: 같은 자리로 거듭 건너뛸 때의 준비됨', () => {
	/** FLOW 의 진행도. 자리 1 로 가는 동안은 0 에서 0.5 로 오르므로 출발 프레임(t = 0)의 입력이 자리 0 의 것과 같다 */
	const slowStart = (timeline: TimelineJson, stop: number, t: number): number => (stop === 1 ? 0.5 * t : (timeline.stops[stop]?.progress ?? 0));
	/**
	 * 장면 a 의 무대에 뒤늦게 생기는 CSS 움직임의 가짜. 처음에는 없고, add 한 것이 흐르는 채로 목록에 든다. 무대가 그 움직임에 한 일을
	 * 이름을 붙여 log 에 적는다. 장면 b 의 무대에는 움직임이 없다
	 */
	function lateMotions(): { motions(root: HTMLElement): Motions; add(name: string, kind: 'keyframes' | 'transition'): void; log: string[] } {
		const log: string[] = [];
		const keyframes = new Set<Motion>();
		const transitions = new Set<Motion>();
		const add = (name: string, kind: 'keyframes' | 'transition'): void => {
			let playState: AnimationPlayState = 'running';
			const motion: Motion = {
				get currentTime() {
					return null;
				},
				set currentTime(value) {
					log.push(`${name}.currentTime=${String(value)}`);
				},
				get playState() {
					return playState;
				},
				pause: () => {
					playState = 'paused';
					log.push(`${name}.pause`);
				},
				play: () => {
					playState = 'running';
					log.push(`${name}.play`);
				},
				finish: () => {
					playState = 'finished';
					log.push(`${name}.finish`);
				}
			};
			(kind === 'keyframes' ? keyframes : transitions).add(motion);
		};
		const motions = (root: HTMLElement): Motions => ({
			list: () => ((root.textContent ?? '').startsWith('b') ? [] : [...keyframes, ...transitions]),
			isKeyframes: (motion) => keyframes.has(motion),
			isTransition: (motion) => transitions.has(motion)
		});
		return { motions, add, log };
	}
	/** 자리 1 에서 연 발표 문서. 장면 a 는 글 '1' 로 올라오고, update 마다 그 차례와 글 요소를 draw 에 넘겨 받은 것을 돌려준다 */
	async function drawing(
		draw: (call: number, p: HTMLElement) => void | Promise<void>,
		motions: (root: HTMLElement) => Motions = () => ({ list: () => [], isKeyframes: () => false, isTransition: () => false })
	): Promise<Harness> {
		let calls = 0;
		const h = start({
			boot: deckBoot('present'),
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			moveProgress: slowStart,
			motions,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: {
					scene: { id: 'a', version: 1 },
					configureMedia: () => {},
					mount: (target: HTMLElement) => {
						const p = target.ownerDocument.createElement('p');
						p.textContent = '1';
						target.append(p);
						return {
							update: () => {
								calls += 1;
								return draw(calls, p);
							},
							destroy: () => p.remove()
						};
					}
				},
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.begin(1);
		await passFrames(h);
		return h;
	}
	/** 약속이 끝나면 글 요소에 '0' 을 그린다 */
	const drawsZero = (done: Promise<void>, p: HTMLElement): Promise<void> =>
		done.then(() => {
			p.textContent = '0';
		});
	/** 준비됨이 끝난 때마다 그때 화면의 글을 적는다 */
	const shownWhenReady = (h: Harness): string[] => {
		const seen: string[] = [];
		void h.deck.ready().then(() => seen.push(h.root.querySelector('p')?.textContent ?? ''));
		return seen;
	};

	for (const late of [false, true]) {
		it(`움직임을 멈춘 구간에 끝나지 않은 그리기가 남아 있으면, 그 자리로 다시 건너뛴 이동의 준비됨이 그 그리기를 기다린다(앞으로 가며 다시 그린 것이 ${late ? '건너뛴 뒤에' : '바로'} 끝난다)`, async () => {
			const first = deferred<void>();
			const second = deferred<void>();
			const h = await drawing((call, p) => {
				if (call === 1) return drawsZero(first.promise, p);
				return call === 2 && late ? second.promise : undefined;
			});
			// 자리 0 으로 건너뛰어 그리기 시작하고, 끝나기 전에 앞으로 가기 시작한다. 출발 프레임이 같은 입력으로 다시 그린다
			await h.deck.seek(0);
			h.linkSource.onCommand({ action: 'next' });
			if (late) await flush();
			// 첫 틱 전에 다시 자리 0 으로 건너뛴다. 다시 그린 것이 끝나면 이 이동이 움직임을 멈추지만, 처음의 그리기는 아직 남아 있다
			await h.deck.seek(0);
			second.resolve();
			await passFrames(h);
			await h.deck.seek(0);
			const seen = shownWhenReady(h);
			await passFrames(h);
			expect(seen).toEqual([]);
			first.resolve();
			await passFrames(h);
			expect(seen).toEqual(['0']);
		});
	}

	it('같은 입력의 그리기 셋이 겹쳤을 때 가장 먼저 시작한 것이 끝나도, 준비됨은 그 사이의 그리기가 끝날 때까지 기다린다', async () => {
		const first = deferred<void>();
		const second = deferred<void>();
		const h = await drawing((call, p) => {
			if (call === 1) return first.promise;
			return call === 2 ? drawsZero(second.promise, p) : undefined;
		});
		await h.deck.seek(0);
		h.linkSource.onCommand({ action: 'next' });
		await flush();
		await h.deck.seek(0);
		await passFrames(h);
		// 한 번 더 앞으로 가기 시작했다가 돌아온다. 셋째 그리기는 바로 끝난다
		h.linkSource.onCommand({ action: 'next' });
		await flush();
		await h.deck.seek(0);
		const seen = shownWhenReady(h);
		first.resolve();
		await passFrames(h);
		expect(seen).toEqual([]);
		second.resolve();
		await passFrames(h);
		expect(seen).toEqual(['0']);
	});

	for (const again of [false, true]) {
		it(`이어받은 그리기 가운데 가장 새 것이 먼저 끝나 움직임을 멈춘 뒤에도, 남은 그리기가 끝나며 건 애니메이션을 준비됨 전에 그 자리의 기준 시각에 멈춘다(${again ? '한 번 더 건너뛴 뒤' : '바로'})`, async () => {
			const first = deferred<void>();
			const second = deferred<void>();
			const m = lateMotions();
			const h = await drawing((call, p) => {
				// 처음의 그리기는 끝날 때 글을 그리고 흐르는 애니메이션을 건다
				if (call === 1) return drawsZero(first.promise, p).then(() => m.add('late', 'keyframes'));
				return call === 2 ? second.promise : undefined;
			}, m.motions);
			await h.deck.seek(0);
			h.linkSource.onCommand({ action: 'next' });
			await flush();
			// 다시 건너뛴 이동이 두 그리기를 이어받는다. 가장 새 그리기가 끝나 움직임을 멈추지만(아직 움직임이 없다) 처음의 그리기가 남아 있다
			await h.deck.seek(0);
			second.resolve();
			await passFrames(h);
			if (again) await h.deck.seek(0);
			const held: string[][] = [];
			void h.deck.ready().then(() => held.push([...m.log]));
			await passFrames(h);
			expect(held).toEqual([]);
			first.resolve();
			await passFrames(h);
			expect(h.root.querySelector('p')?.textContent).toBe('0');
			expect(held).toEqual([['late.pause', 'late.currentTime=0']]);
		});
	}

	it('움직임을 멈춘 구간을 남은 그리기 때문에 다시 이어받아도, 다음에 앞으로 가는 이동이 멈춰 둔 시각에서 흐르게 할 뿐 그 사이에 시작된 전환을 끝내지 않는다', async () => {
		const first = deferred<void>();
		const second = deferred<void>();
		const m = lateMotions();
		const h = await drawing((call) => {
			if (call === 1) return first.promise;
			return call === 2 ? second.promise : undefined;
		}, m.motions);
		m.add('spin', 'keyframes');
		await h.deck.seek(0);
		h.linkSource.onCommand({ action: 'next' });
		await flush();
		await h.deck.seek(0);
		second.resolve();
		await passFrames(h);
		expect(m.log.splice(0)).toEqual(['spin.pause', 'spin.currentTime=0']);
		// 처음의 그리기가 남은 채 한 번 더 건너뛴다. 움직임은 이미 그 자리의 기준 시각에 멈춰 있다
		await h.deck.seek(0);
		await passFrames(h);
		expect(m.log).toEqual([]);
		// 그 사이 장면 밖에서 전환이 시작됐다. 앞으로 가는 이동은 멈춰 둔 애니메이션만 다시 흐르게 한다
		m.add('fade', 'transition');
		h.linkSource.onCommand({ action: 'next' });
		await flush();
		expect(m.log).toEqual(['spin.play']);
	});
});

describe('캡처 문서', () => {
	it('부트 값의 덱을 첫 자리에서 열고, 해시를 읽지도 적지도 않으며 문서의 키와 명령을 받지 않는다', async () => {
		const h = start({ boot: deckBoot('capture') });
		h.begin(2);
		await flush();
		expect(h.playback.starts).toEqual([{ at: 0, now: 0 }]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		const before = h.playback.events.length;
		tap('ArrowRight');
		h.linkSource.onCommand({ action: 'next' });
		h.send(key('End'));
		await flush();
		expect(h.playback.events).toHaveLength(before);
		expect(h.remembered).toEqual([]);
		expect(h.linkSource.state()).toEqual({ at: 0, total: 0, time: 0, elapsedMs: 0 });
		expect(h.replies).toEqual([]);
	});

	it('캡처 창구로 자리를 차례로 찍고, 장면은 mode 로 capture 를 받는다', async () => {
		const h = start({ boot: deckBoot('capture') });
		h.begin(null);
		await flush();
		const seen: (string | null)[] = [];
		for (let at = 0; at < h.deck.stops(); at++) {
			await h.deck.seek(at);
			await h.deck.ready();
			seen.push(themeRoot(h.root).textContent);
		}
		expect(seen).toEqual(['a:하나', 'a:하나', 'b:둘']);
		expect(new Set(modes(h))).toEqual(new Set(['capture']));
		expect(h.remembered).toEqual([]);
	});

	it('자동 진행 대기가 있는 자리에 서도 대기를 걸지 않아, 찍는 사이에 다음 자리로 넘어가지 않는다', async () => {
		const h = start({ boot: deckBoot('capture'), expandDeck: () => WAITING });
		h.begin(null);
		await flush();
		await h.deck.seek(1);
		await h.deck.ready();
		expect(h.timers()).toEqual([]);
		const before = h.playback.events.length;
		h.fire(1500);
		await flush();
		expect(h.playback.events).toHaveLength(before);
		await h.deck.ready();
		expect(lastInput(h, 'a')).toMatchObject({ progress: WAITING.stops[1]?.progress, phase: 'active' });
	});
});

describe('발표 문서: 자동 진행', () => {
	it('자동 진행 대기가 있는 자리에 닿으면 그 시간 뒤에 다음 자리로 간다', async () => {
		const h = await presenting(1, { expandDeck: () => WAITING });
		expect(h.timers()).toContain(1500);
		h.fire(1500);
		await flush();
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toEqual([{ autoDue: 1 }]);
	});
});

describe('embed 문서', () => {
	it('시작해도 덱을 열지 않고 부모 창의 메시지를 기다린다. 해시를 적지 않고 문서의 키와 명령을 받지 않는다', async () => {
		const h = start();
		h.begin(2);
		await flush();
		expect(h.expandCalls).toEqual([]);
		expect(h.root.children).toHaveLength(0);
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		const before = h.playback.events.length;
		tap('ArrowRight');
		h.linkSource.onCommand({ action: 'next' });
		await flush();
		expect(h.playback.events).toHaveLength(before);
		expect(h.remembered).toEqual([]);
		// 덱을 연 뒤에도 해시에 적을 자리를 내주지 않는다
		expect(h.linkSource.state()).toEqual({ at: 0, total: 0, time: 0, elapsedMs: 0 });
		expect(new Set(modes(h))).toEqual(new Set(['edit']));
	});
});

describe('오류 화면', () => {
	const ISSUES = [
		{ rule: 'deck-version', path: '/v', message: '이 허브보다 새 판의 덱이다' },
		{ rule: 'deck-json', path: '', message: '덱 파일을 JSON 으로 읽지 못했다' }
	];
	const FILE = { title: '덱을 열지 못했습니다', lead: '덱 파일을 고친 뒤 이 화면을 다시 불러오세요.' };
	const PLAYER = { title: '덱을 재생하지 못했습니다', lead: '덱 파일의 문제가 아니라 허브가 이 덱을 재생하지 못했습니다. 이 화면을 다시 불러오세요.' };

	/** 그린 오류 화면: 알리는 자리(제목과 안내)와 문제마다 말·규칙·자리 */
	const screenOf = (h: Harness) => {
		const screen = h.root.querySelector('.ph-error');
		const alert = screen?.querySelector('[role="alert"]');
		return {
			title: alert?.querySelector('h1')?.textContent,
			lead: alert?.querySelector('.ph-error-lead')?.textContent,
			items: [...(screen?.querySelectorAll('li') ?? [])].map((li) => ({
				message: li.querySelector('.ph-error-message')?.textContent,
				where: [...li.querySelectorAll('.ph-error-where code')].map((code) => code.textContent)
			}))
		};
	};

	it.each(['present', 'capture'] as const)('서버가 열지 못한 덱(%s)은 문제마다 말·규칙·자리를 적은 오류 화면을 그린다', async (mode) => {
		const h = start({ boot: errorBoot(mode, ISSUES) });
		h.begin(null);
		await flush();
		expect(screenOf(h)).toEqual({
			...FILE,
			items: [
				{ message: '이 허브보다 새 판의 덱이다', where: ['deck-version', '/v'] },
				{ message: '덱 파일을 JSON 으로 읽지 못했다', where: ['deck-json', '파일 전체'] }
			]
		});
		// 무대는 없고, 캡처 창구는 그 까닭으로 거절한다. 자리가 빈 문제는 화면처럼 파일 전체라고 적는다
		expect(h.root.querySelector('.ph-stage')).toBeNull();
		expect(h.expandCalls).toEqual([]);
		expect(h.deck.stops()).toBe(0);
		await expect(h.deck.ready()).rejects.toMatchObject({
			name: 'deck-rejected',
			message: '[deck-version] /v 이 허브보다 새 판의 덱이다; [deck-json] 파일 전체 덱 파일을 JSON 으로 읽지 못했다'
		});
		expect(h.remembered).toEqual([]);
	});

	it('알리는 자리는 제목과 안내뿐이고, 화면은 본문 랜드마크로 남아 초점을 받는다(키로 목록을 굴린다)', async () => {
		const h = start({ boot: errorBoot('present', ISSUES) });
		h.begin(null);
		await flush();
		const screen = h.root.querySelector('.ph-error');
		expect(screen?.tagName).toBe('MAIN');
		expect(screen?.hasAttribute('role')).toBe(false);
		expect(screen?.getAttribute('tabindex')).toBe('-1');
		expect(document.activeElement).toBe(screen);
		const alerts = [...(screen?.querySelectorAll('[role="alert"]') ?? [])];
		expect(alerts).toHaveLength(1);
		expect(alerts[0]?.querySelector('ul')).toBeNull();
		expect(alerts[0]?.textContent).toBe(`${FILE.title}${FILE.lead}`);
	});

	it('정지 자리가 하나도 없는 덱은 그 까닭을 적은 오류 화면을 그린다', async () => {
		const h = start({ boot: deckBoot('present'), expandDeck: () => ({ ...PLAN, segments: [], stops: [] }) });
		h.begin(null);
		await flush();
		expect(screenOf(h)).toEqual({ ...FILE, items: [{ message: '이 덱에는 정지 자리가 하나도 없다', where: [] }] });
		await expect(h.deck.ready()).rejects.toMatchObject({ name: 'deck-rejected', message: '이 덱에는 정지 자리가 하나도 없다' });
	});

	it('펴지 못한 덱의 오류 화면에서는 문서의 키를 받지 않아, 방향키·스페이스·PageDown 이 목록을 굴린다', async () => {
		const h = start({ boot: deckBoot('present'), expandDeck: () => ({ ...PLAN, segments: [], stops: [] }) });
		h.begin(null);
		await flush();
		expect(h.root.querySelector('.ph-error')).not.toBeNull();
		for (const code of ['ArrowDown', 'Space', 'PageDown', 'End']) expect(press('keydown', { code, key: code })).toBe(false);
	});

	it('펴지 못한 덱은 편 쪽이 찾은 것을 문제마다 말·규칙·자리로 적은 오류 화면을 그린다', async () => {
		const h = start({
			boot: deckBoot('capture'),
			expandDeck: () => ({
				errors: [
					{ rule: 'deck-version', path: '/v', message: '이 허브보다 새 판의 덱이다' },
					{ rule: 'deck-json', path: '', message: '덱 파일을 JSON 으로 읽지 못했다' }
				]
			})
		});
		h.begin(null);
		await flush();
		expect(screenOf(h)).toEqual({
			...FILE,
			items: [
				{ message: '이 허브보다 새 판의 덱이다', where: ['deck-version', '/v'] },
				{ message: '덱 파일을 JSON 으로 읽지 못했다', where: ['deck-json', '파일 전체'] }
			]
		});
		expect(h.root.querySelector('.ph-stage')).toBeNull();
		// 캡처 창구의 거절 글은 서버가 열지 못한 덱과 같은 꼴이다. 캡처하는 쪽은 길을 가리지 않고 같은 글을 받는다
		await expect(h.deck.ready()).rejects.toMatchObject({
			name: 'deck-rejected',
			message: '[deck-version] /v 이 허브보다 새 판의 덱이다; [deck-json] 파일 전체 덱 파일을 JSON 으로 읽지 못했다'
		});
	});

	it('재생과 어긋나 덱을 내리면 덱 파일이 아니라 재생의 문제라고 적은 오류 화면을 그린다', async () => {
		const inner = fakePlayback();
		let broken = false;
		const h = await presenting(0, {
			playback: {
				...inner,
				stepPlayback: (state, event) => {
					if (broken) throw new TypeError('재생의 상태가 맞지 않다');
					return inner.stepPlayback(state, event);
				}
			}
		});
		expect(h.root.querySelector('.ph-error')).toBeNull();
		broken = true;
		tap('ArrowRight');
		await flush();
		expect(screenOf(h)).toEqual({ ...PLAYER, items: [{ message: '재생이 사건을 받지 못했다: 재생의 상태가 맞지 않다', where: [] }] });
		await expect(h.deck.ready()).rejects.toMatchObject({ name: 'deck-rejected', message: '재생이 사건을 받지 못했다: 재생의 상태가 맞지 않다' });
		// 그 뒤의 키는 문서의 것이다(목록을 굴린다)
		expect(press('keydown', { code: 'ArrowDown', key: 'ArrowDown' })).toBe(false);
	});

	it('펴는 쪽과 어긋나 덱을 펴지 못하면 재생의 문제라고 적는다', async () => {
		const h = start({
			boot: deckBoot('present'),
			expandDeck: () => {
				throw new TypeError('장면 메타 목록의 꼴이 맞지 않다');
			}
		});
		h.begin(null);
		await flush();
		expect(screenOf(h)).toEqual({ ...PLAYER, items: [{ message: '덱을 펴지 못했다: 장면 메타 목록의 꼴이 맞지 않다', where: [] }] });
	});

	it('embed 문서는 덱을 펴지 못해도 오류 화면을 그리지 않고 허브에 답한다', async () => {
		const h = start({ expandDeck: () => ({ ...PLAN, segments: [], stops: [] }) });
		h.send(deckMessage(1));
		await flush();
		expect(h.root.querySelector('.ph-error')).toBeNull();
		expect(h.replies).toEqual([{ type: 'deck-rejected', seq: 1, message: '이 덱에는 정지 자리가 하나도 없다' }]);
	});
});

it.each(['0', '-1', 'Infinity', '5&loop=2', '', '잘못된값'])('잘못된 자동 반복 주소(%s)는 일반 발표로 연다', async (value) => {
	const prior = location.href;
	try {
		history.replaceState(null, '', '?loop=' + value);
		const h = await presenting(null);
		expect(h.linkSource.state().looping).toBeUndefined();
		expect(press('keydown', { code: 'KeyK' })).toBe(false);
		h.close();
	} finally {
		history.replaceState(null, '', prior);
	}
});

it.each(['이웃 장 요청 실패', '장면 코드 없음', 'ready 거절', 'ready 시간 초과'])('자동 반복 중 %s 결과를 재생에 보낸다', async reason => {
	const prior = location.href;
	try {
		history.replaceState(null, '', '?loop=1');
		const scene = fakeScene('a');
		const h = await presenting(0, {
			chunks: {
				...(reason !== '이웃 장 요청 실패' && { [abs(GEN + '/scenes/b.js')]: fakeScene('b') }),
				...(reason !== '장면 코드 없음' && { [abs(GEN + '/scenes/a.js')]: {
					...scene,
					mount: (...args: Parameters<typeof scene.mount>) => ({
						...scene.mount(...args),
						ready: reason === 'ready 거절' ? Promise.reject(new Error('준비 실패'))
							: reason === 'ready 시간 초과' ? new Promise<void>(() => {}) : Promise.resolve()
					})
				} })
			}
		});
		if (reason === 'ready 시간 초과') {
			h.fire(15_000);
			await flush();
		}
		expect(h.playback.events.filter(e => 'settled' in e)).toEqual([
			{ settled: 1, result: reason === 'ready 시간 초과' ? 'timeout' : 'failed' }
		]);
		h.close();
	} finally {
		history.replaceState(null, '', prior);
	}
});

it('반복 단추는 반복 중에만 두며, 늦게 온 멈춤이나 재개로 끝낸 반복을 되살리지 않는다', async () => {
	const prior = location.href;
	try {
		history.replaceState(null, '', '?loop=2.5');
		const h = await presenting(0);
		const get = (name: string) => h.root.querySelector<HTMLButtonElement>('[aria-label="자동 반복 ' + name + '"]');
		expect(get('일시정지')?.dataset.tip).toContain('K');
		get('일시정지')?.click();
		h.linkSource.onCommand({ action: 'pauseLoop' });
		expect(h.linkSource.state()).toMatchObject({ loopSeconds: 2.5, loopPaused: true });
		get('이어 하기')?.click();
		expect(h.linkSource.state().loopPaused).toBeUndefined();
		get('끝내기')?.click();
		h.linkSource.onCommand({ action: 'resumeLoop' });
		expect(h.linkSource.state().looping).toBeUndefined();
		expect(get('끝내기')).toBeNull();
		h.close();
	} finally {
		history.replaceState(null, '', prior);
	}
});

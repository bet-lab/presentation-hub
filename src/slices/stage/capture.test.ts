import { afterEach, describe, expect, it, vi } from 'vitest';
import { installDeckWindow } from './capture.client.ts';
import type { TimelineJson } from './ports.ts';
import {
	FLOW,
	GEN,
	PLAN,
	abs,
	deckMessage,
	deferred,
	fakePlayback,
	fakeScene,
	flush,
	key,
	lastInput,
	loadMessage,
	passFrames,
	start,
	stops,
	themeRoot,
	updatingScene,
	type FakePlayback,
	type Harness,
	type Input
} from './deck-player-harness.client.ts';

// 캡처 창구(window.__deck)의 계약. stops 는 연 덱의 정지 자리 수, seek 는 그 자리의 기준 화면으로 가서 그 이동이 화면을 둔 뒤 끝나고,
// ready 는 지금 이동의 준비됨을 기다린다. 창구는 세 모드 모두에 있고, 여기서는 허브가 deck 메시지로 연 덱(embed)으로 본다.
// 발표·캡처 문서가 부트 값의 덱으로 시작하는 길은 present.test.ts 가 본다.

type End = 'pending' | 'resolved' | { name: string; message: string };

/** 약속의 끝을 적어 둔다. 아직이면 pending, 거절이면 그 오류의 이름과 글이다 */
const watch = (promise: Promise<void>): { end: End } => {
	const seen: { end: End } = { end: 'pending' };
	promise.then(
		() => {
			seen.end = 'resolved';
		},
		(error: unknown) => {
			seen.end = error instanceof Error ? { name: error.name, message: error.message } : { name: 'not-an-error', message: String(error) };
		}
	);
	return seen;
};

/** 약속이 거절되면 그 오류의 이름, 끝나면 resolved */
const nameOf = async (promise: Promise<void>): Promise<string> => {
	const seen = watch(promise);
	await flush();
	return typeof seen.end === 'string' ? seen.end : seen.end.name;
};

/** 시계를 ms 만큼 옮기고 프레임 하나를 지난다 */
async function tick(h: Harness, ms: number): Promise<void> {
	h.advance(ms);
	h.frame();
	await flush();
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('캡처 창구: 덱과 자리', () => {
	it('연 덱이 없으면 자리가 0개이고 seek 와 ready 는 no-deck 으로 거절한다', async () => {
		const h = start();
		expect(h.deck.stops()).toBe(0);
		expect(await nameOf(h.deck.ready())).toBe('no-deck');
		expect(await nameOf(h.deck.seek(0))).toBe('no-deck');
	});

	it('stops 는 연 덱의 정지 자리 수다. load 가 덱을 내리면 다시 0 이고 ready 는 no-deck 이다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(h.deck.stops()).toBe(3);
		expect(await nameOf(h.deck.ready())).toBe('resolved');
		h.send(loadMessage(2, 'a'));
		await flush();
		expect(h.deck.stops()).toBe(0);
		expect(await nameOf(h.deck.ready())).toBe('no-deck');
	});

	it('펴지 못한 덱은 그 까닭을 실은 deck-rejected 로 거절한다', async () => {
		const h = start({ expandDeck: () => ({ errors: [{ rule: 'deck-version', path: '/v', message: '이 허브보다 새 판의 덱이다' }] }) });
		h.send(deckMessage(1));
		await flush();
		expect(h.deck.stops()).toBe(0);
		const seen = watch(h.deck.ready());
		await flush();
		expect(seen.end).toEqual({ name: 'deck-rejected', message: '[deck-version] /v 이 허브보다 새 판의 덱이다' });
		expect(await nameOf(h.deck.seek(0))).toBe('deck-rejected');
	});
});

describe('캡처 창구: ready', () => {
	it('지금 이동이 닿을 때까지 기다리고, 닿은 뒤에는 바로 끝난다', async () => {
		const h = start({ heldFrames: true });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		const first = watch(h.deck.ready());
		await flush();
		// 화면은 그렸지만 프레임 둘이 아직이라 준비됨이 끝나지 않았다
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(first.end).toBe('pending');
		await passFrames(h);
		expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(first.end).toBe('resolved');
		expect(await nameOf(h.deck.ready())).toBe('resolved');
	});

	it('기다리는 사이 더 새 이동이 오면 그 이동이 닿을 때 끝난다', async () => {
		const h = start({ heldFrames: true });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		const waiting = watch(h.deck.ready());
		h.send(key('End'));
		await flush();
		expect(waiting.end).toBe('pending');
		await passFrames(h);
		// 앞 이동(자리 0)은 답하지 않았고 마지막 이동(자리 2)만 답했다
		expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 2 }]);
		expect(waiting.end).toBe('resolved');
	});

	it('15초 한도를 넘으면 ready-timeout 으로 거절하고 그린 화면은 그대로다', async () => {
		const h = start({ fontsReady: () => new Promise<void>(() => {}) });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		const waiting = watch(h.deck.ready());
		await flush();
		expect(waiting.end).toBe('pending');
		expect(h.timers()).toEqual([15_000]);
		h.elapse();
		await flush();
		expect(waiting.end).toEqual({ name: 'ready-timeout', message: '15초 안에 준비되지 않았다(문서의 글꼴)' });
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		// 그 뒤에 물어도 같은 답이다. 다른 자리로 가면 그 이동의 준비됨을 다시 기다린다
		expect(await nameOf(h.deck.ready())).toBe('ready-timeout');
		expect(h.deck.stops()).toBe(3);
	});

	it('장면이 준비되지 못하면 ready-failed 와 그 까닭으로 거절한다', async () => {
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: {
					...fakeScene('a'),
					mount: (target: HTMLElement, input: Input) => ({
						...fakeScene('a').mount(target, input),
						ready: Promise.reject(new Error('장면이 준비되지 못했다'))
					})
				},
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		const waiting = watch(h.deck.ready());
		await flush();
		expect(waiting.end).toEqual({ name: 'ready-failed', message: '지금 구간 s1(장면 a): 장면이 준비되지 못했다' });
	});

	it('숨겨 미리 띄운 앞뒤 구간이 준비되지 못해도 그 자리의 실패다. 지금 구간은 그린 대로 보인다', async () => {
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
				[abs(`${GEN}/scenes/b.js`)]: {
					...fakeScene('b'),
					mount: (target: HTMLElement, input: Input) => ({
						...fakeScene('b').mount(target, input),
						ready: Promise.reject(new Error('그림을 받지 못했다'))
					})
				}
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		const waiting = watch(h.deck.ready());
		await flush();
		expect(waiting.end).toEqual({ name: 'ready-failed', message: '뒤 구간 s2(장면 b): 그림을 받지 못했다' });
		await expect(h.deck.ready()).rejects.toMatchObject({ segmentId: 's2' });
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});

	it('숨겨 미리 띄울 앞뒤 구간의 불러오기가 한도를 넘어도 그 자리의 실패다. 지금 구간은 그린 대로 보인다', async () => {
		const h = start({ chunk: (url) => (url.endsWith('/scenes/b.js') ? new Promise(() => {}) : undefined) });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		const waiting = watch(h.deck.ready());
		await flush();
		expect(waiting.end).toBe('pending');
		h.fire(15_000);
		await flush();
		expect(waiting.end).toEqual({ name: 'ready-failed', message: expect.stringMatching(/^뒤 구간 s2\(장면 b\).*15초 안에 불러오지 못했다/) });
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});

	it('화면을 둔 답 뒤에 온 늦은 실패는 콘솔에만 적고 ready 는 끝난 그대로다', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		let broken = false;
		const scene = updatingScene(() => {
			if (broken) throw new Error('늦게 깨졌다');
		});
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			chunks: { [abs(`${GEN}/scenes/a.js`)]: scene, [abs(`${GEN}/scenes/b.js`)]: fakeScene('b') }
		});
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		// 자리 1 로 앞으로 가서 닿는다(같은 구간 안, 800ms)
		h.send(key('ArrowRight'));
		await flush();
		await tick(h, 16);
		await tick(h, 800);
		await passFrames(h);
		expect(stops(h.replies).at(-1)).toEqual({ type: 'stop', seq: 1, at: 1 });
		expect(await nameOf(h.deck.ready())).toBe('resolved');
		// 닿은 뒤 머무는 프레임의 update 가 던진다. 답은 이미 갔다
		broken = true;
		await tick(h, 100);
		expect(errors).toHaveBeenCalledTimes(1);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 1 });
		expect(await nameOf(h.deck.ready())).toBe('resolved');
	});

	it('머무는 프레임의 update 가 닿은 프레임의 약속을 미루면 엔진은 막지 않고, ready 는 한도에서 ready-timeout 이다', async () => {
		// 뒤 update 가 앞 update 의 약속을 대신하는 장면: 약속은 그 뒤 update 가 오지 않은 채로 그리기가 끝나야 끝난다
		let drawn = 0;
		const scene = updatingScene(() => {
			drawn += 1;
			return new Promise<void>(() => {});
		});
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			chunks: { [abs(`${GEN}/scenes/a.js`)]: scene, [abs(`${GEN}/scenes/b.js`)]: fakeScene('b') }
		});
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		h.send(key('ArrowRight'));
		await flush();
		await tick(h, 16);
		await tick(h, 800);
		const waiting = watch(h.deck.ready());
		const arrived = drawn;
		// 닿은 프레임의 준비됨이 끝나기 전에도 머무는 프레임마다 update 가 간다
		await tick(h, 16);
		await tick(h, 16);
		expect(drawn).toBe(arrived + 2);
		expect(waiting.end).toBe('pending');
		h.fire(15_000);
		await flush();
		expect(waiting.end).toEqual({ name: 'ready-timeout', message: expect.stringContaining('15초 안에 준비되지 않았다') });
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});
});

describe('캡처 창구: seek', () => {
	it('그 자리의 기준 화면으로 가고, 그 이동이 화면을 둔 뒤 준비됨보다 먼저 끝난다', async () => {
		const h = start({ heldFrames: true });
		h.send(deckMessage(1, { at: 1 }));
		await passFrames(h);
		const sought = watch(h.deck.seek(2));
		const ready = watch(h.deck.ready());
		await flush();
		expect(h.playback.events.filter((e) => 'seek' in e).at(-1)).toEqual({ seek: 2 });
		expect(themeRoot(h.root).textContent).toBe('b:둘');
		expect(lastInput(h, 'b')).toMatchObject({ progress: 1, time: 2.25, phase: 'active' });
		expect(sought.end).toBe('resolved');
		expect(ready.end).toBe('pending');
		await passFrames(h);
		expect(ready.end).toBe('resolved');
		expect(stops(h.replies).at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
	});

	it('그 자리의 장면을 아직 불러오는 중이면 화면을 둘 때까지 끝나지 않는다', async () => {
		const chunk = deferred<unknown>();
		const h = start({ chunk: (url) => (url.endsWith('/b.js') ? chunk.promise : undefined) });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		const sought = watch(h.deck.seek(2));
		await flush();
		expect(sought.end).toBe('pending');
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		chunk.resolve(fakeScene('b'));
		await flush();
		expect(sought.end).toBe('resolved');
		expect(themeRoot(h.root).textContent).toBe('b:둘');
	});

	it('덱 밖의 자리와 정수가 아닌 자리는 seek-out-of-range 로 거절하고 재생에 넣지 않는다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		const fed = h.playback.events.length;
		for (const at of [3, -1, 1.5, Number.NaN]) expect(await nameOf(h.deck.seek(at))).toBe('seek-out-of-range');
		expect(h.playback.events).toHaveLength(fed);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});

	it('화면을 두기 전에 더 새 이동이 오면 앞 seek 는 seek-superseded 로 거절한다', async () => {
		const chunk = deferred<unknown>();
		const h = start({ chunk: (url) => (url.endsWith('/b.js') ? chunk.promise : undefined) });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		const first = watch(h.deck.seek(2));
		await flush();
		expect(first.end).toBe('pending');
		const second = watch(h.deck.seek(1));
		await flush();
		expect(first.end).toEqual({ name: 'seek-superseded', message: expect.any(String) });
		expect(second.end).toBe('resolved');
	});

	it('그 이동이 화면을 두지 못하고 실패하면 그 까닭의 ready-failed 로 거절한다', async () => {
		const h = start({ chunk: (url) => (url.endsWith('/b.js') ? Promise.reject(new Error('청크가 없다')) : undefined) });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		const sought = watch(h.deck.seek(2));
		await flush();
		expect(sought.end).toEqual({ name: 'ready-failed', message: expect.stringContaining('청크가 없다') });
		// 지금 구간을 불러오지 못했으면 화면을 바꾸지 않는다
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(await nameOf(h.deck.ready())).toBe('ready-failed');
	});

	it('지금 구간의 장면이 올라가다 던지면 화면을 두지 못한 것이라 그 까닭의 ready-failed 로 거절한다', async () => {
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
				[abs(`${GEN}/scenes/b.js`)]: {
					...fakeScene('b'),
					mount: () => {
						throw new Error('캔버스를 만들지 못했다');
					}
				}
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		const sought = watch(h.deck.seek(2));
		await flush();
		expect(sought.end).toEqual({ name: 'ready-failed', message: '지금 구간 s2(장면 b): 캔버스를 만들지 못했다' });
		expect(await nameOf(h.deck.ready())).toBe('ready-failed');
	});

	it('지금 구간의 장면이 그리다 던져도 화면을 두지 못한 것이라 그 까닭의 ready-failed 로 거절한다', async () => {
		let broken = false;
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => {
					if (broken) throw new Error('그리다 멈췄다');
				}),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(await nameOf(h.deck.ready())).toBe('resolved');
		broken = true;
		const sought = watch(h.deck.seek(1));
		await flush();
		expect(sought.end).toEqual({ name: 'ready-failed', message: '지금 구간 s1(장면 a): 그리다 멈췄다' });
		expect(await nameOf(h.deck.ready())).toBe('ready-failed');
	});

	it('화면에 있던 앞뒤 구간이 그리다 던져도 지금 구간을 그렸으면 seek 는 끝나고, 그 실패는 ready 가 받는다', async () => {
		let broken = false;
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
				[abs(`${GEN}/scenes/b.js`)]: {
					...fakeScene('b'),
					mount: (target: HTMLElement, input: Input) => ({
						...fakeScene('b').mount(target, input),
						update: () => {
							if (broken) throw new Error('그리다 멈췄다');
						}
					})
				}
			}
		});
		h.send(deckMessage(1, { at: 2 }));
		await flush();
		expect(await nameOf(h.deck.ready())).toBe('resolved');
		broken = true;
		const sought = watch(h.deck.seek(1));
		await flush();
		expect(sought.end).toBe('resolved');
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		const waiting = watch(h.deck.ready());
		await flush();
		expect(waiting.end).toEqual({ name: 'ready-failed', message: '뒤 구간 s2(장면 b): 그리다 멈췄다' });
	});

	it('그 이동을 시작한 뒤 재생과 어긋나 덱을 내리면 seek 는 기다리는 채로 남지 않고 deck-rejected 로 거절한다', async () => {
		const inner = fakePlayback();
		let broken = false;
		// 건너뛰기의 프레임을 낸 뒤 맞지 않는 닿은 자리를 낸다: 새 이동은 시작했고, 그 차례 안에 덱을 내린다
		const playback: FakePlayback = {
			...inner,
			stepPlayback: (state, event) => {
				const result = inner.stepPlayback(state, event);
				return broken && 'seek' in event ? { ...result, effects: [...result.effects, { arrived: -1 }] } : result;
			}
		};
		const h = start({ playback });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		broken = true;
		const sought = watch(h.deck.seek(2));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'deck-rejected', seq: 1, message: '재생이 낸 닿은 자리가 맞지 않다: -1' });
		expect(sought.end).toEqual({ name: 'deck-rejected', message: '재생이 낸 닿은 자리가 맞지 않다: -1' });
		expect(await nameOf(h.deck.ready())).toBe('deck-rejected');
	});

	it('그 이동을 시작하기 전에 재생과 어긋나 덱을 내리면 seek 는 자리 밖이 아니라 deck-rejected 로 거절한다', async () => {
		const inner = fakePlayback();
		let broken = false;
		const playback: FakePlayback = {
			...inner,
			stepPlayback: (state, event) => {
				if (broken) throw new TypeError('재생의 상태가 맞지 않다');
				return inner.stepPlayback(state, event);
			}
		};
		const h = start({ playback });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		broken = true;
		const sought = watch(h.deck.seek(2));
		await flush();
		expect(sought.end).toEqual({ name: 'deck-rejected', message: '재생이 사건을 받지 못했다: 재생의 상태가 맞지 않다' });
	});
});

describe('캡처 창구: 같은 자리로 다시 가기', () => {
	/** 모두 구간 a 인 덱. 자리마다 진행도가 다르다 */
	const ALL_A: TimelineJson = {
		...PLAN,
		stops: [
			{ segment: 0, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
			{ segment: 0, progress: 0.5, at: 0.8, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
			{ segment: 0, progress: 1, at: 1.6, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null }
		]
	};

	/**
	 * 입력이 바뀐 update 에만 새 약속을 돌려주는 장면(Svelte 어댑터처럼 입력이 같으면 효과가 다시 돌지 않는다). 돌려준 약속은 pending 에
	 * 차례로 쌓고, update 의 진행도는 updates 에 적는다
	 */
	const lazyScene = () => {
		const pending: ReturnType<typeof deferred<void>>[] = [];
		const updates: number[] = [];
		const scene = {
			scene: { id: 'a', version: 1 },
			configureMedia: () => {},
			mount: (target: HTMLElement, input: Input) => {
				let last = JSON.stringify(input);
				const p = target.ownerDocument.createElement('p');
				p.textContent = `a:${String(input.props.title)}`;
				target.append(p);
				return {
					update: (next: Input): Promise<void> | undefined => {
						updates.push(next.progress);
						const text = JSON.stringify(next);
						if (text === last) return undefined;
						last = text;
						const drawing = deferred<void>();
						pending.push(drawing);
						return drawing.promise;
					},
					destroy: () => p.remove()
				};
			}
		};
		return { scene, pending, updates };
	};

	const opened = async (lazy: ReturnType<typeof lazyScene>): Promise<Harness> => {
		const h = start({ heldFrames: true, expandDeck: () => ALL_A, chunks: { [abs(`${GEN}/scenes/a.js`)]: lazy.scene } });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		return h;
	};

	it('그리기가 끝나기 전에 같은 자리로 다시 가면, 두 번째 이동의 준비됨은 그 그리기가 끝난 뒤에 온다', async () => {
		const lazy = lazyScene();
		const h = await opened(lazy);
		const first = watch(h.deck.seek(1));
		await flush();
		expect(first.end).toBe('resolved');
		expect(lazy.pending).toHaveLength(1);
		const second = watch(h.deck.seek(1));
		const ready = watch(h.deck.ready());
		await passFrames(h);
		await passFrames(h);
		expect(second.end).toBe('resolved');
		expect(ready.end).toBe('pending');
		lazy.pending[0]?.resolve();
		await passFrames(h);
		expect(ready.end).toBe('resolved');
		expect(stops(h.replies).at(-1)).toEqual({ type: 'stop', seq: 1, at: 1 });
	});

	it('그리기가 끝나기 전에 다른 자리로 가면 새 그리기만 기다린다', async () => {
		const lazy = lazyScene();
		const h = await opened(lazy);
		const first = watch(h.deck.seek(1));
		await flush();
		expect(first.end).toBe('resolved');
		watch(h.deck.seek(2));
		const ready = watch(h.deck.ready());
		await passFrames(h);
		expect(lazy.pending).toHaveLength(2);
		expect(ready.end).toBe('pending');
		lazy.pending[1]?.resolve();
		await passFrames(h);
		// 앞 자리의 그리기는 아직 끝나지 않았다
		expect(ready.end).toBe('resolved');
		expect(stops(h.replies).at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
	});

	it('그리기가 끝난 자리로 다시 가면 그 구간을 다시 그린다', async () => {
		const lazy = lazyScene();
		const h = await opened(lazy);
		watch(h.deck.seek(1));
		await flush();
		lazy.pending[0]?.resolve();
		await passFrames(h);
		expect(await nameOf(h.deck.ready())).toBe('resolved');
		const before = lazy.updates.length;
		const again = watch(h.deck.seek(1));
		const ready = watch(h.deck.ready());
		await passFrames(h);
		expect(again.end).toBe('resolved');
		expect(lazy.updates.slice(before, before + 1)).toEqual([0.5]);
		expect(ready.end).toBe('resolved');
	});
});

describe('캡처 창구를 창에 둔다', () => {
	it('창의 __deck 에 stops·seek·ready·missing 을 둔다', async () => {
		const h = start();
		const win: Record<string, unknown> = {};
		installDeckWindow(win, h.deck);
		expect(win.__deck).toBe(h.deck);
		expect(Object.keys(h.deck).sort()).toEqual(['missing', 'ready', 'seek', 'stops']);
	});
});

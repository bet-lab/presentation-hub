import { describe, expect, it, vi } from 'vitest';
import {
	FLOW,
	GEN,
	PLAN,
	abs,
	cleanup,
	deckMessage,
	deferred,
	fakePlayback,
	fakeScene,
	flush,
	key,
	labelledMotions,
	passFrames,
	settledEvents,
	start,
	themeRoot,
	type Input
} from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

// 장면이 돌려준 그리기 약속(mount 의 ready, update 의 약속)을 이동이 어떻게 기다리는지: 준비됨이 기다리는 약속의 범위, 첫 그리기의
// 약속에 거는 처리의 수, 느린 약속에서 앞으로 재생의 CSS 움직임이 다시 흐르는 때, 실패로 답한 뒤 늦게 실패한 구간. 가짜와 띄우기는
// deck-player-harness.client.ts 에 있다.

const A = abs(`${GEN}/scenes/a.js`);
const B = abs(`${GEN}/scenes/b.js`);

/** props.title 을 <p> 로 그리는 장면. mount 가 ready 를 돌려줄 수 있고, update 는 updated(입력) 이 돌려준 것을 돌려준다 */
const sceneOf = (label: string, o: { ready?: Promise<void>; updated?: (input: Input) => void | Promise<void> } = {}) => ({
	scene: { id: label, version: 1 },
	configureMedia: () => {},
	mount: (target: HTMLElement, input: Input) => {
		const p = target.ownerDocument.createElement('p');
		p.textContent = `${label}:${String(input.props.title)}`;
		target.append(p);
		return {
			...(o.ready === undefined ? {} : { ready: o.ready }),
			update: (next: Input) => o.updated?.(next),
			destroy: () => p.remove()
		};
	}
});

/** 무대에 남은 구간의 글, 놓인 차례 */
const staged = (root: HTMLElement): (string | null)[] => [...root.children].map((stage) => stage.textContent);

/** 세 자리가 더 있는, 모두 구간 a 인 덱. 자리마다 같은 구간 안에서 800ms 간다 */
const ALONG_A: TimelineJson = {
	...PLAN,
	stops: [
		{ segment: 0, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
		{ segment: 0, progress: 0.25, at: 0.8, dur: 800, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
		{ segment: 0, progress: 0.5, at: 1.6, dur: 800, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
		{ segment: 0, progress: 1, at: 2.4, dur: 800, ease: 'ease-in-out', autoAfter: null, pageFrame: null }
	]
};

const STOP_0 = { type: 'stop', seq: 1, at: 0 };
const STOP_1 = { type: 'stop', seq: 1, at: 1 };

describe('준비됨이 기다리는 그리기 약속', () => {
	/** 자리 0 에 선 뒤 다음 키로 자리 1 까지 가서 머문다. 가는 도중의 update 하나(둘째)가 mid 를 돌려준다 */
	const arriveHolding = async (mid: Promise<void>) => {
		let updates = 0;
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			chunks: {
				[A]: sceneOf('a', {
					updated: () => {
						updates += 1;
						return updates === 2 ? mid : undefined;
					}
				}),
				[B]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		expect(h.replies).toEqual([STOP_0]);
		h.send(key('ArrowRight'));
		await flush();
		for (let i = 0; i < 10; i++) {
			h.advance(200);
			h.frame();
			await flush();
		}
		// 약속을 돌려준 프레임은 가는 도중의 것이고, 그 뒤 닿은 프레임과 머무는 프레임이 지났다
		const moved = h.playback.frames.filter((f) => f.move === 2);
		expect(moved.findIndex((f) => f.t === 1)).toBeGreaterThan(2);
		expect(moved.filter((f) => f.t === 1).length).toBeGreaterThan(2);
		expect(updates).toBeGreaterThan(4);
		return h;
	};

	it('이동 도중의 프레임에서 시작한 약속이 끝나기 전에는 닿아도 stop 이 없고, 끝나면 간다', async () => {
		const mid = deferred<void>();
		const h = await arriveHolding(mid.promise);
		expect(h.replies).toEqual([STOP_0]);
		expect(settledEvents(h)).toEqual([{ settled: 1, result: 'ready' }]);
		mid.resolve();
		await passFrames(h);
		expect(h.replies).toEqual([STOP_0, STOP_1]);
		expect(settledEvents(h)).toEqual([
			{ settled: 1, result: 'ready' },
			{ settled: 2, result: 'ready' }
		]);
	});

	it('이동 도중의 프레임에서 시작한 약속이 닿은 뒤 거절되면 그 이동은 stop-failed 이고, 마지막으로 그린 화면은 남는다', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		cleanup.push(() => errors.mockRestore());
		const mid = deferred<void>();
		const h = await arriveHolding(mid.promise);
		mid.reject(new Error('도중의 약속이 거절했다'));
		await passFrames(h);
		expect(h.replies).toEqual([STOP_0, { type: 'stop-failed', seq: 1, at: 1, message: '도중의 약속이 거절했다' }]);
		expect(staged(h.root)).toEqual(['a:하나', 'b:둘']);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(errors).not.toHaveBeenCalled();
	});

	it('이동 도중의 프레임에서 시작한 약속을 쥔 채 새 이동이 오면 앞 이동은 답하지 않는다', async () => {
		const mid = deferred<void>();
		const h = await arriveHolding(mid.promise);
		h.send(key('Home'));
		await passFrames(h);
		expect(h.replies).toEqual([STOP_0, STOP_0]);
		mid.resolve();
		await passFrames(h);
		expect(h.replies).toEqual([STOP_0, STOP_0]);
		expect(settledEvents(h)).toEqual([
			{ settled: 1, result: 'ready' },
			{ settled: 3, result: 'ready' }
		]);
	});

	it('준비됨을 기다리기 시작한 뒤 머무는 프레임의 update 가 돌려준 약속은 그 준비됨이 기다리지 않는다', async () => {
		let dwelling = false;
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			// 닿은 뒤 머무는 프레임의 update 는 끝나지 않는 약속을 돌려준다
			chunks: { [A]: sceneOf('a', { updated: () => (dwelling ? new Promise<void>(() => {}) : undefined) }), [B]: fakeScene('b') }
		});
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		h.send(key('ArrowRight'));
		await flush();
		for (let i = 0; i < 12; i++) {
			h.advance(200);
			h.frame();
			await flush();
			if (h.playback.frames.at(-1)?.t === 1) dwelling = true;
		}
		expect(h.replies).toEqual([STOP_0, STOP_1]);
	});
});

describe('첫 그리기의 약속', () => {
	it('끝나지 않는 준비 약속을 가진 구간을 프레임마다 update 해도, 그 약속에 거는 처리의 수는 프레임 수와 무관하다', async () => {
		/** 약속에 then 으로 처리가 달린 수를 센다(catch 도 then 을 부른다) */
		const watched = (promise: Promise<void>): { promise: Promise<void>; handlers(): number } => {
			let handlers = 0;
			const then = promise.then.bind(promise);
			Object.defineProperty(promise, 'then', {
				value: (fulfilled?: (value: void) => unknown, rejected?: (error: unknown) => unknown) => {
					handlers += 1;
					return then(fulfilled, rejected);
				}
			});
			return { promise, handlers: () => handlers };
		};
		const never = watched(new Promise<void>(() => {}));
		let updates = 0;
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			chunks: {
				[A]: sceneOf('a', {
					ready: never.promise,
					updated: () => {
						updates += 1;
					}
				}),
				[B]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		for (let i = 0; i < 3; i++) {
			h.advance(100);
			h.frame();
			await flush();
		}
		const early = { updates, handlers: never.handlers() };
		expect(early.handlers).toBeGreaterThan(0);
		// 가는 동안과 닿아 머무는 동안
		for (let i = 0; i < 30; i++) {
			h.advance(100);
			h.frame();
			await flush();
		}
		expect(h.playback.frames.at(-1)).toMatchObject({ move: 2, stop: 1, t: 1 });
		expect(never.handlers()).toBe(early.handlers);
		// 시간 넘김으로 답한 뒤에도 머무는 프레임은 이어진다
		h.fire(15_000);
		await flush();
		expect(h.replies.at(-1)).toMatchObject({ type: 'stop-failed', seq: 1, at: 1 });
		for (let i = 0; i < 30; i++) {
			h.advance(100);
			h.frame();
			await flush();
		}
		expect(updates).toBeGreaterThan(early.updates + 40);
		expect(never.handlers()).toBe(early.handlers);
	});

	it('올린 장면의 ready 를 읽다 던지면 그 구간의 실패다. 그 구간의 무대 틀과 장면 스타일을 거두고 stop-failed 로 답한다', async () => {
		const sceneStyles = (): number => document.head.querySelectorAll('link[data-scene-style="a"]').length;
		const destroyed: string[] = [];
		const thrower = {
			scene: { id: 'a', version: 1 },
			configureMedia: () => {},
			mount: (target: HTMLElement, input: Input) => {
				const p = target.ownerDocument.createElement('p');
				p.textContent = `a:${String(input.props.title)}`;
				target.append(p);
				return {
					get ready(): Promise<void> {
						throw new Error('ready 를 읽지 못한다');
					},
					update: () => {},
					destroy: () => {
						destroyed.push('a');
						p.remove();
					}
				};
			}
		};
		const h = start({ chunks: { [A]: thrower, [B]: fakeScene('b') } });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: 0, message: 'ready 를 읽지 못한다' }]);
		expect(staged(h.root)).toEqual(['b:둘']);
		expect(sceneStyles()).toBe(0);
		expect(destroyed).toEqual(['a']);
		h.close();
		expect(staged(h.root)).toEqual([]);
	});
});

describe('느린 그리기 약속과 앞으로 재생의 CSS 움직임', () => {
	/** update 가 slow 인 동안 끝나지 않은 약속을 돌려주는 장면 a 와, 그 약속들 */
	const slowScene = () => {
		const waits: ReturnType<typeof deferred<void>>[] = [];
		const state = { slow: false };
		const scene = sceneOf('a', {
			updated: () => {
				if (!state.slow) return undefined;
				const wait = deferred<void>();
				waits.push(wait);
				return wait.promise;
			}
		});
		return { scene, waits, state };
	};

	it('update 의 약속이 여러 프레임 뒤에 끝나도 그 이동 안에 움직임이 한 번 다시 흐르고, 그때 가장 새 프레임의 시각에 맞춘다', async () => {
		const m = labelledMotions();
		const a = slowScene();
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => ALONG_A,
			motions: m.motions,
			chunks: { [A]: a.scene, [B]: fakeScene('b') }
		});
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		expect(m.take('a')).toEqual(['a:spin.pause', 'a:spin.currentTime=0', 'a:still.currentTime=0']);
		a.state.slow = true;
		h.send(key('ArrowRight'));
		await flush();
		for (const ms of [16, 200, 200, 200]) {
			h.advance(ms);
			h.frame();
			await flush();
		}
		// 첫 프레임의 약속이 끝나기 전에 프레임 셋이 더 그려졌다. 아직 어느 약속도 끝나지 않아 움직임은 멈춰 있다
		expect(a.waits.length).toBeGreaterThan(3);
		expect(m.take('a')).toEqual([]);
		const latest = h.playback.frames.at(-1)?.time ?? Number.NaN;
		expect(latest).toBeGreaterThan(0.5);
		a.waits[0]?.resolve();
		await flush();
		const at = String(latest * 1000);
		expect(m.take('a')).toEqual(['a:spin.pause', `a:spin.currentTime=${at}`, `a:still.currentTime=${at}`, 'a:spin.play']);
		// 나머지 약속이 끝나고 프레임이 더 와도 그 이동에서는 다시 맞추거나 흐르게 하지 않는다
		for (const wait of a.waits) wait.resolve();
		await flush();
		a.state.slow = false;
		for (let i = 0; i < 6; i++) {
			h.advance(200);
			h.frame();
			await flush();
		}
		expect(h.replies.at(-1)).toEqual(STOP_1);
		expect(m.take('a')).toEqual([]);
	});

	it('약속을 쥔 채 그만둔 앞으로 가는 이동이 이어진 뒤의 앞으로 가는 이동은, 멈춰 있던 움직임을 가장 새 프레임의 시각에 맞춘 뒤 흐르게 한다', async () => {
		const m = labelledMotions();
		const a = slowScene();
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => ALONG_A,
			motions: m.motions,
			chunks: { [A]: a.scene, [B]: fakeScene('b') }
		});
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		m.take('a');
		// 앞으로 가는 이동 둘이 약속을 쥔 채 잇달아 그만둬진다. 그 사이 움직임은 자리 0 의 기준 시각에 멈춰 있다
		a.state.slow = true;
		h.send(key('ArrowRight'));
		await flush();
		for (const ms of [16, 100]) {
			h.advance(ms);
			h.frame();
			await flush();
		}
		h.send(key('ArrowRight'));
		await flush();
		h.advance(100);
		h.frame();
		await flush();
		expect(m.take('a')).toEqual([]);
		// 셋째 이동의 update 는 바로 끝난다. 그 첫 프레임의 시각(흐르던 0.2초)에 맞춘 뒤 흐르게 한다
		a.state.slow = false;
		h.send(key('ArrowRight'));
		await flush();
		expect(h.playback.frames.at(-1)).toMatchObject({ move: 4, stop: 3, t: 0, time: 0.2 });
		expect(m.take('a')).toEqual(['a:spin.pause', 'a:spin.currentTime=200', 'a:still.currentTime=200', 'a:spin.play']);
		// 그만둔 이동의 약속이 늦게 끝나도 다시 맞추지 않는다
		for (const wait of a.waits) wait.resolve();
		await flush();
		expect(m.take('a')).toEqual([]);
	});

	it('시간 넘김으로 답한 뒤 가장 새 약속이 거절돼 그대로 둔 구간은, 옛 약속이 늦게 끝나도 움직임을 맞추거나 흐르게 하지 않는다', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		cleanup.push(() => errors.mockRestore());
		const m = labelledMotions();
		const a = slowScene();
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => ALONG_A,
			motions: m.motions,
			chunks: { [A]: a.scene, [B]: fakeScene('b') }
		});
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		m.take('a');
		// 다음 키로 자리 1 에 닿는다. 그 이동의 update 는 모두 약속을 쥐고 있다
		a.state.slow = true;
		h.send(key('ArrowRight'));
		await flush();
		for (let i = 0; i < 6; i++) {
			h.advance(200);
			h.frame();
			await flush();
		}
		expect(h.playback.frames.at(-1)).toMatchObject({ move: 2, stop: 1, t: 1 });
		h.fire(15_000);
		await flush();
		expect(h.replies.at(-1)).toMatchObject({ type: 'stop-failed', seq: 1, at: 1 });
		expect(m.take('a')).toEqual([]);
		// 가장 새 약속이 거절된다. 화면은 그대로 두고 콘솔에 한 번 적는다
		a.waits.at(-1)?.reject(new Error('늦게 거절했다'));
		await flush();
		expect(errors).toHaveBeenCalledTimes(1);
		expect(staged(h.root)).toContain('a:하나');
		// 그 뒤 옛 약속이 끝나도 그 구간의 움직임은 건드리지 않는다
		a.waits[0]?.resolve();
		await flush();
		expect(m.take('a')).toEqual([]);
		expect(h.replies.filter((r) => typeof r === 'object' && r !== null && 'type' in r && r.type === 'stop-failed')).toHaveLength(1);
	});
});

describe('미리 올린 구간의 준비', () => {
	it('숨긴 구간의 첫 그리기가 끝나기 전에 들어가면 그 거절은 새 이동의 지금 구간에 한 번만 남는다', async () => {
		const ready = deferred<void>();
		const h = start({ chunks: { [A]: sceneOf('a'), [B]: sceneOf('b', { ready: ready.promise }) } });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		const node = h.root.querySelector('.ph-stage[inert]');
		expect(node?.textContent).toBe('b:둘');
		h.send(key('ArrowRight'));
		await flush();
		expect(h.root.querySelector('.ph-stage:not([inert])')).toBe(node);
		expect(h.replies).toEqual([]);
		ready.reject(new Error('둘째 그림을 읽지 못했다'));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: 2, message: '둘째 그림을 읽지 못했다' }]);
		expect(node?.isConnected).toBe(false);
	});
});

describe('실패로 답한 뒤 늦게 실패한 구간', () => {
	it.each<[string, readonly ['a' | 'b', 'a' | 'b']]>([
		['앞뒤 구간이 먼저, 지금 구간이 나중에', ['b', 'a']],
		['지금 구간이 먼저, 앞뒤 구간이 나중에', ['a', 'b']]
	])('%s 실패해도 두 구간을 모두 거두고 답은 stop-failed 하나다. 나중 실패는 콘솔에 한 번 적는다', async (_name, order) => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		cleanup.push(() => errors.mockRestore());
		const ready = { a: deferred<void>(), b: deferred<void>() };
		const h = start({ chunks: { [A]: sceneOf('a', { ready: ready.a.promise }), [B]: sceneOf('b', { ready: ready.b.promise }) } });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(staged(h.root)).toEqual(['a:하나', 'b:둘']);
		ready[order[0]].reject(new Error(`${order[0]} 가 준비되지 못했다`));
		await flush();
		expect(h.replies).toHaveLength(1);
		expect(h.replies[0]).toMatchObject({ type: 'stop-failed', seq: 1, at: 0 });
		expect(errors).not.toHaveBeenCalled();
		ready[order[1]].reject(new Error(`${order[1]} 가 준비되지 못했다`));
		await flush();
		expect(staged(h.root)).toEqual([]);
		expect(h.replies).toHaveLength(1);
		expect(errors).toHaveBeenCalledTimes(1);
		expect(settledEvents(h)).toEqual([{ settled: 1, result: 'failed' }]);
	});
});

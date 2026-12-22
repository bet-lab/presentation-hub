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
	isUpdate,
	key,
	labelledMotions,
	lastInput,
	passFrames,
	settledEvents,
	start,
	stops,
	themeRoot,
	ticks,
	updatingScene,
	type Input
} from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

// 재생의 효과 가운데 앞으로 재생(tick 과 프레임, 가시성, 구간을 넘을 때의 움직임)과 빠른 입력. 가짜와 띄우기는
// deck-player-harness.client.ts 에 있다.

describe('재생의 효과: 앞으로 재생', () => {
	it('앞으로 가는 동안 프레임마다 tick 을 넣고, 닿은 뒤 머무는 tick 이 이어져도 settle 은 한 번 끝나고 stop 은 하나다', async () => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		// 건너뛰어 선 자리에서는 tick 을 넣지 않는다
		expect(ticks(h)).toBe(0);
		expect(h.frames()).toBe(0);

		h.send(key('ArrowRight'));
		await flush();
		expect(h.frames()).toBe(1);
		// 자리 1 까지 800ms. 닿은 뒤에도 머무는 동안 시각이 흐르는 프레임이 온다
		for (let i = 0; i < 10; i++) {
			h.advance(200);
			h.frame();
			await flush();
		}
		expect(ticks(h)).toBe(10);
		expect(h.frames()).toBe(1);
		expect(stops(h.replies)).toEqual([
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(settledEvents(h)).toEqual([
			{ settled: 1, result: 'ready' },
			{ settled: 2, result: 'ready' }
		]);
		// 머무는 프레임은 시각만 바뀐 지금 구간만 update 한다(다음 구간 b 는 그대로다)
		const dwell = h.playback.frames.filter((f) => f.move === 2 && f.t === 1);
		expect(dwell.length).toBeGreaterThan(2);
		expect(h.updates.filter(isUpdate).map((u) => u.label)).not.toContain('b');
		expect(lastInput(h, 'a')?.time).toBe(dwell.at(-1)?.time);

		// 건너뛰면 tick 을 멈춘다
		h.send(key('Home'));
		await passFrames(h);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
		const after = ticks(h);
		h.frame();
		await flush();
		expect(ticks(h)).toBe(after);
		expect(h.frames()).toBe(0);
	});

	it('프레임은 온 차례대로, 기다릴 것이 없으면 그 차례 안에 그려진다', async () => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		const drawnTime = (): number | undefined => lastInput(h, 'a')?.time;
		h.send(key('ArrowRight'));
		// 키를 받은 그 차례에 첫 프레임을 그린다
		expect(drawnTime()).toBe(h.playback.frames.at(-1)?.time);
		for (const ms of [16, 200, 200, 200, 200, 200]) {
			h.advance(ms);
			h.frame();
			// tick 의 프레임도 그 차례에 그린다
			expect(drawnTime()).toBe(h.playback.frames.at(-1)?.time);
			await flush();
		}
		// 그린 시각은 온 차례대로 늘기만 한다
		const times = h.updates
			.filter(isUpdate)
			.filter((u) => u.label === 'a')
			.map((u) => u.input.time);
		expect(times).toEqual(times.toSorted((x, y) => x - y));
		expect(new Set(times).size).toBeGreaterThan(4);
	});

	it('같은 번호의 프레임은 불러오기를 다시 시작하지 않고, 다 불러오면 그때의 가장 새 프레임으로 올린다', async () => {
		const c = deferred<void>();
		const mounts: unknown[] = [];
		// 자리 1 은 구간 2(c). 정지 자리가 없는 구간 1 은 띄우지 않으므로 c 는 그 이동에서 처음 불러온다
		const jump: TimelineJson = {
			...PLAN,
			segments: [...PLAN.segments, { ...PLAN.segments[0], id: 's3', scene: 'c', seed: 33, props: { title: '셋' } }],
			stops: [
				{ segment: 0, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
				{ segment: 2, progress: 0, at: 5, dur: 1000, ease: 'ease-in-out', autoAfter: null, pageFrame: null }
			]
		};
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => jump,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: fakeScene('a', mounts),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b', mounts),
				[abs(`${GEN}/scenes/c.js`)]: fakeScene('c', mounts)
			},
			chunk: (url, real) => (url.endsWith('/scenes/c.js') ? c.promise.then(() => real) : undefined)
		});
		const scenes = {
			a: { js: `${GEN}/scenes/a.js`, css: [] },
			b: { js: `${GEN}/scenes/b.js`, css: [] },
			c: { js: `${GEN}/scenes/c.js`, css: [] }
		};
		h.send(deckMessage(1, { at: 0, scenes }));
		await passFrames(h);
		h.send(key('ArrowRight'));
		await flush();
		for (const ms of [16, 200, 200]) {
			h.advance(ms);
			h.frame();
			await flush();
		}
		expect(h.playback.frames.filter((f) => f.move === 2)).toHaveLength(4);
		expect(h.imported.filter((url) => url.endsWith('/scenes/c.js'))).toHaveLength(1);
		// c 를 불러오는 동안 화면은 그대로다
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		c.resolve();
		await flush();
		const cMounts = mounts.filter((m) => typeof m === 'object' && m !== null && Reflect.get(m, 'label') === 'c');
		expect(cMounts).toHaveLength(1);
		expect(cMounts[0]).toMatchObject({ input: { time: h.playback.frames.at(-1)?.time, phase: 'entering' } });
		expect(themeRoot(h.root).textContent).toBe('c:셋');
	});

	it('가는 중 update 가 거절되면 마지막으로 그린 화면에 서고 같은 이동에서 더 그리지 않으며, 닿으면 그 이동은 stop-failed 다', async () => {
		let updates = 0;
		const mounts: unknown[] = [];
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => {
					updates += 1;
					return updates === 2 ? Promise.reject(new Error('가는 중 update 가 거절했다')) : undefined;
				}, mounts),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		h.send(key('ArrowRight'));
		await flush();
		for (let i = 0; i < 3; i++) {
			h.advance(250);
			h.frame();
			await flush();
		}
		// 거절된 그리기가 화면을 바꾸다 말았을 수 있어, 마지막으로 그린 입력으로 한 번 더 그린다. 그 뒤 프레임은 a 를 건드리지 않는다
		expect(updates).toBe(3);
		expect([...h.root.children].map((stage) => [stage.textContent, stage.hasAttribute('inert')])).toEqual([['a:하나', false], ['b:둘', true]]);
		expect(mounts).toHaveLength(1);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		for (let i = 0; i < 3; i++) {
			h.advance(250);
			h.frame();
			await flush();
		}
		expect(updates).toBe(3);
		expect(mounts).toHaveLength(1);
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop-failed', seq: 1, at: 1, message: '가는 중 update 가 거절했다' }
		]);
		expect(settledEvents(h)).toEqual([
			{ settled: 1, result: 'ready' },
			{ settled: 2, result: 'failed' }
		]);
	});

	it.each<[string, () => Promise<void>]>([
		[
			'던지면',
			() => {
				throw new Error('머무는 중 update 가 던졌다');
			}
		],
		['거절하면', () => Promise.reject(new Error('머무는 중 update 가 거절했다'))]
	])('닿아 답한 뒤 머무는 동안 update 가 %s 화면과 답은 그대로 두고, 그 이동에서는 그 구간을 더 update 하지 않으며 콘솔에 한 번 적는다', async (_name, fail) => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		cleanup.push(() => errors.mockRestore());
		let failing = false;
		let updates = 0;
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => {
					updates += 1;
					return failing ? fail() : undefined;
				}),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		h.send(key('ArrowRight'));
		await flush();
		for (let i = 0; i < 8; i++) {
			h.advance(200);
			h.frame();
			await flush();
		}
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		// 머무는 동안의 다음 프레임부터 update 가 실패한다
		failing = true;
		const before = updates;
		for (let i = 0; i < 4; i++) {
			h.advance(200);
			h.frame();
			await flush();
		}
		expect(updates).toBe(before + 1);
		expect(errors).toHaveBeenCalledTimes(1);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(h.replies).toHaveLength(2);
		expect(settledEvents(h)).toEqual([
			{ settled: 1, result: 'ready' },
			{ settled: 2, result: 'ready' }
		]);
		// 다음 이동은 그 구간을 다시 update 한다
		failing = false;
		h.send(key('Home'));
		await passFrames(h);
		expect(updates).toBe(before + 2);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
		expect(errors).toHaveBeenCalledTimes(1);
	});

	it('문서가 숨은 사이에는 tick 을 보내지 않고, 다시 보이면 지금 자리의 기준 화면을 그린다', async () => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		h.send(key('ArrowRight'));
		await flush();
		for (const ms of [16, 400]) {
			h.advance(ms);
			h.frame();
			await flush();
		}
		expect(ticks(h)).toBe(2);
		expect(h.frames()).toBe(1);
		h.setHidden(true);
		// 숨으면 청한 프레임을 거두고 tick 을 넣지 않는다
		expect(h.frames()).toBe(0);
		h.advance(60_000);
		await flush();
		expect(ticks(h)).toBe(2);
		const before = h.playback.events.length;
		h.setHidden(false);
		await flush();
		// 다시 보이면 가던 자리(1)로 건너뛴다. 숨은 동안의 시간은 tick 으로 넣지 않는다
		expect(h.playback.events.slice(before)).toEqual([{ seek: 1 }]);
		await passFrames(h);
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(lastInput(h, 'a')).toMatchObject({ progress: 0.5, time: 0.8, phase: 'active' });
		expect(ticks(h)).toBe(2);
		expect(h.frames()).toBe(0);
		// 건너뛰어 선 자리에서는 숨었다 다시 보여도 할 일이 없다
		h.setHidden(true);
		h.setHidden(false);
		await flush();
		expect(h.playback.events.at(-1)).toEqual({ settled: 3, result: 'ready' });
		expect(h.replies).toHaveLength(2);
	});

	it('숨은 사이 온 다음 키는 첫 프레임만 그리고 tick 을 청하지 않으며, 다시 보이면 그 키가 가던 자리로 건너뛴다', async () => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		h.setHidden(true);
		h.send(key('ArrowRight'));
		await flush();
		expect(h.playback.frames.at(-1)).toMatchObject({ move: 2, stop: 1, t: 0 });
		expect(h.frames()).toBe(0);
		h.advance(5000);
		h.setHidden(false);
		await passFrames(h);
		expect(h.playback.events.filter((e) => 'seek' in e)).toEqual([{ seek: 0 }, { seek: 1 }]);
		expect(ticks(h)).toBe(0);
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 1, at: 1 }
		]);
	});

	it('가는 중에 theme 이 오면 가던 자리의 기준 화면을 그 테마로 그리고, 새 deck 이 오거나 닫으면 tick 을 멈춘다', async () => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		h.send(key('ArrowRight'));
		await flush();
		h.advance(16);
		h.frame();
		await flush();
		h.send({ type: 'theme', theme: 'default' });
		await passFrames(h);
		expect(h.playback.events.filter((e) => 'seek' in e)).toEqual([{ seek: 0 }, { seek: 1 }]);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 1 });
		expect(themeRoot(h.root).dataset.theme).toBe('default');
		expect(h.frames()).toBe(0);

		h.send(key('ArrowRight'));
		await flush();
		h.advance(16);
		h.frame();
		await flush();
		expect(h.frames()).toBe(1);
		h.send(deckMessage(2, { at: 0 }));
		await flush();
		const afterDeck = ticks(h);
		await passFrames(h);
		expect(ticks(h)).toBe(afterDeck);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 2, at: 0 });

		h.send(key('ArrowRight'));
		await flush();
		expect(h.frames()).toBe(1);
		h.close();
		expect(h.frames()).toBe(0);
		expect(h.timers()).toEqual([]);
	});

	it('숨겨 띄운 다음 구간은 기준 시각에 멈춰 있다가, 앞으로 가서 지금 구간이 되면 그 시각에서 다시 흐른다. 흐르게 하는 일은 이동마다 한 번이다', async () => {
		const m = labelledMotions();
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW, motions: m.motions });
		h.send(deckMessage(1, { at: 1 }));
		await passFrames(h);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		// 다음 구간 b 는 숨겨 띄운 채 그 첫 정지 자리(2)의 기준 시각에 멈춰 있다
		expect(m.take('b')).toEqual(['b:spin.pause', 'b:spin.currentTime=2250', 'b:still.currentTime=2250']);
		m.take('a');
		// 다음 키: 구간을 넘어 b 로 간다. b 는 멈춰 둔 그 시각에서 다시 흐른다(시각을 다시 넣지 않는다). 장면이 멈춰 둔 still 은 그대로다
		h.send(key('ArrowRight'));
		await flush();
		expect(m.take('b')).toEqual(['b:spin.play']);
		const reads = m.reads('b');
		// 가는 동안과 닿은 뒤 머무는 동안의 틱마다 b 를 update 한다. 그때마다 움직임 목록을 읽어 본 것을 기억하지만(끝나서 목록에서 빠질
		// 유한 애니메이션을 잡으려는 것이다), 그 이동에서 움직임을 다시 멈추거나 흐르게 하지 않는다
		for (let i = 0; i < 8; i++) {
			h.advance(250);
			h.frame();
			await flush();
		}
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(h.updates.filter(isUpdate).filter((u) => u.label === 'b').length).toBeGreaterThan(4);
		expect(m.take('b')).toEqual([]);
		expect(m.reads('b')).toBeGreaterThan(reads + 4);
	});

	it('앞으로 가는 이동에서 다음 구간이 미리 올라오기 전에 구간을 넘으면, 새로 올린 그 구간의 움직임을 그때 프레임의 시각에 맞춘 뒤 흐르게 한다', async () => {
		const m = labelledMotions();
		const b = deferred<void>();
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			motions: m.motions,
			chunk: (url, real) => (url.endsWith('/scenes/b.js') ? b.promise.then(() => real) : undefined)
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		// b 를 불러오는 동안 다음 키로 구간을 넘는다. b 가 올라오기 전까지 화면은 a 다
		h.send(key('ArrowRight'));
		await flush();
		for (const ms of [16, 250]) {
			h.advance(ms);
			h.frame();
			await flush();
		}
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(m.take('b')).toEqual([]);
		b.resolve();
		await flush();
		// 올린 b 는 그때 프레임의 시각(2.25초에서 0.25초 흐른 2.5초)에 맞춘 뒤 흐른다. 장면이 멈춰 둔 still 은 시각만 맞춘다
		expect(h.playback.frames.at(-1)).toMatchObject({ move: 2, stop: 2, time: 2.5 });
		expect(m.take('b')).toEqual(['b:spin.pause', 'b:spin.currentTime=2500', 'b:still.currentTime=2500', 'b:spin.play']);
	});

	it('앞으로 가며 흐르던 구간을 건너뛰기가 update 하는 사이 다음 키가 그 건너뛰기를 그만두게 하면, 새 앞으로 가는 이동은 그 구간을 그 프레임의 시각에 맞춘 뒤 흐르게 한다', async () => {
		// 자리 1·2 가 모두 구간 b 다. 자리 2 로는 같은 구간 안에서 500ms 간다
		const ON_B: TimelineJson = {
			...PLAN,
			stops: [
				{ segment: 0, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
				{ segment: 1, progress: 0.5, at: 2.25, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
				{ segment: 1, progress: 1, at: 3, dur: 500, ease: 'ease-in-out', autoAfter: null, pageFrame: null }
			]
		};
		const m = labelledMotions();
		// b 의 update 는 pending 이 있으면 그 약속을 한 번 돌려준다(장면의 update 가 아직 끝나지 않았다)
		let pending: Promise<void> | null = null;
		const late = deferred<void>();
		const b = {
			...fakeScene('b'),
			mount: (target: HTMLElement, input: Input) => {
				const mounted = fakeScene('b').mount(target, input);
				return {
					...mounted,
					update: (next: Input) => {
						mounted.update(next);
						const held = pending;
						pending = null;
						return held ?? undefined;
					}
				};
			}
		};
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => ON_B,
			motions: m.motions,
			chunks: { [abs(`${GEN}/scenes/a.js`)]: fakeScene('a'), [abs(`${GEN}/scenes/b.js`)]: b }
		});
		h.send(deckMessage(1, { at: 1 }));
		await passFrames(h);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(m.take('b')).toEqual(['b:spin.pause', 'b:spin.currentTime=2250', 'b:still.currentTime=2250']);
		// 다음 키: b 가 지금 구간인 채 앞으로 간다. b 는 멈춘 시각에서 흐른다
		h.send(key('ArrowRight'));
		await flush();
		h.advance(100);
		h.frame();
		await flush();
		expect(m.take('b')).toEqual(['b:spin.play']);
		// 이전 키(건너뛰기): b 를 자리 1 의 기준 화면으로 update 하지만 장면의 update 가 아직 끝나지 않아 아직 멈추지 않았다
		pending = late.promise;
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.playback.frames.at(-1)).toMatchObject({ stop: 1, t: 1 });
		expect(m.take('b')).toEqual([]);
		// 그 사이 다음 키가 건너뛰기를 그만두게 한다. 새 앞으로 가는 이동의 첫 프레임은 건너뛰어 선 자리 1 의 기준 시각(2.25초)이다. b 는
		// 앞 이동에서 그보다 더 흐른 채이므로, 그 시각에 다시 맞춘 뒤 흐르게 한다
		h.send(key('ArrowRight'));
		await flush();
		expect(h.playback.frames.at(-1)).toMatchObject({ stop: 2, t: 0, time: 2.25 });
		expect(m.take('b')).toEqual(['b:spin.pause', 'b:spin.currentTime=2250', 'b:still.currentTime=2250', 'b:spin.play']);
		// 그만둔 건너뛰기의 update 가 늦게 끝나도 b 를 다시 멈추지 않는다
		late.resolve();
		await flush();
		expect(m.take('b')).toEqual([]);
	});

	it('같은 구간이 잇단 두 앞으로 가는 이동의 지금 구간이면, 둘째 이동은 흐르던 움직임을 멈추거나 시각을 다시 넣지 않는다', async () => {
		// 세 자리가 모두 구간 a 다. 자리마다 같은 구간 안에서 800ms 간다
		const ALONG_A: TimelineJson = {
			...PLAN,
			stops: [
				{ segment: 0, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
				{ segment: 0, progress: 0.5, at: 0.8, dur: 800, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
				{ segment: 0, progress: 1, at: 1.6, dur: 800, ease: 'ease-in-out', autoAfter: null, pageFrame: null }
			]
		};
		const m = labelledMotions();
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => ALONG_A, motions: m.motions });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		expect(m.take('a')).toEqual(['a:spin.pause', 'a:spin.currentTime=0', 'a:still.currentTime=0']);
		h.send(key('ArrowRight'));
		await flush();
		expect(m.take('a')).toEqual(['a:spin.play']);
		// 자리 1 에 닿아 머문다
		for (let i = 0; i < 10; i++) {
			h.advance(200);
			h.frame();
			await flush();
		}
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 1 });
		// 머무는 중의 다음 키: a 가 다시 지금 구간인 앞으로 가는 이동이다. 흐르던 a 는 그대로 흐른다
		h.send(key('ArrowRight'));
		await flush();
		for (let i = 0; i < 10; i++) {
			h.advance(200);
			h.frame();
			await flush();
		}
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(h.updates.filter(isUpdate).filter((u) => u.label === 'a').length).toBeGreaterThan(4);
		expect(m.take('a')).toEqual([]);
	});
});

describe('재생의 효과: 빠른 입력', () => {
	/** FLOW 의 끝 구간에 자리 하나를 더 둔 덱. 자리 2 로 가는 이동은 구간을 넘고(전환), 자리 3 으로 가는 이동은 같은 구간 안이다 */
	const CROSSING: TimelineJson = {
		...PLAN,
		stops: [
			...FLOW.stops.slice(0, 2),
			{ segment: 1, progress: 0.5, at: 2.25, dur: 1000, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
			{ segment: 1, progress: 1, at: 3, dur: 500, ease: 'ease-in-out', autoAfter: null, pageFrame: null }
		]
	};

	it.each<[string, boolean, TimelineJson, number, string[], number, boolean, string]>([
		['정지 자리의 준비를 기다리는 사이 끝·이전·처음 키가 거듭 온다', false, FLOW, 0, ['End', 'ArrowLeft', 'Home'], 0, false, 'a:하나'],
		['구간을 넘어 가는(전환) 도중에 다음 키가 온다', true, CROSSING, 1, ['ArrowRight', 'ArrowRight'], 3, true, 'b:둘'],
		['가는 중에 이전 키가 온다', true, FLOW, 0, ['ArrowRight', 'ArrowLeft'], 0, false, 'a:하나']
	])('%s: 마지막 키의 자리 하나만 stop 으로 답하고, 앞 이동의 settle 은 재생에 돌려주지 않는다', async (_name, flowing, deck, from, codes, at, crossing, shown) => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing }), expandDeck: () => deck });
		h.send(deckMessage(1, { at: from }));
		await passFrames(h);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: from }]);
		for (const [i, code] of codes.entries()) {
			// 마지막 키를 보낼 때 가던 이동이 구간을 넘는 중(전환을 싣는 프레임)이었는지
			if (i === codes.length - 1) expect((h.playback.frames.at(-1)?.transition ?? null) !== null).toBe(crossing);
			h.send(key(code));
			await flush();
			h.advance(100);
			h.frame();
			await flush();
		}
		for (let i = 0; i < 10; i++) {
			h.advance(400);
			h.frame();
			await flush();
		}
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: from },
			{ type: 'stop', seq: 1, at }
		]);
		// 보이는 구간은 닿은 자리의 구간 하나다
		expect(themeRoot(h.root).textContent).toBe(shown);
		// settle 의 결과는 처음 자리와 마지막 이동의 것만 재생에 넣었다(앞 이동은 취소로 끝나 넣지 않는다)
		expect(settledEvents(h)).toHaveLength(2);
		expect(settledEvents(h).map((e) => ('result' in e ? e.result : null))).toEqual(['ready', 'ready']);
		expect(h.timers()).toEqual([]);
	});
});

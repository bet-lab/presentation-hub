import { describe, expect, it, vi } from 'vitest';
import {
	BOTH_THEMES,
	FLOW,
	FONT,
	GEN,
	PLAN,
	THEME_CSS,
	WAITING,
	abs,
	cleanup,
	deckMessage,
	deferred,
	fakePlayback,
	fakeScene,
	flush,
	key,
	lastInput,
	passFrames,
	settledEvents,
	start,
	stops,
	themeLinks,
	themeRoot,
	ticks,
	type FakePlayback,
	type Input,
	type ThemesJson
} from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

// 재생의 효과 가운데 답과 자동 진행, 그리고 이동마다의 테마 알림. 가짜와 띄우기는 deck-player-harness.client.ts 에 있다.

describe('재생의 효과: 답과 자동 진행', () => {
	it('arrived 때만 stop 으로 답한다', async () => {
		const inner = fakePlayback();
		let arrive = false;
		// 재생이 arrived 를 내지 않으면 준비됨이 ready 로 끝나도 stop 을 보내지 않는다
		const playback: FakePlayback = {
			...inner,
			stepPlayback: (state, event) => {
				const result = inner.stepPlayback(state, event);
				return arrive ? result : { state: result.state, effects: result.effects.filter((e) => !('arrived' in e)) };
			}
		};
		const h = start({ playback });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(settledEvents(h)).toEqual([{ settled: 1, result: 'ready' }]);
		expect(h.replies).toEqual([]);
		arrive = true;
		h.send(key('End'));
		await flush();
		expect(settledEvents(h)).toEqual([
			{ settled: 1, result: 'ready' },
			{ settled: 2, result: 'ready' }
		]);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 2 }]);
	});

	it('settled 가 timeout·failed 면 stop-failed 로 답하고 그 결과를 재생에 돌려준다', async () => {
		const late = start({ fontsReady: () => new Promise<void>(() => {}) });
		late.send(deckMessage(1, { at: 1 }));
		await flush();
		late.elapse();
		await flush();
		expect(late.replies).toEqual([
			{ type: 'stop-failed', seq: 1, at: 1, message: '15초 안에 준비되지 않았다(장면의 준비 약속, 문서의 글꼴, 프레임 둘)' }
		]);
		expect(settledEvents(late)).toEqual([{ settled: 1, result: 'timeout' }]);

		const broken = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: {
					...fakeScene('a'),
					mount: (target: HTMLElement, input: Input) => ({ ...fakeScene('a').mount(target, input), ready: Promise.reject(new Error('a 가 준비되지 못했다')) })
				},
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		broken.send(deckMessage(2, { at: 1 }));
		await flush();
		expect(broken.replies).toEqual([{ type: 'stop-failed', seq: 2, at: 1, message: 'a 가 준비되지 못했다' }]);
		expect(settledEvents(broken)).toEqual([{ settled: 1, result: 'failed' }]);
	});

	it('효과가 없는 키는 그리지도, 알리지도, 답하지도 않는다', async () => {
		const h = start();
		// 고른 테마(brand)가 세대에 없어 deck 에는 알림이 붙는다
		h.send(deckMessage(1, { at: 0, themes: { default: BOTH_THEMES.default ?? { css: '', fonts: [] } } }));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'theme-unavailable', seq: 1, theme: 'brand' },
			{ type: 'stop', seq: 1, at: 0 }
		]);
		const drawn = (): number[] => [h.mounts.length, h.updates.length, h.imported.length, h.fontCalls.length, themeLinks().length];
		const before = drawn();
		// 처음 자리에서 앞으로 가는 키
		for (const code of ['ArrowLeft', 'ArrowUp', 'PageUp']) h.send(key(code));
		await flush();
		expect(h.replies).toHaveLength(2);
		expect(drawn()).toEqual(before);

		h.send(key('End'));
		await flush();
		expect(h.replies).toHaveLength(4);
		const atEnd = drawn();
		// 끝 자리에서 다음으로 가는 키
		for (const code of ['ArrowRight', 'ArrowDown', 'Space', 'PageDown']) h.send(key(code));
		await flush();
		expect(h.replies).toHaveLength(4);
		expect(drawn()).toEqual(atEnd);
		expect(h.timers()).toEqual([]);
	});

	it('덱 밖의 at 은 deck-rejected 로 답하고 재생을 시작하지 않는다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 3 }));
		await flush();
		expect(h.replies).toEqual([{ type: 'deck-rejected', seq: 1, message: 'at 3 은 이 덱의 정지 자리(0–2) 밖이다' }]);
		expect(h.playback.starts).toEqual([]);
		// 덱이 없으니 키도 재생에 넣지 않는다
		h.send(key('ArrowRight'));
		await flush();
		expect(h.playback.events).toEqual([]);
		expect(h.replies).toHaveLength(1);
	});

	it('deck 은 펴 놓은 덱과 at, 지금 시각으로 재생을 시작하고 그 자리로 seek 을 넣는다', async () => {
		const h = start();
		h.advance(1234);
		h.send(deckMessage(1, { at: 2 }));
		await flush();
		expect(h.playback.starts).toEqual([{ at: 2, now: 1234 }]);
		expect(h.playback.events).toEqual([{ seek: 2 }, { settled: 1, result: 'ready' }]);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 2 }]);
	});

	it('재생의 처음 상태를 만들지 못하면 deck-rejected 로 답한다', async () => {
		const inner = fakePlayback();
		const h = start({
			playback: {
				...inner,
				initialPlayback: () => {
					throw new TypeError('편 덱의 꼴이 맞지 않다');
				}
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.replies).toEqual([{ type: 'deck-rejected', seq: 1, message: '재생을 시작하지 못했다: 편 덱의 꼴이 맞지 않다' }]);
		expect(h.mounts).toEqual([]);
	});

	it('재생이 사건을 받지 못하고 던지면 지금 자리로 stop-failed 를 답하고 덱을 없앤다', async () => {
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
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		broken = true;
		h.send(key('End'));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop-failed', seq: 1, at: 1, message: '재생이 사건을 받지 못했다: 재생의 상태가 맞지 않다' }
		]);
		// 덱이 없어져 다음 키는 버린다. 화면은 그대로다
		broken = false;
		h.send(key('Home'));
		await flush();
		expect(h.replies).toHaveLength(2);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});

	it('autoAfter 효과의 대기 시간이 지나면 autoDue 사건이 한 번 온다', async () => {
		const h = start({ expandDeck: () => WAITING });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		// 그 이동의 대기 하나가 그 ms 로 걸린다
		expect(h.timers()).toEqual([1500]);
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toEqual([]);
		h.fire(1500);
		await flush();
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toEqual([{ autoDue: 1 }]);
		// 재생이 다음 자리로 보냈다. 대기는 다 썼다
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(h.timers()).toEqual([]);
		h.elapse();
		await flush();
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toHaveLength(1);
	});

	it('건너뛰면 걸려 있던 autoAfter 타이머가 풀린다', async () => {
		const h = start({ expandDeck: () => WAITING });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(h.timers()).toEqual([1500]);
		h.send(key('Home'));
		await flush();
		expect(h.timers()).toEqual([]);
		// 풀린 대기는 늦게라도 오지 않는다
		h.elapse();
		await flush();
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toEqual([]);
		expect(stops(h.replies)).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 0 }
		]);
	});

	it('자동 진행을 기다리는 사이 다음 키나 새 deck 이 오거나 닫으면 대기를 푼다', async () => {
		const h = start({ expandDeck: () => WAITING });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		expect(h.timers()).toEqual([]);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });

		h.send(deckMessage(2, { at: 1 }));
		await flush();
		expect(h.timers()).toEqual([1500]);
		h.send(deckMessage(3, { at: 0 }));
		await flush();
		expect(h.timers()).toEqual([]);

		h.send(deckMessage(4, { at: 1 }));
		await flush();
		expect(h.timers()).toEqual([1500]);
		h.close();
		expect(h.timers()).toEqual([]);
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toEqual([]);
	});

	it('효과가 없는 키가 와도 걸려 있던 자동 진행의 대기는 그대로이고, 그 시간이 지나면 다음 자리로 간다', async () => {
		// 처음 자리(0)에 1.5초의 자동 진행 대기가 있는 덱
		const waitingAtStart: TimelineJson = { ...PLAN, stops: PLAN.stops.map((stop, i) => (i === 0 ? { ...stop, autoAfter: 1500 } : stop)) };
		const h = start({ expandDeck: () => waitingAtStart });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		expect(h.timers()).toEqual([1500]);
		// 처음 자리에서 앞으로 가는 키는 효과가 없다
		for (const code of ['ArrowLeft', 'ArrowUp', 'PageUp']) h.send(key(code));
		await flush();
		expect(h.playback.events.filter((e) => 'prev' in e)).toHaveLength(3);
		expect(h.replies).toHaveLength(1);
		expect(h.timers()).toEqual([1500]);
		h.fire(1500);
		await flush();
		// 그 대기는 처음 자리의 이동(번호 1)의 것이다
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toEqual([{ autoDue: 1 }]);
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(h.timers()).toEqual([]);
	});

	it('숨은 사이 자동 진행의 대기가 지나면 그 이동의 첫 프레임만 그리고 tick 을 청하지 않으며, 다시 보이면 가던 자리로 건너뛰어 그 자리의 stop 하나로 답한다', async () => {
		// FLOW 의 자리 1 에 1.5초의 자동 진행 대기가 있다. 자리 2 로 가는 이동은 구간을 넘는다
		const waiting: TimelineJson = { ...FLOW, stops: FLOW.stops.map((stop, i) => (i === 1 ? { ...stop, autoAfter: 1500 } : stop)) };
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => waiting });
		h.send(deckMessage(1, { at: 1 }));
		await passFrames(h);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(h.timers()).toEqual([1500]);
		h.setHidden(true);
		h.fire(1500);
		await flush();
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toEqual([{ autoDue: 1 }]);
		// 재생은 자리 2 로 가기 시작했다(첫 프레임 t = 0). 숨은 사이에는 프레임을 청하지 않고 답도 없다
		expect(h.playback.frames.at(-1)).toMatchObject({ move: 2, stop: 2, t: 0 });
		expect(h.frames()).toBe(0);
		expect(h.replies).toHaveLength(1);
		h.setHidden(false);
		await passFrames(h);
		// 가던 자리(2)로 건너뛰어 그 자리의 기준 화면을 그리고 stop 하나로 답한다. tick 은 한 번도 넣지 않았다
		expect(h.playback.events.filter((e) => 'seek' in e)).toEqual([{ seek: 1 }, { seek: 2 }]);
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 2 }
		]);
		expect(ticks(h)).toBe(0);
		expect(themeRoot(h.root).textContent).toBe('b:둘');
		expect(lastInput(h, 'b')?.time).toBe(2.25);
	});

	it('재생이 던져 덱을 없앤 뒤에도 새 deck 은 처음부터 다시 그리고 답하며, 그 덱의 키도 받는다', async () => {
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
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		broken = true;
		h.send(key('End'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop-failed', seq: 1, at: 1, message: '재생이 사건을 받지 못했다: 재생의 상태가 맞지 않다' });
		broken = false;
		h.send(deckMessage(2, { at: 0 }));
		await flush();
		expect(h.playback.starts).toHaveLength(2);
		expect(h.replies.slice(2)).toEqual([{ type: 'stop', seq: 2, at: 0 }]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		h.send(key('End'));
		await flush();
		expect(h.replies.slice(2)).toEqual([
			{ type: 'stop', seq: 2, at: 0 },
			{ type: 'stop', seq: 2, at: 2 }
		]);
		expect(themeRoot(h.root).textContent).toBe('b:둘');
	});

	it('준비됨이 프레임을 기다리는 동안 닫으면 답이 없다', async () => {
		const h = start({ heldFrames: true });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(h.frames()).toBe(1);
		expect(h.timers()).toEqual([15_000]);
		h.close();
		expect(h.frames()).toBe(0);
		expect(h.timers()).toEqual([]);
		expect(h.visibilityListeners()).toBe(0);
		h.frame();
		await flush();
		expect(h.replies).toEqual([]);
		expect(settledEvents(h)).toEqual([]);
	});

	it('시간 넘김으로 답한 뒤 늦게 온 거절은 화면도 답도 바꾸지 않는다', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		cleanup.push(() => errors.mockRestore());
		const ready = deferred<void>();
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: {
					...fakeScene('a'),
					mount: (target: HTMLElement, input: Input) => ({ ...fakeScene('a').mount(target, input), ready: ready.promise })
				},
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(h.timers()).toEqual([15_000]);
		h.elapse();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop-failed', seq: 1, at: 1, message: '15초 안에 준비되지 않았다(장면의 준비 약속, 문서의 글꼴, 프레임 둘)' }
		]);
		ready.reject(new Error('a 가 늦게 거절했다'));
		await flush();
		expect(h.replies).toHaveLength(1);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(settledEvents(h)).toEqual([{ settled: 1, result: 'timeout' }]);
		// 답으로 알릴 길이 없으므로 콘솔에 한 번 적는다
		expect(errors).toHaveBeenCalledTimes(1);
	});
});

describe('재생의 효과: 테마 알림', () => {
	/** 고른 테마(brand)가 세대에 없는 테마 목록. 덱은 default 로 그리고 theme-unavailable 을 알린다 */
	const ONLY_DEFAULT: ThemesJson = { default: { css: THEME_CSS.default, fonts: [FONT.default1] } };
	const unavailable = { type: 'theme-unavailable', seq: 1, theme: 'brand' };

	it('걸지 못한 테마의 덱에서 효과 없는 키 뒤 자동 진행으로 닿으면, 그 이동도 theme-unavailable 을 그 stop 보다 먼저 보낸다', async () => {
		// 처음 자리(0)에 1.5초의 자동 진행 대기가 있는 덱
		const waitingAtStart: TimelineJson = { ...PLAN, stops: PLAN.stops.map((stop, i) => (i === 0 ? { ...stop, autoAfter: 1500 } : stop)) };
		const h = start({ expandDeck: () => waitingAtStart });
		h.send(deckMessage(1, { at: 0, themes: ONLY_DEFAULT }));
		await flush();
		expect(h.replies).toEqual([unavailable, { type: 'stop', seq: 1, at: 0 }]);
		// 처음 자리의 앞 키는 효과가 없다. 답이 없고 자동 진행의 대기는 그대로 걸려 있다
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies).toHaveLength(2);
		expect(h.timers()).toEqual([1500]);
		h.fire(1500);
		await flush();
		expect(h.replies.slice(2)).toEqual([unavailable, { type: 'stop', seq: 1, at: 1 }]);
	});

	it('걸지 못한 테마의 덱에서 끝 자리에 머무는 중 효과 없는 다음 키 뒤 숨었다 보이면, 다시 그린 자리의 stop 보다 theme-unavailable 이 먼저 간다', async () => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		h.send(deckMessage(1, { at: 1, themes: ONLY_DEFAULT }));
		await passFrames(h);
		expect(h.replies).toEqual([unavailable, { type: 'stop', seq: 1, at: 1 }]);
		// 다음 키로 끝 자리(2)까지 간다. 그 이동도 알림을 stop 보다 먼저 보낸다
		h.send(key('ArrowRight'));
		await flush();
		for (let i = 0; i < 8; i++) {
			h.advance(250);
			h.frame();
			await flush();
		}
		expect(h.replies.slice(2)).toEqual([unavailable, { type: 'stop', seq: 1, at: 2 }]);
		// 끝 자리에 머무는 중의 다음 키는 효과가 없다
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies).toHaveLength(4);
		h.setHidden(true);
		h.setHidden(false);
		await passFrames(h);
		expect(h.playback.events.filter((e) => 'seek' in e)).toEqual([{ seek: 1 }, { seek: 2 }]);
		expect(h.replies.slice(4)).toEqual([unavailable, { type: 'stop', seq: 1, at: 2 }]);
	});

	it('걸지 못한 테마의 덱에서 끝 자리로 가는 중에 다음 키를 보내 그 이동이 끝나면, 그 키 뒤의 stop 바로 앞에 theme-unavailable 이 간다. 판정이 난 때에는 따로 보내지 않는다', async () => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		h.send(deckMessage(1, { at: 1, themes: ONLY_DEFAULT }));
		await passFrames(h);
		expect(h.replies).toEqual([unavailable, { type: 'stop', seq: 1, at: 1 }]);
		// 다음 키로 끝 자리(2)로 간다. 가는 중에 멈춘다
		h.send(key('ArrowRight'));
		await flush();
		for (let i = 0; i < 2; i++) {
			h.advance(250);
			h.frame();
			await flush();
		}
		const moving = h.playback.frames.at(-1);
		expect(moving).toMatchObject({ stop: 2 });
		expect(moving?.t).toBeLessThan(1);
		// 가는 중의 다음 키: 다음 자리가 없어 재생은 새 이동 없이 같은 번호로 그 이동을 끝낸다
		const sent = h.replies.length;
		h.send(key('ArrowRight'));
		await flush();
		expect(h.playback.frames.at(-1)).toMatchObject({ move: moving?.move, stop: 2, t: 1 });
		await passFrames(h);
		expect(h.replies.slice(sent)).toEqual([unavailable, { type: 'stop', seq: 1, at: 2 }]);
		// 가는 동안에는 이 이동의 테마 판정이 났어도 알림을 따로 보내지 않았다
		expect(sent).toBe(2);
	});

	it.each<[string, () => number]>([
		[
			'던지면',
			() => {
				throw new Error('진행도 포트가 던졌다');
			}
		],
		['0–1 밖을 돌려주면', () => 1.5]
	])('걸지 못한 테마로 한 번 선 뒤 진행도 포트가 %s, 그 이동의 stop-failed 바로 앞에 theme-unavailable 이 간다', async (_name, broken) => {
		let failing = false;
		const h = start({ moveProgress: (timeline, to) => (failing ? broken() : (timeline.stops[to]?.progress ?? 0)) });
		h.send(deckMessage(1, { at: 1, themes: ONLY_DEFAULT }));
		await flush();
		expect(h.replies).toEqual([unavailable, { type: 'stop', seq: 1, at: 1 }]);
		failing = true;
		h.send(key('Home'));
		await flush();
		expect(h.replies.slice(2)).toEqual([unavailable, { type: 'stop-failed', seq: 1, at: 0, message: expect.stringContaining('진행도') }]);
	});

	it('고른 테마를 바꾼 이동이 그 테마를 판정하기 전에 실패하면, 앞에 고른 테마의 알림은 그 stop-failed 앞에 붙이지 않는다', async () => {
		let failing = false;
		const h = start({
			moveProgress: (timeline, to) => {
				if (failing) throw new Error('진행도 포트가 던졌다');
				return timeline.stops[to]?.progress ?? 0;
			}
		});
		h.send(deckMessage(1, { at: 1, themes: ONLY_DEFAULT }));
		await flush();
		expect(h.replies).toEqual([unavailable, { type: 'stop', seq: 1, at: 1 }]);
		// default 를 고른다. 그 이동은 진행도를 얻지 못해 그리기 전에(테마를 판정하기 전에) 실패한다
		failing = true;
		h.send({ type: 'theme', theme: 'default' });
		await flush();
		expect(h.replies.slice(2)).toEqual([{ type: 'stop-failed', seq: 1, at: 1, message: '진행도를 얻지 못했다: 진행도 포트가 던졌다' }]);
		// 다시 brand 를 고르면 그 판정의 알림이 stop 앞에 간다
		failing = false;
		h.send({ type: 'theme', theme: 'brand' });
		await flush();
		expect(h.replies.slice(3)).toEqual([unavailable, { type: 'stop', seq: 1, at: 1 }]);
	});

	it('걸지 못한 테마의 덱이라도 덱을 내리는 실패(재생이 던짐)의 stop-failed 앞에는 알림을 붙이지 않는다', async () => {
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
		h.send(deckMessage(1, { at: 1, themes: ONLY_DEFAULT }));
		await flush();
		expect(h.replies).toEqual([unavailable, { type: 'stop', seq: 1, at: 1 }]);
		broken = true;
		h.send(key('End'));
		await flush();
		expect(h.replies.slice(2)).toEqual([{ type: 'stop-failed', seq: 1, at: 1, message: '재생이 사건을 받지 못했다: 재생의 상태가 맞지 않다' }]);
	});
});

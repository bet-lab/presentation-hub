import { describe, expect, it } from 'vitest';
import { Detail } from './deck.values.ts';
import type { StageEffects } from './effects.client.ts';
import { createReadiness } from './ready.client.ts';
import { SettleCancelled, SettleFailed, SettleTimedOut, Settled, type SettleResult } from './ready.model.ts';
import { settledJson } from './ready.wire.ts';

// 준비됨(settle): 이동 하나의 장면 약속과 글꼴 준비를 기다리고 프레임 둘을 지난다. 타이머·프레임·가시성·글꼴은 가짜이고
// 시험이 손으로 진행시킨다. 실제 시간을 기다리지 않는다.

const scene = (promise: Promise<unknown>, segment = '지금 구간 a') => ({ segment, promise });

const deferred = <T>(): { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void } => {
	let resolve: (value: T) => void = () => {};
	let reject: (error: unknown) => void = () => {};
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
};

/** 약속 사이의 일(마이크로태스크)을 다 흘린다 */
const tick = async (): Promise<void> => {
	for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};

type Fake = {
	effects: StageEffects;
	/** 걸린 타이머의 ms. 거둔 것과 부른 것은 빠진다 */
	timers(): number[];
	/** 걸린 타이머를 모두 부른다(한도가 지났다) */
	elapse(): void;
	/** 기다리는 프레임의 수. 거둔 것과 부른 것은 빠진다 */
	frames(): number;
	/** 기다리는 프레임을 모두 부른다(프레임 하나가 지났다) */
	frame(): void;
	/** 문서를 숨기고 가시성 바뀜을 알린다 */
	hide(): void;
	/** 가시성 바뀜을 듣는 수 */
	listeners(): number;
	/** 글꼴 준비를 물은 수 */
	fontAsks(): number;
	fonts: ReturnType<typeof deferred<void>>;
};

function fake(o: { hidden?: boolean; fontsReady?: boolean } = {}): Fake {
	let hidden = o.hidden ?? false;
	const timers: { ms: number; done(): void; live: boolean }[] = [];
	const frames: { done(): void; live: boolean }[] = [];
	const listeners = new Set<() => void>();
	const fonts = deferred<void>();
	if (o.fontsReady ?? true) fonts.resolve();
	let fontAsks = 0;
	return {
		effects: {
			now: () => 0,
			after: (ms, done) => {
				const timer = { ms, done, live: true };
				timers.push(timer);
				return () => {
					timer.live = false;
				};
			},
			frame: (done) => {
				const frame = { done, live: true };
				frames.push(frame);
				return () => {
					frame.live = false;
				};
			},
			hidden: () => hidden,
			onVisibilityChange: (listener) => {
				listeners.add(listener);
				return () => {
					listeners.delete(listener);
				};
			},
			fontsReady: () => {
				fontAsks += 1;
				return fonts.promise;
			}
		},
		timers: () => timers.filter((t) => t.live).map((t) => t.ms),
		elapse: () => {
			for (const timer of timers.filter((t) => t.live)) {
				timer.live = false;
				timer.done();
			}
		},
		frames: () => frames.filter((f) => f.live).length,
		frame: () => {
			for (const frame of frames.filter((f) => f.live)) {
				frame.live = false;
				frame.done();
			}
		},
		hide: () => {
			hidden = true;
			for (const listener of [...listeners]) listener();
		},
		listeners: () => listeners.size,
		fontAsks: () => fontAsks,
		fonts
	};
}

/** 약속의 결과를 끝나는 대로 적어 둔다. 아직이면 null 이다 */
function track(promise: Promise<SettleResult>): { result(): SettleResult | null } {
	let result: SettleResult | null = null;
	void promise.then((value) => {
		result = value;
	});
	return { result: () => result };
}

describe('settle', () => {
	it('settle 은 장면들의 약속과 fonts.ready 를 모두 기다린다', async () => {
		const f = fake({ fontsReady: false });
		const ready = createReadiness(f.effects);
		const a = deferred<void>();
		const b = deferred<void>();
		const done = track(ready.settle(1, [scene(a.promise), scene(b.promise, '뒤 구간 b')]));
		await tick();
		expect(done.result()).toBeNull();
		expect(f.timers()).toEqual([15_000]);

		a.resolve();
		f.fonts.resolve();
		await tick();
		// 장면 약속 하나가 남았다. 프레임은 약속과 글꼴이 다 끝난 뒤에 센다
		expect(done.result()).toBeNull();
		expect(f.frames()).toBe(0);

		b.resolve();
		await tick();
		expect(f.frames()).toBe(1);
		f.frame();
		await tick();
		// 첫 프레임이 지나도 아직이다. 둘째 프레임을 기다린다
		expect(done.result()).toBeNull();
		expect(f.frames()).toBe(1);
		f.frame();
		await tick();
		expect(done.result()).toBeInstanceOf(Settled);
		// 한도 타이머와 가시성 듣기를 남기지 않는다
		expect(f.timers()).toEqual([]);
		expect(f.listeners()).toBe(0);
	});

	it('글꼴 준비는 장면 약속이 모두 끝난 뒤에 묻는다(그린 화면이 쓰는 글꼴을 본다)', async () => {
		const f = fake();
		const a = deferred<void>();
		const done = track(createReadiness(f.effects).settle(1, [scene(a.promise)]));
		await tick();
		expect(f.fontAsks()).toBe(0);
		a.resolve();
		await tick();
		expect(f.fontAsks()).toBe(1);
		f.frame();
		await tick();
		f.frame();
		await tick();
		expect(done.result()).toBeInstanceOf(Settled);
	});

	it('글꼴 준비를 묻다가 던지면 그 까닭으로 실패다', async () => {
		const f = fake();
		const done = track(
			createReadiness({
				...f.effects,
				fontsReady: () => {
					throw new Error('글꼴 목록을 읽지 못했다');
				}
			}).settle(1, [])
		);
		await tick();
		const result = done.result();
		expect(result instanceof SettleFailed ? result.detail.text : null).toBe('글꼴 목록을 읽지 못했다');
	});

	it('장면 약속이 없어도 글꼴 준비와 프레임 둘을 기다린다', async () => {
		const f = fake({ fontsReady: false });
		const done = track(createReadiness(f.effects).settle(1, []));
		await tick();
		expect(f.frames()).toBe(0);
		f.fonts.resolve();
		await tick();
		f.frame();
		await tick();
		f.frame();
		await tick();
		expect(done.result()).toBeInstanceOf(Settled);
	});

	it('더 큰 이동 번호가 오면 앞 settle 은 cancelled 로 끝나고 화면을 바꾸지 않는다', async () => {
		const f = fake();
		const ready = createReadiness(f.effects);
		const a = deferred<void>();
		const first = track(ready.settle(1, [scene(a.promise)]));
		await tick();
		ready.begin(2);
		await tick();
		expect(first.result()).toBeInstanceOf(SettleCancelled);
		expect(f.timers()).toEqual([]);
		// 취소한 settle 은 그 뒤로 아무것도 하지 않는다. 약속이 끝나도 프레임을 기다리지 않는다
		a.resolve();
		await tick();
		expect(f.frames()).toBe(0);
		expect(f.listeners()).toBe(0);

		// 더 큰 번호의 settle 도 앞의 것을 취소한다. 지나간 번호의 settle 은 바로 취소로 끝난다
		const b = deferred<void>();
		const third = track(ready.settle(3, [scene(b.promise)]));
		const fourth = track(ready.settle(4, []));
		const late = track(ready.settle(3, []));
		await tick();
		expect(third.result()).toBeInstanceOf(SettleCancelled);
		expect(late.result()).toBeInstanceOf(SettleCancelled);
		f.frame();
		await tick();
		f.frame();
		await tick();
		expect(fourth.result()).toBeInstanceOf(Settled);
	});

	it('프레임을 기다리는 사이에 더 큰 이동 번호가 오면 그 프레임을 거두고 cancelled 로 끝난다', async () => {
		const f = fake();
		const ready = createReadiness(f.effects);
		const done = track(ready.settle(1, []));
		await tick();
		expect(f.frames()).toBe(1);
		expect(f.listeners()).toBe(1);
		ready.begin(2);
		await tick();
		expect(done.result()).toBeInstanceOf(SettleCancelled);
		expect(f.frames()).toBe(0);
		expect(f.listeners()).toBe(0);
	});

	it('15초를 넘으면 timeout', async () => {
		const f = fake();
		const ready = createReadiness(f.effects);
		const never = deferred<void>();
		const done = track(ready.settle(1, [scene(never.promise)]));
		await tick();
		expect(f.timers()).toEqual([15_000]);
		f.elapse();
		await tick();
		expect(done.result()).toBeInstanceOf(SettleTimedOut);
		// 늦게 끝나도 결과는 바뀌지 않고 프레임을 기다리지 않는다
		never.resolve();
		await tick();
		expect(done.result()).toBeInstanceOf(SettleTimedOut);
		expect(f.frames()).toBe(0);
	});

	it('한도에서 끝난 구간은 빼고 같은 구간의 약속들은 한 번만 알린다', async () => {
		const f = fake();
		const pending = [scene(Promise.resolve(), '앞 구간 first'), scene(deferred().promise), scene(deferred().promise)];
		const done = track(createReadiness(f.effects).settle(1, pending));
		await tick();
		f.elapse();
		await tick();
		expect(done.result()).toEqual(new SettleTimedOut(Detail.of('지금 구간 a')));
	});

	it.each(['a', 'b'])('시간을 넘긴 구간이 하나일 때만 구간 id를 알린다 (%s)', async (other) => {
		const f = fake();
		const pending = ['a', other].map((segmentId) => ({ segmentId, ...scene(deferred().promise, segmentId) }));
		const done = track(createReadiness(f.effects).settle(1, pending));
		f.elapse();
		await tick();
		const result = done.result();
		expect(result).toBeInstanceOf(SettleTimedOut);
		expect(result instanceof SettleTimedOut && result.waiting.segmentId).toBe(other === 'a' ? 'a' : undefined);
	});

	it('글꼴 준비가 끝나지 않으면 한도에서 timeout 이다', async () => {
		const f = fake({ fontsReady: false });
		const done = track(createReadiness(f.effects).settle(1, [scene(Promise.resolve())]));
		await tick();
		f.elapse();
		await tick();
		expect(done.result()).toEqual(new SettleTimedOut(Detail.of('문서의 글꼴')));
	});

	it('프레임을 기다리는 사이에 한도가 지나면 그 프레임을 거두고 timeout 이다', async () => {
		const f = fake();
		const done = track(createReadiness(f.effects).settle(1, []));
		await tick();
		expect(f.frames()).toBe(1);
		f.elapse();
		await tick();
		expect(done.result()).toEqual(new SettleTimedOut(Detail.of('프레임 둘')));
		expect(f.frames()).toBe(0);
		expect(f.listeners()).toBe(0);
	});

	it('문서가 숨어 있으면 프레임을 기다리지 않는다', async () => {
		const f = fake({ hidden: true, fontsReady: false });
		const a = deferred<void>();
		const done = track(createReadiness(f.effects).settle(1, [scene(a.promise)]));
		await tick();
		// 숨어 있어도 장면 약속과 글꼴은 기다린다
		a.resolve();
		await tick();
		expect(done.result()).toBeNull();
		f.fonts.resolve();
		await tick();
		expect(done.result()).toBeInstanceOf(Settled);
		expect(f.frames()).toBe(0);
		expect(f.timers()).toEqual([]);
	});

	it('프레임을 기다리는 사이에 문서가 숨어도 settle 이 끝난다', async () => {
		const f = fake();
		const done = track(createReadiness(f.effects).settle(1, []));
		await tick();
		f.frame();
		await tick();
		// 둘째 프레임을 기다리는 사이에 숨는다. 숨은 탭에서는 프레임이 오지 않는다
		expect(f.frames()).toBe(1);
		f.hide();
		await tick();
		expect(done.result()).toBeInstanceOf(Settled);
		expect(f.frames()).toBe(0);
		expect(f.listeners()).toBe(0);
		expect(f.timers()).toEqual([]);
	});

	it('장면 약속이 거절되면 실패다. 거절의 까닭이 실린다', async () => {
		const f = fake();
		const a = deferred<void>();
		const b = deferred<void>();
		const done = track(createReadiness(f.effects).settle(1, [scene(a.promise), scene(b.promise, '뒤 구간 b')]));
		b.reject(new Error('장면이 그리지 못했다'));
		await tick();
		const result = done.result();
		expect(result).toBeInstanceOf(SettleFailed);
		expect(result instanceof SettleFailed ? result.detail.text : null).toBe('장면이 그리지 못했다');
		expect(f.timers()).toEqual([]);
		expect(f.frames()).toBe(0);
	});

	it('취소가 시간 넘김·실패보다 앞선다(더 큰 번호가 온 뒤 앞 약속이 거절되어도 취소다)', async () => {
		const f = fake();
		const ready = createReadiness(f.effects);
		const a = deferred<void>();
		const done = track(ready.settle(1, [scene(a.promise)]));
		await tick();
		ready.begin(2);
		a.reject(new Error('늦은 거절'));
		f.elapse();
		await tick();
		expect(done.result()).toBeInstanceOf(SettleCancelled);
	});

	it('close 는 기다리는 settle 을 취소로 끝내고, 그 뒤의 settle 도 바로 취소다', async () => {
		const f = fake();
		const ready = createReadiness(f.effects);
		const done = track(ready.settle(1, [scene(new Promise<void>(() => {}))]));
		await tick();
		ready.close();
		const after = track(ready.settle(2, []));
		await tick();
		expect(done.result()).toBeInstanceOf(SettleCancelled);
		expect(after.result()).toBeInstanceOf(SettleCancelled);
		expect(f.timers()).toEqual([]);
		expect(f.frames()).toBe(0);
	});

	it('닫힌 뒤나 지나간 번호라 바로 취소로 끝나는 settle 도 넘겨받은 약속에 거절 처리를 단다', async () => {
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
		const f = fake();
		const ready = createReadiness(f.effects);
		ready.begin(2);
		const past = deferred<void>();
		const pastWatch = watched(past.promise);
		const late = track(ready.settle(1, [scene(pastWatch.promise)]));
		ready.close();
		const closed = deferred<void>();
		const closedWatch = watched(closed.promise);
		const after = track(ready.settle(3, [scene(closedWatch.promise)]));
		await tick();
		expect(late.result()).toBeInstanceOf(SettleCancelled);
		expect(after.result()).toBeInstanceOf(SettleCancelled);
		expect([pastWatch.handlers(), closedWatch.handlers()]).toEqual([1, 1]);
		// 늦게 거절되어도 처리된 거절이다(처리되지 않은 거절이면 시험 실행이 실패한다)
		past.reject(new Error('지나간 이동의 늦은 거절'));
		closed.reject(new Error('닫은 뒤의 늦은 거절'));
		await tick();
	});
});

describe('settledJson', () => {
	it('결과를 재생에 돌려줄 사건 { settled, result } 으로 쓴다', () => {
		expect(settledJson(3, new Settled())).toEqual({ settled: 3, result: 'ready' });
		expect(settledJson(3, new SettleCancelled())).toEqual({ settled: 3, result: 'cancelled' });
		expect(settledJson(4, new SettleTimedOut(Detail.of('프레임 둘')))).toEqual({ settled: 4, result: 'timeout' });
		expect(settledJson(5, new SettleFailed(Detail.of('까닭')))).toEqual({ settled: 5, result: 'failed' });
	});
});

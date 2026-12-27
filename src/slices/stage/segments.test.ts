import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Motion } from './animations.client.ts';
import { EmbedMode } from './boot.model.ts';
import { FontTimeout } from './deck.values.ts';
import { InvalidValue, Mode, Phase, Progress } from './scene-input.values.ts';
import { PlanRejected } from './deck.model.ts';
import { readPlan } from './deck-plan.wire.ts';
import { readFrame } from './frame.wire.ts';
import { createPlayer, type PlayerMessageEvent, type PlayerOptions, type PlayerWindow } from './player.client.ts';
import type { MoveProgress, PlaybackEffectJson, PlaybackEventJson, TimelineJson } from './ports.ts';
import { frameSegments, type Bend } from './segment.decide.ts';
import { EnteringLayer, Hidden, LeavingLayer, Visible } from './segment.model.ts';

// 무대가 한 프레임에서 띄우는 구간 셋(지금 구간과 그 앞뒤), 구간마다의 phase 와 보일지, 진행도 포트, 없는 장면의 상자.
// 창·효과 묶음·덱 펴기·진행도 포트·재생·장면 청크는 가짜다. 실제 시간을 기다리지 않는다.

const ORIGIN = 'http://hub.test';
const BASE = `${ORIGIN}/g/0123456789abcdef/player.html`;
const GEN = '/g/0123456789abcdef';
const abs = (path: string): string => `${ORIGIN}${path}`;

const segment = (index: number, scene: string): TimelineJson['segments'][number] => ({
	id: `s${index}`,
	scene,
	sceneFound: true,
	sceneVersion: 1,
	seed: index + 1,
	props: { title: `구간${index}` },
	range: [0, 1],
	enter: { kind: 'cut', dur: 0, ease: 'ease-in-out', params: null },
	continueFrom: null,
	morphCandidates: [],
	warnings: []
});
const stop = (seg: number, progress: number, at: number, pageFrame: TimelineJson['stops'][number]['pageFrame'] = null): TimelineJson['stops'][number] => ({
	segment: seg,
	progress,
	at,
	dur: 0,
	ease: 'ease-in-out',
	autoAfter: null,
	pageFrame
});

/** 구간 넷(장면 a·b·c·d). 구간 1 에는 정지 자리가 둘이다 */
const FOUR: TimelineJson = {
	canvas: { w: 1280, h: 800 },
	theme: 'default',
	segments: [segment(0, 'a'), segment(1, 'b'), segment(2, 'c'), segment(3, 'd')],
	stops: [stop(0, 0, 0), stop(1, 0.25, 1), stop(1, 0.75, 1.5), stop(2, 0, 2), stop(3, 1, 3)]
};

const SCENES = Object.fromEntries(['a', 'b', 'c', 'd'].map((id) => [id, { js: `${GEN}/scenes/${id}.js`, css: [] }]));

const deckMessage = (seq: number, at: number, scenes: Record<string, unknown> = SCENES) => ({
	type: 'deck',
	seq,
	deck: { v: 1, id: 'segments' },
	sceneMetas: { scenes: [] },
	scenes,
	themes: { default: { css: `${GEN}/themes/default/theme-22222222.css`, fonts: [] } },
	at
});
const key = (code: string) => ({ type: 'key', code, shiftKey: false });

// ---------- 가짜 ----------

type Input = { progress: number; time: number; props: Readonly<Record<string, unknown>>; phase: string; seed: number };
type Log = { mounts: { label: string; input: Input }[]; updates: { label: string; input: Input }[]; destroys: string[]; live: number[] };

/** props.title 을 <p> 로 그리고 mount·update·destroy 를 적는다. ready 가 주면 그 장면의 n 번째 mount 의 준비 약속이다 */
const fakeScene = (label: string, log: Log, ready: (label: string, nth: number) => Promise<void> | undefined) => ({
	scene: { id: label, version: 1 },
	configureMedia: () => {},
	mount: (target: HTMLElement, input: Input) => {
		log.mounts.push({ label, input });
		log.live.push(log.mounts.length - log.destroys.length);
		const p = target.ownerDocument.createElement('p');
		p.textContent = `${label}:${String(input.props.title)}`;
		target.append(p);
		return {
			ready: ready(label, log.mounts.filter((m) => m.label === label).length),
			update: (next: Input) => {
				log.updates.push({ label, input: next });
			},
			destroy: () => {
				log.destroys.push(label);
				log.live.push(log.mounts.length - log.destroys.length);
				p.remove();
			}
		};
	}
});

const deferred = <T>(): { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void } => {
	let resolve: (value: T) => void = () => {};
	let reject: (error: unknown) => void = () => {};
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
};

const flush = async (): Promise<void> => {
	for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

const fontTimeout = (): FontTimeout => {
	const parsed = FontTimeout.parse(15_000);
	if (parsed instanceof InvalidValue) throw new Error('한도가 아니다');
	return parsed;
};

type Harness = Log & {
	root: HTMLElement;
	replies: unknown[];
	send(data: unknown): void;
	progressCalls: { timeline: TimelineJson; to: number; t: number }[];
	/** 걸린 타이머의 ms. 거둔 것과 부른 것은 빠진다 */
	timers(): number[];
	/** 걸린 타이머를 모두 부른다(한도가 지났다) */
	elapse(): void;
	/** 움직임을 맞춘 무대의 글(장면의 테마 뿌리마다), 맞춘 차례 */
	held: string[];
};

type StartOptions = {
	timeline?: TimelineJson;
	moveProgress?: MoveProgress;
	/** 장면 청크를 불러오는 약속을 바꾼다. real 은 가짜 장면이다. undefined 면 그대로 */
	chunk?: (id: string, real: unknown) => Promise<unknown> | undefined;
	styleLoaded?: (link: HTMLLinkElement) => Promise<void>;
	ready?: (label: string, nth: number) => Promise<void> | undefined;
};

const KEY_EVENTS: Readonly<Record<string, PlaybackEventJson>> = {
	ArrowRight: { next: true },
	ArrowLeft: { prev: true },
	Home: { first: true },
	End: { last: true }
};

/**
 * 재생의 가짜. 다음·앞·처음·끝·seek 은 그 자리의 기준 화면으로 바로 간다(이동 번호를 올린 t = 1 의 프레임과 settle). 다음 자리나 앞
 * 자리가 없으면 효과가 없다. tick 은 효과가 없고, 기다리는 이동의 settled 가 ready 면 arrived 다. 이 파일은 구간 셋만 본다
 */
function instantPlayback(): Pick<PlayerOptions, 'initialPlayback' | 'stepPlayback' | 'keyCommand'> {
	let stops: TimelineJson['stops'] = [];
	let move = 0;
	let stop = 0;
	let awaiting: number | null = null;
	const go = (index: number): PlaybackEffectJson[] => {
		const at = stops[index];
		if (at === undefined) return [];
		move += 1;
		stop = index;
		awaiting = move;
		return [{ frame: { move, stop, t: 1, time: at.at, transition: null } }, { settle: move }];
	};
	const step = (event: PlaybackEventJson): PlaybackEffectJson[] => {
		if ('seek' in event) return go(event.seek);
		if ('next' in event) return go(stop + 1);
		if ('prev' in event) return stop === 0 ? [] : go(stop - 1);
		if ('first' in event) return go(0);
		if ('last' in event) return go(stops.length - 1);
		if (!('settled' in event) || event.settled !== awaiting) return [];
		awaiting = null;
		return event.result === 'ready' ? [{ arrived: stop }] : [];
	};
	return {
		initialPlayback: (timeline, at) => {
			stops = timeline.stops;
			move = 0;
			stop = at;
			awaiting = null;
			return null;
		},
		stepPlayback: (state, event) => ({ state, effects: step(event) }),
		keyCommand: (key) => KEY_EVENTS[key.code] ?? null
	};
}

let cleanup: Array<() => void> = [];
afterEach(() => {
	for (const f of cleanup) f();
	cleanup = [];
	document.head.replaceChildren();
	document.body.replaceChildren();
});

function start(o: StartOptions = {}): Harness {
	const listeners = new Set<(event: PlayerMessageEvent) => void>();
	const replies: unknown[] = [];
	const parent = { postMessage: (message: unknown) => replies.push(message) };
	const win: PlayerWindow = {
		parent,
		location: { href: BASE, origin: ORIGIN },
		innerWidth: 1280,
		innerHeight: 800,
		devicePixelRatio: 1,
		addEventListener: (type: 'message' | 'resize', listener: (event: PlayerMessageEvent) => void) => {
			if (type === 'message') listeners.add(listener);
		},
		removeEventListener: (type: 'message' | 'resize', listener: (event: PlayerMessageEvent) => void) => {
			if (type === 'message') listeners.delete(listener);
		}
	};
	const root = document.createElement('div');
	document.body.append(root);
	const log: Log = { mounts: [], updates: [], destroys: [], live: [] };
	const ready = o.ready ?? (() => undefined);
	const chunks = new Map(['a', 'b', 'c', 'd'].map((id) => [abs(`${GEN}/scenes/${id}.js`), { id, scene: fakeScene(id, log, ready) }]));
	const progressCalls: Harness['progressCalls'] = [];
	const timers: { ms: number; done(): void; live: boolean }[] = [];
	const held: string[] = [];
	// 무대(장면의 테마 뿌리)마다 @keyframes 애니메이션이 하나 있다. 기준 시각에 맞추면(시각을 넣으면) 그 무대의 글을 held 에 적는다
	const spins = new WeakMap<HTMLElement, Motion>();
	const spinOf = (target: HTMLElement): Motion => {
		const known = spins.get(target);
		if (known !== undefined) return known;
		let playState: AnimationPlayState = 'running';
		const made: Motion = {
			get currentTime() {
				return null;
			},
			set currentTime(value) {
				if (value !== null) held.push(target.textContent ?? '');
			},
			get playState() {
				return playState;
			},
			pause: () => {
				playState = 'paused';
			},
			play: () => {
				playState = 'running';
			},
			finish: () => {}
		};
		spins.set(target, made);
		return made;
	};
	const timeline = o.timeline ?? FOUR;
	const player = createPlayer({
		root,
		win,
		resolver: (ref) => ref,
		importChunk: (url) => {
			const chunk = chunks.get(url);
			if (chunk === undefined) return Promise.reject(new Error(`없는 청크: ${url}`));
			return o.chunk?.(chunk.id, chunk.scene) ?? Promise.resolve(chunk.scene);
		},
		readFile: () => Promise.resolve(),
		styleLoaded: o.styleLoaded ?? (async () => {}),
		fontLoaded: async () => {},
		dropFonts: () => {},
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
				let live = true;
				void Promise.resolve().then(() => {
					if (live) done();
				});
				return () => {
					live = false;
				};
			},
			hidden: () => false,
			onVisibilityChange: () => () => {},
			fontsReady: () => Promise.resolve()
		},
		fontTimeout: fontTimeout(),
		mode: new EmbedMode(),
		fullscreen: { supported: () => false, active: () => false, enter: () => {}, leave: () => {}, onChange: () => () => {} },
		wake: { supported: () => false, request: () => Promise.reject(new Error('화면을 켜 둘 수 없는 브라우저에 청했다')) },
		copyText: () => Promise.reject(new Error('클립보드가 없는 문서다')),
		motions: (target) => ({ list: () => [spinOf(target)], isKeyframes: () => true, isTransition: () => false }),
		expandDeck: () => timeline,
		moveProgress: (given, to, t) => {
			progressCalls.push({ timeline: given, to, t });
			if (o.moveProgress !== undefined) return o.moveProgress(given, to, t);
			const at = given.stops[to];
			if (at === undefined) throw new RangeError(`정지 자리 번호가 덱 밖이다: ${to}`);
			return at.progress;
		},
		ease: (_name, t) => t,
		...instantPlayback()
	});
	cleanup.push(player.close);
	return {
		root,
		replies,
		send: (data) => {
			for (const listener of listeners) listener({ data, origin: ORIGIN, source: parent });
		},
		progressCalls,
		timers: () => timers.filter((t) => t.live).map((t) => t.ms),
		elapse: () => {
			for (const timer of timers.filter((t) => t.live)) {
				timer.live = false;
				timer.done();
			}
		},
		held,
		...log
	};
}

/** 무대 뿌리 아래 구간마다의 무대. 보이는지와 그 안의 글을 덱 차례가 아니라 놓인 차례로 적는다 */
const stages = (root: HTMLElement): { text: string; hidden: boolean }[] =>
	[...root.querySelectorAll<HTMLElement>(':scope > .ph-stage')].map((stage) => ({
		text: stage.textContent ?? '',
		hidden: stage.hasAttribute('inert') && stage.style.opacity === '0'
	}));
const visibleText = (root: HTMLElement): string[] => stages(root).filter((s) => !s.hidden).map((s) => s.text);

const planOf = (timeline: TimelineJson) => {
	const plan = readPlan(timeline);
	if (plan instanceof PlanRejected) throw new Error(plan.detail.text);
	return plan;
};
const progressOf = (raw: number): Progress => {
	const progress = Progress.parse(raw);
	if (progress instanceof InvalidValue) throw new Error('진행도가 아니다');
	return progress;
};
const frameOf = (json: Parameters<typeof readFrame>[0]) => {
	const frame = readFrame(json);
	if (frame instanceof InvalidValue) throw new Error('프레임이 아니다');
	return frame;
};
/** 이징을 거치지 않는 굽힘 */
const straight: Bend = (_ease, t) => t;
const PHASES: [string, Phase][] = [
	['entering', Phase.entering()],
	['active', Phase.active()],
	['leaving', Phase.leaving()],
	['idle', Phase.idle()]
];
const phaseName = (phase: Phase): string => PHASES.find(([, p]) => phase.is(p))?.[0] ?? '모름';

/** 값과 그 안의 객체·배열을 모두 얼린다. 얼린 값을 고치면 던진다(모듈은 엄격 모드다) */
const deepFreeze = <T>(value: T): T => {
	if (typeof value === 'object' && value !== null) {
		for (const inner of Object.values(value)) deepFreeze(inner);
		Object.freeze(value);
	}
	return value;
};

// ---------- 시험 ----------

describe('구간 셋', () => {
	it.each(['한 번', '연타'])('이전 입력(%s)으로 들어간 구간이 첫 준비를 거절하면 마지막 활성 노드와 시각을 되살린다', async (how) => {
		const middle = deferred<void>();
		const arrival = deferred<void>();
		const rapid = how === '연타';
		const h = start({
			chunk: (id, real) => rapid && id === 'c' ? middle.promise.then(() => real) : undefined,
			ready: (id, nth) => id === (rapid ? 'b' : 'c') && nth === 1 ? arrival.promise : undefined
		});
		h.send(deckMessage(1, 4));
		await flush();
		const first = h.root.querySelector('.ph-stage:not([inert])');
		expect(first?.textContent).toBe('d:구간3');
		h.send(key('ArrowLeft'));
		if (rapid) h.send(key('ArrowLeft'));
		await flush();
		expect(visibleText(h.root)).toEqual([rapid ? 'b:구간1' : 'c:구간2']);
		middle.resolve();
		await flush();
		expect(h.replies).toEqual([]);
		// 이웃을 벗어나도 문서에 남아 다른 숨은 구간처럼 쉰다
		expect(first?.isConnected).toBe(true);
		expect(h.updates.filter((m) => m.label === 'd').at(-1)?.input).toMatchObject({ phase: 'idle', time: 3 });
		const held = h.held.length;
		arrival.reject(new Error('이전 도착 거절'));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: rapid ? 2 : 3, message: '이전 도착 거절' }]);
		expect(h.root.querySelector('.ph-stage:not([inert])')).toBe(first);
		expect(visibleText(h.root)).toEqual(['d:구간3']);
		expect(h.destroys).not.toContain('d');
		expect(h.held.slice(held)).toContain('d:구간3');
		expect([...h.mounts, ...h.updates].filter((m) => m.label === 'd').at(-1)?.input)
			.toMatchObject({ phase: 'active', time: 3, progress: 1 });
		h.send(key('ArrowRight'));
		await flush();
		expect(visibleText(h.root)).toEqual([rapid ? 'c:구간2' : 'd:구간3']);
		h.send(key('ArrowLeft'));
		await flush();
		expect(visibleText(h.root)).toEqual([rapid ? 'b:구간1' : 'c:구간2']);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: rapid ? 2 : 3 });
		expect(Math.max(...h.live)).toBe(3);
		expect(h.timers()).toEqual([]);
	});

	it.each(['성공', '거절', '이전', '시간 초과', '이웃 거절'])('이웃을 벗어난 첫 무대도 세어 세 장면까지만 올린다. 도착 준비 %s', async (outcome) => {
		const middle = deferred<void>();
		const arrival = deferred<void>();
		const neighbor = deferred<void>();
		const h = start({
			timeline: { ...FOUR, stops: FOUR.stops.filter((_, i) => i !== 2) },
			chunk: (id, real) => id === 'b' ? middle.promise.then(() => real) : undefined,
			ready: (id, nth) => {
				if (id === 'c' && nth === 1) return arrival.promise;
				if (id === 'b' && nth === 1) return neighbor.promise;
			}
		});
		h.send(deckMessage(1, 0));
		await flush();
		const first = h.root.querySelector('.ph-stage');
		h.send(key('ArrowRight'));
		h.send(key('ArrowRight'));
		await flush();
		expect(visibleText(h.root)).toEqual(['c:구간2']);
		expect(h.mounts.map((m) => m.label)).toEqual(['a', 'c', 'd']);
		middle.resolve();
		await flush();
		expect(h.live).toEqual([1, 2, 3]);
		expect(h.replies).toEqual([]);
		if (outcome === '이전') h.send(key('ArrowLeft'));
		if (outcome === '시간 초과') h.elapse();
		if (outcome === '성공' || outcome === '이웃 거절') arrival.resolve();
		else if (outcome === '거절') arrival.reject(new Error('도착 준비 거절'));
		await flush();
		if (outcome === '거절') {
			expect(h.root.querySelector('.ph-stage:not([inert])')).toBe(first);
			expect(visibleText(h.root)).toEqual(['a:구간0']);
			expect(h.replies).toEqual([expect.objectContaining({ type: 'stop-failed', at: 2, message: '도착 준비 거절' })]);
		} else {
			expect(h.live.slice(0, 5)).toEqual([1, 2, 3, 2, 3]);
			expect(h.mounts.map((m) => m.label)).toContain('b');
			// 이전으로 돌아가면 그 무대가 다시 이웃이다. 거두지 않고 이어 쓴다
			expect(h.destroys.filter((label) => label === 'a')).toHaveLength(outcome === '이전' ? 0 : 1);
			if (outcome === '시간 초과') expect(h.replies).toEqual([expect.objectContaining({ type: 'stop-failed', at: 2 })]);
			else expect(h.replies).toEqual([]);
		}
		if (outcome === '성공') {
			neighbor.resolve();
			await flush();
			expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 2 }]);
			expect(visibleText(h.root)).toEqual(['c:구간2']);
		} else if (outcome === '이웃 거절') {
			neighbor.reject(new Error('이웃 준비 거절'));
			await flush();
			expect(h.replies).toEqual([expect.objectContaining({
				type: 'stop-failed', at: 2, message: expect.stringMatching(/구간 1.*장면 b.*이웃 준비 거절/)
			})]);
			expect(visibleText(h.root)).toEqual(['c:구간2']);
		}
		if (outcome !== '이전') h.send(key('ArrowLeft'));
		arrival.resolve();
		neighbor.resolve();
		await flush();
		expect(visibleText(h.root)).toEqual(['b:구간1']);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 1 });
		h.send(key('ArrowRight'));
		await flush();
		expect(visibleText(h.root)).toEqual(['c:구간2']);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		h.send(key('Home'));
		await flush();
		expect(visibleText(h.root)).toEqual(['a:구간0']);
		expect(Math.max(...h.live)).toBe(3);
		expect(h.live.at(-1)).toBe(2);
		expect(h.timers()).toEqual([]);
	});

	it('숨긴 구간은 초점·재생을 막고, 같은 영상이 드러났을 때만 재생을 허용한다', async () => {
		const h = start();
		h.send(deckMessage(1, 0));
		await flush();
		const next = h.root.querySelector('.ph-stage[inert] .ph-theme');
		if (next === null) throw new Error('다음 구간이 없다');
		const video = document.createElement('video');
		const pause = vi.spyOn(video, 'pause').mockImplementation(() => {});
		Object.defineProperty(video, 'paused', { value: false });
		next.append(video);
		video.dispatchEvent(new Event('play'));
		expect(pause).toHaveBeenCalledTimes(1);
		h.send(key('ArrowRight'));
		await flush();
		expect(next.closest('[inert]')).toBeNull();
		video.dispatchEvent(new Event('play'));
		expect(pause).toHaveBeenCalledTimes(1);
		h.send(key('Home'));
		await flush();
		expect(pause).toHaveBeenCalledTimes(2);
		h.send(key('End'));
		await flush();
		expect(next.isConnected).toBe(false);
		video.dispatchEvent(new Event('play'));
		expect(pause).toHaveBeenCalledTimes(2);
	});

	it('지금 구간이 바뀌면 앞·지금·다음만 남기고 나머지를 destroy 한다', async () => {
		const h = start();
		// 정지 자리 3 은 구간 2(c). 앞 구간 1(b)·다음 구간 3(d)을 함께 띄우고, 구간 0(a)은 띄우지 않는다
		h.send(deckMessage(1, 3));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 3 }]);
		// 지금 구간을 먼저 올리고 앞뒤 구간을 불러오는 대로 올린다
		expect(h.mounts.map((m) => m.label)).toEqual(['c', 'b', 'd']);
		expect(stages(h.root)).toHaveLength(3);
		expect(visibleText(h.root)).toEqual(['c:구간2']);
		// 처음(구간 0)으로 가면 셋은 a·b 다. c·d 는 destroy 하고, b 는 남아 다시 올리지 않는다
		h.send(key('Home'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
		// 보이던 c 는 a 를 올린 뒤에 거둔다
		expect(h.destroys).toEqual(['d', 'c']);
		expect(Math.max(...h.live)).toBe(3);
		expect(h.mounts.map((m) => m.label)).toEqual(['c', 'b', 'd', 'a']);
		expect(stages(h.root)).toHaveLength(2);
		expect(visibleText(h.root)).toEqual(['a:구간0']);
	});

	it('앞 구간은 마지막 정지 자리의, 다음 구간은 첫 정지 자리의 기준 화면으로 띄운다', async () => {
		const h = start();
		h.send(deckMessage(1, 0));
		await flush();
		// 구간 1(b)의 첫 정지 자리: 진행도 0.25, 기준 시각 1초
		expect(h.mounts.find((m) => m.label === 'b')?.input).toMatchObject({ progress: 0.25, time: 1, phase: 'idle', seed: 2 });
		h.send(deckMessage(2, 3));
		await flush();
		// 구간 1(b)의 마지막 정지 자리: 진행도 0.75, 기준 시각 1.5초
		expect(h.mounts.filter((m) => m.label === 'b').at(-1)?.input).toMatchObject({ progress: 0.75, time: 1.5, phase: 'idle' });
	});

	it('같은 구간 안에서 옮기면 앞뒤 구간은 입력이 같아 다시 그리지 않고, 지금 구간만 update 한다', async () => {
		const h = start();
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.mounts.map((m) => m.label)).toEqual(['b', 'a', 'c']);
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(h.mounts).toHaveLength(3);
		expect(h.updates.map((u) => [u.label, u.input.progress, u.input.phase])).toEqual([['b', 0.75, 'active']]);
		expect(h.destroys).toEqual([]);
	});

	it('phase 는 들어오는 구간 entering, 지금 active, 나가는 구간 leaving, 미리 띄운 구간 idle 이다', () => {
		const plan = planOf(FOUR);
		const progress = progressOf(0.5);
		// 전환이 없으면 지금 구간(정지 자리 3 의 구간 2)은 active, 앞뒤는 idle
		const still = frameSegments(plan, frameOf({ stop: 3, t: 1, time: 2, transition: null }), progress, straight, Mode.edit());
		expect(still.map((d) => [d.segment.index.value, phaseName(d.input.phase)])).toEqual([
			[1, 'idle'],
			[2, 'active'],
			[3, 'idle']
		]);
		// 구간 0 에서 구간 2 로 오는 전환: 나가는 구간 0 은 leaving, 들어오는 구간 2 는 entering, 앞뒤는 idle
		const moving = frameSegments(plan, frameOf({ stop: 3, t: 0.5, time: 2, transition: { from: 0, t: 0.5 } }), progress, straight, Mode.edit());
		expect(moving.map((d) => [d.segment.index.value, phaseName(d.input.phase)])).toEqual([
			[0, 'leaving'],
			[1, 'idle'],
			[2, 'entering'],
			[3, 'idle']
		]);
		// 지금 구간은 받은 진행도와 프레임의 시각을 쓴다
		expect(moving.find((d) => d.segment.index.value === 2)?.input.progress.value).toBe(0.5);
	});

	it('전환이 없으면 지금 구간만 보이고 미리 띄운 구간은 숨긴다. 전환 중에도 미리 띄운 구간은 숨긴다', () => {
		const plan = planOf(FOUR);
		const progress = progressOf(0.5);
		const still = frameSegments(plan, frameOf({ stop: 3, t: 1, time: 2, transition: null }), progress, straight, Mode.edit());
		expect(still.map((d) => d.visibility.constructor)).toEqual([Hidden, Visible, Hidden]);
		// 구간 0 에서 구간 2 로 오는 전환: 나가는 구간과 들어오는 구간은 겹쳐 놓고(그 모양은 transition.test.ts), 앞뒤 구간은 숨긴다
		const moving = frameSegments(plan, frameOf({ stop: 3, t: 0.5, time: 2, transition: { from: 0, t: 0.5 } }), progress, straight, Mode.edit());
		expect(moving.map((d) => d.visibility.constructor)).toEqual([LeavingLayer, Hidden, EnteringLayer, Hidden]);
	});
});

describe('진행도 포트', () => {
	it('FrameJson 의 stop·t 로 MoveProgress 포트를 불러 진행도를 얻는다', async () => {
		const h = start({ moveProgress: () => 0.375 });
		h.send(deckMessage(1, 2));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 2 }]);
		// 정지 자리의 기준 화면은 그 자리에 닿은 프레임(t = 1)이다. 펴는 함수가 돌려준 덱을 그대로 넘긴다
		expect(h.progressCalls).toHaveLength(1);
		expect(h.progressCalls[0]?.timeline).toBe(FOUR);
		expect(h.progressCalls[0]).toMatchObject({ to: 2, t: 1 });
		// 지금 구간(b)은 포트의 진행도, 앞뒤 구간은 편 덱의 기준 화면이다
		expect(h.mounts.map((m) => [m.label, m.input.progress])).toEqual([
			['b', 0.375],
			['a', 0],
			['c', 0]
		]);
	});

	it('포트가 0–1 밖의 진행도를 돌려주면 그리지 않고 stop-failed 로 답한다', async () => {
		const h = start({ moveProgress: () => 1.5 });
		h.send(deckMessage(1, 2));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: 2, message: expect.stringContaining('1.5') }]);
		expect(h.mounts).toEqual([]);
	});

	it('정지 자리가 없는 덱은 진행도 포트를 부르지 않고 deck-rejected 로 답한다', async () => {
		const h = start({ timeline: { ...FOUR, stops: [] } });
		h.send(deckMessage(1, 0));
		await flush();
		// 거절의 글은 그 조건을 그대로 말한다(at 이 덱 밖이라는 글이 아니다)
		expect(h.replies).toEqual([{ type: 'deck-rejected', seq: 1, message: '이 덱에는 정지 자리가 하나도 없다' }]);
		expect(h.progressCalls).toEqual([]);
		expect(h.mounts).toEqual([]);
	});
});

describe('없는 장면', () => {
	it('없는 장면의 구간은 장면 id 를 적은 상자로 그린다', async () => {
		const h = start();
		const withoutB = Object.fromEntries(Object.entries(SCENES).filter(([id]) => id !== 'b'));
		h.send(deckMessage(1, 1, withoutB));
		await flush();
		// 그 정지 자리는 상자를 그린 채 stop 으로 답한다. 앞뒤 구간(a·c)은 장면으로 띄운다
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(h.mounts.map((m) => m.label)).toEqual(['a', 'c']);
		expect(visibleText(h.root)).toEqual(['슬라이드 코드가 없습니다: b']);
		const box = h.root.querySelector('.ph-stage > .ph-theme > [data-missing-scene="b"]');
		expect(box?.textContent).toBe('슬라이드 코드가 없습니다: b');
		// 다른 구간으로 가면 상자는 앞 구간으로 숨고, 둘 넘게 떨어지면 뗀다
		h.send(key('End'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 4 });
		expect(h.root.querySelector('[data-missing-scene]')).toBeNull();
	});
});

describe('쪽 틀', () => {
	/** 구간 0·1·3 은 쪽 틀이 있고(구간 1 에는 출처 줄), 구간 2 는 쪽 틀을 껐다 */
	const FRAMED: TimelineJson = {
		...FOUR,
		stops: [
			stop(0, 0, 0, { page: 1, source: null }),
			stop(1, 0.25, 1, { page: 2, source: '기상청, 2024' }),
			stop(1, 0.75, 1.5, { page: 2, source: '기상청, 2024' }),
			stop(2, 0, 2),
			stop(3, 1, 3, { page: 4, source: null })
		]
	};
	/** 무대마다의 테마 뿌리. 놓인 차례다 */
	const themesOf = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(':scope > .ph-stage > .ph-theme')];
	/** 테마 뿌리 하나의 쪽 틀 층 전부. 층은 테마 뿌리의 그림자 트리에 든다 */
	const layersIn = (theme: HTMLElement | null | undefined): Element[] => [...(theme?.shadowRoot?.querySelectorAll('.ph-page-frame') ?? [])];
	/** 구간마다의 무대에 그린 것: 장면의 글, 쪽 번호, 출처 줄. 놓인 차례다 */
	const drawn = (root: HTMLElement): { scene: string; page: string | null; source: string | null }[] =>
		themesOf(root).map((theme) => ({
			scene: theme.querySelector(':scope > p')?.textContent ?? '',
			page: layersIn(theme).at(0)?.querySelector(':scope > .ph-page-number')?.textContent ?? null,
			source: layersIn(theme).at(0)?.querySelector(':scope > .ph-page-source')?.textContent ?? null
		}));

	it('띄운 구간마다 그 구간의 쪽 번호와 출처 줄을 테마 뿌리 안, 장면이 그린 것 위에 그린다. 쪽 틀을 끈 구간에는 그리지 않는다', async () => {
		const h = start({ timeline: FRAMED });
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(drawn(h.root)).toEqual([
			{ scene: 'b:구간1', page: '2', source: '기상청, 2024' },
			{ scene: 'a:구간0', page: '1', source: null },
			{ scene: 'c:구간2', page: null, source: null }
		]);
		// 어느 구간이든 테마 뿌리의 자식은 장면이 그린 것뿐이다. 층은 그림자 트리에 들고, 쪽 틀을 끈 구간에는 그림자 뿌리도 없다
		const themes = themesOf(h.root);
		expect(themes.map((theme) => theme.children.length)).toEqual([1, 1, 1]);
		expect(themes.map((theme) => layersIn(theme).length)).toEqual([1, 1, 0]);
		expect(themes.map((theme) => theme.shadowRoot === null)).toEqual([false, false, true]);
		// 층은 장면이 그린 것을 보이는 slot 뒤에 놓여 그 위에 겹친다
		expect([...(themes[0]?.shadowRoot?.children ?? [])].map((el) => el.localName)).toEqual(['slot', 'div']);
		expect(themes[0]?.shadowRoot?.lastElementChild?.className).toBe('ph-page-frame');
	});

	it('같은 구간 안에서 옮기면 그려 둔 쪽 틀을 그대로 두고, 구간을 넘으면 그 구간의 쪽 틀이 구간과 함께 보이고 숨는다', async () => {
		const h = start({ timeline: FRAMED });
		h.send(deckMessage(1, 1));
		await flush();
		const layerOfB = layersIn(themesOf(h.root).at(0)).at(0);
		expect(layerOfB).toBeDefined();
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		// 새로 그린 같은 꼴의 층이 아니라 그려 둔 바로 그 층이다
		const kept = layersIn(themesOf(h.root).at(0));
		expect(kept).toHaveLength(1);
		expect(kept.at(0)).toBe(layerOfB);
		// 쪽 틀을 끈 구간 2(c)로 넘어가면 보이는 무대에 쪽 틀이 없다. 구간 1(b)과 구간 3(d)은 제 쪽 틀을 단 채 숨어 있다
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 3 });
		const shown = [...h.root.querySelectorAll<HTMLElement>(':scope > .ph-stage')].filter((stage) => !stage.hasAttribute('inert'));
		expect(shown.map((stage) => stage.textContent)).toEqual(['c:구간2']);
		expect(drawn(h.root).map((d) => [d.scene, d.page])).toEqual([
			['b:구간1', '2'],
			['c:구간2', null],
			['d:구간3', '4']
		]);
	});

	it('쪽 틀은 정지 자리의 값이다. 한 구간의 두 자리가 다른 쪽 틀을 실으면 옮길 때 그 자리의 것으로 바꿔 그린다', async () => {
		const perStop: TimelineJson = {
			...FOUR,
			segments: [segment(0, 'a')],
			stops: [stop(0, 0, 0, { page: 1, source: '앞 자리' }), stop(0, 0.5, 0.5, { page: 1, source: '뒤 자리' }), stop(0, 1, 1)]
		};
		const h = start({ timeline: perStop });
		h.send(deckMessage(1, 0));
		await flush();
		expect(drawn(h.root)).toEqual([{ scene: 'a:구간0', page: '1', source: '앞 자리' }]);
		h.send(key('ArrowRight'));
		await flush();
		expect(drawn(h.root)).toEqual([{ scene: 'a:구간0', page: '1', source: '뒤 자리' }]);
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(drawn(h.root)).toEqual([{ scene: 'a:구간0', page: null, source: null }]);
		expect(h.mounts).toHaveLength(1);
	});

	/**
	 * 그릴 때마다 제 자리(target)를 통째로 비우고 다시 그리는 장면. mount 와 update 에서 그렇게 그리고, late 를 주면 그 약속이
	 * 끝날 때(준비가 늦게 끝나는 장면) 한 번 더 그렇게 그린다
	 */
	const redrawingScene = (label: string, late?: Promise<void>) => ({
		scene: { id: label, version: 1 },
		configureMedia: () => {},
		mount: (target: HTMLElement, input: Input) => {
			const paint = (now: Input): void => {
				const p = target.ownerDocument.createElement('p');
				p.textContent = `${label}:${String(now.props.title)}`;
				target.replaceChildren(p);
			};
			paint(input);
			return { ready: late?.then(() => paint(input)), update: paint, destroy: () => target.replaceChildren() };
		}
	});
	/** 보이는 무대(숨기지 않은 구간)에 그린 것 */
	const shownDraw = (root: HTMLElement): ReturnType<typeof drawn> =>
		drawn(root).filter((_, index) => !root.querySelectorAll(':scope > .ph-stage')[index]?.hasAttribute('inert'));

	it('장면이 update 마다 제 자리를 통째로 비우고 다시 그려도, 그 구간의 쪽 틀이 남는다. 다른 구간을 거쳐 돌아와도 같다', async () => {
		const h = start({ timeline: FRAMED, chunk: (id) => (id === 'b' ? Promise.resolve(redrawingScene('b')) : undefined) });
		const framed = [{ scene: 'b:구간1', page: '2', source: '기상청, 2024' }];
		h.send(deckMessage(1, 1));
		await flush();
		expect(shownDraw(h.root)).toEqual(framed);
		// 같은 구간의 다음 자리: update 가 자리를 비우고 다시 그린다
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(shownDraw(h.root)).toEqual(framed);
		// 쪽 틀을 끈 구간으로 갔다가 돌아온다
		h.send(key('ArrowRight'));
		await flush();
		expect(shownDraw(h.root)).toEqual([{ scene: 'c:구간2', page: null, source: null }]);
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(shownDraw(h.root)).toEqual(framed);
		// 층은 하나이고, 장면의 자리에는 장면이 다시 그린 것만 있다
		const theme = [...h.root.querySelectorAll<HTMLElement>(':scope > .ph-stage:not([inert]) > .ph-theme')].at(0);
		expect(layersIn(theme)).toHaveLength(1);
		expect(theme?.innerHTML).toBe('<p>b:구간1</p>');
	});

	it('제 자리에 자식이 하나만 남게 지켜보는 장면과 다투지 않는다. 그 장면이 볼 변화를 만들지 않는다', async () => {
		/** 지켜보는 쪽이 불린 횟수. 다툼이 끝없이 돌지 않게 열두 번에서 끊는다 */
		let calls = 0;
		const guarding = {
			scene: { id: 'b', version: 1 },
			configureMedia: () => {},
			mount: (target: HTMLElement, input: Input) => {
				const p = target.ownerDocument.createElement('p');
				p.textContent = `b:${String(input.props.title)}`;
				target.replaceChildren(p);
				const guard = new MutationObserver(() => {
					calls += 1;
					if (calls >= 12) guard.disconnect();
					if (target.children.length !== 1 || target.firstElementChild !== p) target.replaceChildren(p);
				});
				guard.observe(target, { childList: true });
				return { update: () => {}, destroy: () => guard.disconnect() };
			}
		};
		const h = start({ timeline: FRAMED, chunk: (id) => (id === 'b' ? Promise.resolve(guarding) : undefined) });
		h.send(deckMessage(1, 1));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(calls).toBe(0);
		expect(shownDraw(h.root)).toEqual([{ scene: 'b:구간1', page: '2', source: '기상청, 2024' }]);
	});

	it('준비가 늦게 끝나는 장면이 그때 제 자리를 비우고 다시 그려도, 닿았다고 알린 화면에 쪽 틀이 있다', async () => {
		const late = deferred<void>();
		const h = start({ timeline: FRAMED, chunk: (id) => (id === 'b' ? Promise.resolve(redrawingScene('b', late.promise)) : undefined) });
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.replies).toEqual([]);
		late.resolve();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(shownDraw(h.root)).toEqual([{ scene: 'b:구간1', page: '2', source: '기상청, 2024' }]);
	});

	it('쪽 틀이 없는 덱의 무대에는 쪽 틀 층이 없다', async () => {
		const h = start();
		h.send(deckMessage(1, 1));
		await flush();
		expect(themesOf(h.root).map((theme) => theme.shadowRoot)).toEqual([null, null, null]);
		expect(h.root.querySelector('.ph-page-frame')).toBeNull();
		expect(visibleText(h.root)).toEqual(['b:구간1']);
	});

	it('없는 장면의 상자 위에도 그 구간의 쪽 틀을 그린다', async () => {
		const h = start({ timeline: FRAMED });
		const withoutB = Object.fromEntries(Object.entries(SCENES).filter(([id]) => id !== 'b'));
		h.send(deckMessage(1, 1, withoutB));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		const layer = layersIn(h.root.querySelector('[data-missing-scene="b"]')?.parentElement).at(0);
		expect(layer?.querySelector(':scope > .ph-page-number')?.textContent).toBe('2');
		expect(layer?.querySelector(':scope > .ph-page-source')?.textContent).toBe('기상청, 2024');
	});
});

describe('엔진은 받은 값을 고치지 않는다', () => {
	it('펴 놓은 덱의 props 를 고치지 않는다(얼린 덱으로 그리고 옮겨도 그대로다)', async () => {
		const snapshot = structuredClone(FOUR);
		const frozen = deepFreeze(structuredClone(FOUR));
		const h = start({ timeline: frozen });
		h.send(deckMessage(1, 1));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		h.send(key('End'));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 1, at: 4 }
		]);
		expect(frozen).toEqual(snapshot);
		// 장면에 넘긴 props 는 그 구간의 props 와 같은 값이다
		expect(h.mounts.find((m) => m.label === 'b')?.input.props).toEqual({ title: '구간1' });
	});
});

/** 가짜 장면 모듈의 scene 만 바꾼다(장면 판과 migrate) */
const withScene = (real: unknown, scene: Record<string, unknown>): unknown =>
	typeof real === 'object' && real !== null ? { ...real, scene } : real;

/** 판 2 의 장면. migrate 는 title 끝에 「(옮김)」 을 붙이고, 부른 장면과 from 을 migrations 에 적는다 */
const version2 = (label: string, migrations: unknown[][]) => ({
	id: label,
	version: 2,
	migrate: (props: Record<string, unknown>, from: number) => {
		migrations.push([label, from]);
		return { title: `${String(props.title)}(옮김)` };
	}
});

describe('장면 판 옮기기', () => {
	it('판이 낮은 구간은 옮긴 props 로 mount·update 한다. 구간을 띄운 동안 한 번만 옮긴다', async () => {
		const migrations: unknown[][] = [];
		const timeline = structuredClone(FOUR);
		const h = start({ timeline, chunk: (id, real) => (id === 'b' ? Promise.resolve(withScene(real, version2('b', migrations))) : undefined) });
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(h.mounts.find((m) => m.label === 'b')?.input.props).toEqual({ title: '구간1(옮김)' });
		expect(visibleText(h.root)).toEqual(['b:구간1(옮김)']);
		// 같은 구간 안에서 옮기면 update 도 옮긴 props 다
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(h.updates.map((u) => [u.label, u.input.progress, u.input.props])).toEqual([['b', 0.75, { title: '구간1(옮김)' }]]);
		expect(migrations).toEqual([['b', 1]]);
		// 받은 덱의 props 는 그대로다
		expect(timeline.segments[1]?.props).toEqual({ title: '구간1' });
		expect(timeline.segments[1]?.sceneVersion).toBe(1);
	});

	it('옮긴 구간도 편 덱의 입력이 같으면 다시 update 하지 않는다', async () => {
		const migrations: unknown[][] = [];
		const h = start({
			chunk: (id, real) => (id === 'b' || id === 'c' ? Promise.resolve(withScene(real, version2(id, migrations))) : undefined)
		});
		// 정지 자리 1·2 는 구간 1(b). 다음 구간 2(c)도 판을 옮겨 띄운다
		h.send(deckMessage(1, 1));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		// 입력이 바뀐 지금 구간 b 만 update 한다. 입력이 같은 c 는 옮긴 props 와 편 덱의 props 가 달라도 다시 그리지 않는다
		expect(h.updates.map((u) => u.label)).toEqual(['b', 'b']);
		expect(h.mounts.find((m) => m.label === 'c')?.input.props).toEqual({ title: '구간2(옮김)' });
		expect(migrations.sort()).toEqual([
			['b', 1],
			['c', 1]
		]);
	});

	it('옮기지 못한 구간만 까닭을 적은 상자로 그리고 다른 구간은 그대로다. 그 자리의 답은 stop 이다', async () => {
		const timeline = structuredClone(FOUR);
		const c = timeline.segments[2];
		if (c === undefined) throw new Error('구간 2 가 없다');
		// 구간 2(c)는 장면(판 1)보다 새 판(3)으로 만들었다
		c.sceneVersion = 3;
		const h = start({
			timeline,
			// 구간 1(b)의 장면은 판 2 인데 옮기는 함수가 없다
			chunk: (id, real) => (id === 'b' ? Promise.resolve(withScene(real, { id: 'b', version: 2 })) : undefined)
		});
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		// 앞 구간 a 는 장면으로 띄운다. 지금 구간 b 와 다음 구간 c 는 상자다
		expect(h.mounts.map((m) => m.label)).toEqual(['a']);
		const box = (id: string): HTMLElement | null => h.root.querySelector(`.ph-stage > .ph-theme > [data-unmigrated-scene="${id}"]`);
		expect(box('b')?.textContent).toMatch(/그리지 못했습니다: b.*판\(2\).*판\(1\).*migrate.*없다/s);
		expect(box('c')?.textContent).toMatch(/그리지 못했습니다: c.*scene-version-newer.*판\(3\).*판\(1\)/s);
		expect(visibleText(h.root)).toEqual([box('b')?.textContent]);
		expect(h.root.querySelector('[data-missing-scene]')).toBeNull();
	});

	it('옮기지 못한 구간의 상자는 없는 장면의 상자와 같은 자리에 같은 모양이다', async () => {
		const withoutA = Object.fromEntries(Object.entries(SCENES).filter(([id]) => id !== 'a'));
		const h = start({ chunk: (id, real) => (id === 'b' ? Promise.resolve(withScene(real, { id: 'b', version: 2 })) : undefined) });
		h.send(deckMessage(1, 1, withoutA));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		const missing = h.root.querySelector<HTMLElement>('.ph-stage > .ph-theme > [data-missing-scene="a"]');
		const unmigrated = h.root.querySelector<HTMLElement>('.ph-stage > .ph-theme > [data-unmigrated-scene="b"]');
		expect(missing).not.toBeNull();
		expect(unmigrated?.style.cssText).toBe(missing?.style.cssText);
	});
});

/**
 * 컨텍스트의 종류를 하나만 갖는 가짜 캔버스. 처음 받은 종류(2d·webgl·webgl2)로 컨텍스트를 만들고, 그 뒤 다른 종류에는 null 을 준다
 * (캔버스의 컨텍스트 규칙). getContext 를 부른 종류와 컨텍스트 놓기를 log 에 적는다. throws 면 getContext 가 던진다(화면 밖으로 넘긴
 * 캔버스)
 */
const fakeCanvas = (doc: Document, name: string, mode: string | null, log: string[], throws = false): HTMLCanvasElement => {
	const canvas = doc.createElement('canvas');
	canvas.dataset.name = name;
	let kind = mode;
	let lost = false;
	const gl = {
		isContextLost: () => lost,
		getExtension: (extension: string) =>
			extension === 'WEBGL_lose_context'
				? {
						loseContext: () => {
							log.push(`${name}:lose`);
							lost = true;
						}
					}
				: null
	};
	Object.defineProperty(canvas, 'getContext', {
		value: (id: string) => {
			log.push(`${name}:getContext(${id})`);
			if (throws) throw new DOMException('넘긴 캔버스다', 'InvalidStateError');
			if (kind === null && (id === '2d' || id === 'webgl' || id === 'webgl2')) kind = id;
			if (id !== kind) return null;
			return kind === '2d' ? {} : gl;
		}
	});
	Object.defineProperty(canvas, 'kind', { get: () => kind });
	return canvas;
};

/** WebGL·2D·컨텍스트 없는 캔버스(그리고 throws 면 getContext 가 던지는 캔버스)를 그리는 장면 c. destroy 는 제 캔버스를 DOM 에서 뗀다 */
const canvasScene = (log: string[], o: { destroyThrows?: boolean; mountThrows?: boolean; transferred?: boolean } = {}) => ({
	scene: { id: 'c', version: 1 },
	configureMedia: () => {},
	mount: (target: HTMLElement) => {
		const doc = target.ownerDocument;
		const canvases = [
			...(o.transferred === true ? [fakeCanvas(doc, 'moved', null, log, true)] : []),
			fakeCanvas(doc, 'gl', 'webgl', log),
			fakeCanvas(doc, 'flat', '2d', log),
			fakeCanvas(doc, 'blank', null, log)
		];
		target.append(...canvases);
		if (o.mountThrows === true) throw new Error('c 의 mount 가 던졌다');
		return {
			update: () => {},
			destroy: () => {
				log.push('destroy');
				for (const canvas of canvases) canvas.remove();
				if (o.destroyThrows === true) throw new Error('c 의 destroy 가 던졌다');
			}
		};
	}
});

describe('WebGL 컨텍스트 놓기', () => {
	it('구간을 내릴 때 destroy 가 끝난 뒤 그 구간 캔버스의 WebGL 컨텍스트를 놓고, 2D 나 컨텍스트 없는 캔버스에는 WebGL 을 만들지 않는다', async () => {
		const log: string[] = [];
		const h = start({ chunk: (id) => (id === 'c' ? Promise.resolve(canvasScene(log)) : undefined) });
		// 정지 자리 3 은 구간 2(c). 처음(구간 0)으로 가면 c 는 셋 밖이라 내린다
		h.send(deckMessage(1, 3));
		await flush();
		expect(log).toEqual([]);
		h.send(key('Home'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
		expect(log).toEqual([
			'destroy',
			// WebGL 캔버스: 2D 를 물으면 null 이라 WebGL 쪽을 묻고, 얻은 컨텍스트를 놓는다
			'gl:getContext(2d)',
			'gl:getContext(webgl2)',
			'gl:getContext(webgl)',
			'gl:lose',
			// 2D 캔버스와 컨텍스트 없는 캔버스는 2D 를 물은 데서 그친다(없던 캔버스에 생기는 것은 2D 컨텍스트다)
			'flat:getContext(2d)',
			'blank:getContext(2d)'
		]);
	});

	it('destroy 가 던져도, 넘긴 캔버스의 getContext 가 던져도 나머지 캔버스의 컨텍스트를 놓는다', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		cleanup.push(() => errors.mockRestore());
		const log: string[] = [];
		const h = start({ chunk: (id) => (id === 'c' ? Promise.resolve(canvasScene(log, { destroyThrows: true, transferred: true })) : undefined) });
		h.send(deckMessage(1, 3));
		await flush();
		h.send(key('Home'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
		expect(log.filter((line) => line === 'destroy' || line.endsWith(':lose') || line.startsWith('moved:'))).toEqual([
			'destroy',
			'moved:getContext(2d)',
			'gl:lose'
		]);
		expect(errors).toHaveBeenCalledWith('장면의 destroy 가 실패했다', expect.any(Error));
	});

	it('mount 가 던져 거두는 구간의 캔버스도 컨텍스트를 놓는다', async () => {
		const log: string[] = [];
		const h = start({ chunk: (id) => (id === 'c' ? Promise.resolve(canvasScene(log, { mountThrows: true })) : undefined) });
		h.send(deckMessage(1, 3));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: 3, message: 'c 의 mount 가 던졌다' }]);
		expect(log).toContain('gl:lose');
		expect(log).not.toContain('blank:getContext(webgl)');
	});
});

describe('구간이 적은 덱', () => {
	it('구간이 하나인 덱은 그 구간만 띄우고, 그 안에서 옮기면 update 한다', async () => {
		const one: TimelineJson = { ...FOUR, segments: [segment(0, 'a')], stops: [stop(0, 0, 0), stop(0, 0.5, 0.5)] };
		const h = start({ timeline: one });
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(h.mounts.map((m) => m.label)).toEqual(['a']);
		expect(stages(h.root)).toEqual([{ text: 'a:구간0', hidden: false }]);
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
		expect(h.updates.map((u) => [u.label, u.input.progress])).toEqual([['a', 0]]);
		expect(stages(h.root)).toHaveLength(1);
	});

	it('구간이 둘인 덱은 두 구간을 띄우고 지금 구간만 보인다', async () => {
		const two: TimelineJson = { ...FOUR, segments: [segment(0, 'a'), segment(1, 'b')], stops: [stop(0, 0, 0), stop(1, 1, 1)] };
		const h = start({ timeline: two });
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(h.mounts.map((m) => [m.label, m.input.phase])).toEqual([
			['b', 'active'],
			['a', 'idle']
		]);
		expect(visibleText(h.root)).toEqual(['b:구간1']);
		h.send(key('Home'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
		expect(h.mounts).toHaveLength(2);
		expect(visibleText(h.root)).toEqual(['a:구간0']);
		expect(h.destroys).toEqual([]);
	});
});

describe('앞뒤 구간의 준비와 실패', () => {
	it('미사용 매체를 기다려도 숨긴 구간의 시계를 멈추고, 새 이동은 같은 준비를 끝까지 기다린다', async () => {
		const response = deferred<Response>();
		const fetch = vi.fn(() => response.promise);
		vi.stubGlobal('fetch', fetch);
		try {
			const timeline: TimelineJson = {
				...FOUR,
				segments: [segment(0, 'a'), { ...segment(1, 'b'), props: { title: '뒤', clip: 'media:' + '1'.repeat(64) } }],
				stops: [stop(0, 0, 0), stop(0, 0.5, 0.5), stop(1, 1, 1)]
			};
			const h = start({ timeline });
			const b = {
				id: 'b', version: 1, name: '뒤', kind: 'slide', fields: { clip: { kind: 'media', pixels: false, label: '영상', description: null } },
				anchors: [], beats: null, beatDur: 0, continuable: false, variantOf: null
			};
			h.send({ ...deckMessage(1, 0), sceneMetas: { scenes: [b] } });
			await flush();
			expect(h.held).toContain('b:뒤');
			expect(h.replies).toEqual([]);
			h.send(key('ArrowRight'));
			await flush();
			expect(h.replies).toEqual([]);
			expect(fetch).toHaveBeenCalledTimes(1);
			response.resolve(new Response(null, { status: 404 }));
			await flush();
			expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
			expect(h.held.filter((label) => label === 'b:뒤')).toHaveLength(1);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('앞뒤 구간의 준비 약속이 거절되면 그 구간의 장면을 실어 stop-failed 로 답하고, 그 구간만 거두고 지금 구간은 그대로 둔다', async () => {
		const h = start({ ready: (label) => (label === 'c' ? Promise.reject(new Error('c 가 준비되지 못했다')) : undefined) });
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop-failed', seq: 1, at: 1, message: expect.stringMatching(/구간 2.*장면 c.*c 가 준비되지 못했다/) }
		]);
		expect(h.destroys).toEqual(['c']);
		expect(stages(h.root).map((s) => s.text)).not.toContain('c:구간2');
		expect(visibleText(h.root)).toEqual(['b:구간1']);
	});

	it('앞뒤 구간의 청크를 불러오지 못하면 그 구간의 장면을 실어 stop-failed 로 답하고, 지금 구간은 그대로 둔다', async () => {
		const h = start({ chunk: (id) => (id === 'c' ? Promise.reject(new Error('c 청크를 받지 못했다')) : undefined) });
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop-failed', seq: 1, at: 1, message: expect.stringMatching(/구간 2.*장면 c.*c 청크를 받지 못했다/) }
		]);
		expect(h.mounts.map((m) => m.label)).not.toContain('c');
		expect(visibleText(h.root)).toEqual(['b:구간1']);
	});

	it('앞뒤 구간이 없는 장면이면 상자로 띄우고 stop 으로 답한다', async () => {
		const h = start();
		const withoutC = Object.fromEntries(Object.entries(SCENES).filter(([id]) => id !== 'c'));
		h.send(deckMessage(1, 1, withoutC));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(h.root.querySelector('[data-missing-scene="c"]')).not.toBeNull();
	});

	it('미리 띄운 구간으로 옮기면 새로 드는 앞뒤 구간의 스타일을 쥐고 있어도 지금 구간이 바로 보이고, 푼 뒤에 stop 이 간다', async () => {
		const cStyle = deferred<void>();
		const h = start({ styleLoaded: (link) => (link.href.endsWith('/assets/c.css') ? cStyle.promise : Promise.resolve()) });
		const scenes = { ...SCENES, c: { js: `${GEN}/scenes/c.js`, css: [`${GEN}/assets/c.css`] } };
		h.send(deckMessage(1, 0, scenes));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		// 정지 자리 1 은 미리 띄운 구간 1(b). 새로 드는 다음 구간 2(c)의 스타일을 기다리는 동안에도 b 가 보인다
		h.send(key('ArrowRight'));
		await flush();
		expect(visibleText(h.root)).toEqual(['b:구간1']);
		expect(h.replies).toHaveLength(1);
		cStyle.resolve();
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 1 });
		expect(stages(h.root)).toContainEqual({ text: 'c:구간2', hidden: true });
	});

	it('새로 드는 앞뒤 구간의 불러오기가 끝나지 않으면 한도에서 그 구간을 밝힌 stop-failed 로 한 번 답하고 지금 구간은 그대로 보인다', async () => {
		const h = start({ chunk: (id) => (id === 'c' ? new Promise(() => {}) : undefined) });
		h.send(deckMessage(1, 1));
		await flush();
		expect(visibleText(h.root)).toEqual(['b:구간1']);
		expect(h.replies).toEqual([]);
		// c 의 불러오기 한도와, 지금 구간을 그린 뒤부터 세는 준비됨의 한도
		expect(h.timers()).toEqual([15_000, 15_000]);
		h.elapse();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop-failed', seq: 1, at: 1, message: expect.stringMatching(/구간 2.*장면 c.*15초 안에 불러오지 못했다/) }
		]);
		expect(visibleText(h.root)).toEqual(['b:구간1']);
		expect(h.timers()).toEqual([]);
	});

	it('앞뒤 구간을 불러오는 사이 더 새 이동이 오면, 늦게 끝난 불러오기는 구간을 올리지도 스타일을 남기지도 답하지도 않는다', async () => {
		const cStyle = deferred<void>();
		const h = start({ styleLoaded: (link) => (link.href.endsWith('/assets/c.css') ? cStyle.promise : Promise.resolve()) });
		const scenes = { ...SCENES, c: { js: `${GEN}/scenes/c.js`, css: [`${GEN}/assets/c.css`] } };
		h.send(deckMessage(1, 1, scenes));
		await flush();
		expect(document.head.querySelectorAll('link[data-scene-style="c"]')).toHaveLength(1);
		// 처음 자리(구간 0)로 가면 c 는 셋 밖이다. 기다리던 c 의 스타일은 바로 뗀다
		h.send(key('Home'));
		expect(document.head.querySelectorAll('link[data-scene-style="c"]')).toHaveLength(0);
		await flush();
		cStyle.resolve();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		expect(h.mounts.map((m) => m.label)).not.toContain('c');
		expect(document.head.querySelectorAll('link[data-scene-style="c"]')).toHaveLength(0);
	});

	it('그만둔 일이 다 불러 둔 앞뒤 구간의 스타일은 다른 구간의 불러오기를 기다리지 않고 그만둘 때 바로 뗀다', async () => {
		const bChunk = deferred<unknown>();
		const h = start({ chunk: (id, real) => (id === 'b' ? bChunk.promise.then(() => real) : undefined) });
		const scenes = { ...SCENES, a: { js: `${GEN}/scenes/a.js`, css: [`${GEN}/assets/a.css`] } };
		// 지금 구간 b 의 청크를 기다리는 동안 앞 구간 a 는 스타일까지 다 불러 두었다
		h.send(deckMessage(1, 1, scenes));
		await flush();
		expect(document.head.querySelectorAll('link[data-scene-style="a"]')).toHaveLength(1);
		h.send(key('End'));
		expect(document.head.querySelectorAll('link[data-scene-style="a"]')).toHaveLength(0);
		bChunk.resolve(null);
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 4 }]);
		expect(h.mounts.map((m) => m.label)).not.toContain('a');
	});

	it('그만둔 일이 올린 앞뒤 구간의 끝나지 않은 준비 약속은 새 이동의 settle 이 기다리고, 끝나면 그 구간의 움직임을 맞춘다', async () => {
		const bReady = deferred<void>();
		const two: TimelineJson = {
			...FOUR,
			segments: [segment(0, 'a'), segment(1, 'b')],
			stops: [stop(0, 0, 0), stop(0, 0.5, 0.5), stop(1, 1, 1)]
		};
		const h = start({ timeline: two, ready: (label, nth) => (label === 'b' && nth === 1 ? bReady.promise : undefined) });
		h.send(deckMessage(1, 0));
		await flush();
		expect(h.replies).toEqual([]);
		// 같은 구간 0 안에서 옮긴다. 다음 구간 b 의 입력은 같아 다시 그리지 않지만, 그 준비 약속은 아직이다
		h.send(key('ArrowRight'));
		await flush();
		expect(h.updates.map((u) => u.label)).toEqual(['a']);
		expect(h.replies).toEqual([]);
		expect(h.held).not.toContain('b:구간1');
		bReady.resolve();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(h.held).toContain('b:구간1');
	});

	it.each([
		['다음', '던지면'], ['다음', '거절하면'], ['이전', '던지면'], ['이전', '거절하면']
	])('미리 띄워 준비까지 끝난 구간으로 %s 키를 눌러 옮길 때 활성 update 가 %s 그 구간을 거두고 보이던 무대와 입력을 되살린다', async (way, how) => {
		const back = way === '이전';
		const bad = back ? 'b' : 'd';
		const failing = {
			scene: { id: bad, version: 1 },
			configureMedia: () => {},
			mount: (target: HTMLElement) => {
				const p = target.ownerDocument.createElement('p');
				p.textContent = bad;
				target.append(p);
				return {
					ready: Promise.resolve(),
					update: (input: Input) => {
						if (input.phase !== 'active') return;
						if (how === '던지면') throw new Error('활성 update 실패');
						return Promise.reject(new Error('활성 update 실패'));
					},
					destroy: () => p.remove()
				};
			}
		};
		const h = start({ chunk: (id) => (id === bad ? Promise.resolve(failing) : undefined) });
		// 정지 자리 3 은 구간 2(c). 앞뒤 구간을 숨겨 띄우고 준비까지 마친다
		h.send(deckMessage(1, 3));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 3 }]);
		const shown = h.root.querySelector('.ph-stage:not([inert])');
		expect(shown?.textContent).toBe('c:구간2');
		h.send(key(back ? 'ArrowLeft' : 'ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop-failed', seq: 1, at: back ? 2 : 4, message: '활성 update 실패' });
		expect(stages(h.root).map((s) => s.text)).not.toContain(bad);
		expect(h.root.querySelector('.ph-stage:not([inert])')).toBe(shown);
		expect(visibleText(h.root)).toEqual(['c:구간2']);
		expect([...h.mounts, ...h.updates].filter((m) => m.label === 'c').at(-1)?.input).toMatchObject({ phase: 'active' });
	});

	it.each([['ArrowRight', 0, 'a:구간0'], ['ArrowLeft', 3, 'c:구간2']] as const)('도착이 준비되기 전에 %s 로 같은 구간의 다음 자리까지 넘겨도, 준비가 거절되면 마지막으로 보인 무대로 돌아간다', async (code, at, back) => {
		const arrival = deferred<void>();
		const h = start({ ready: (id, nth) => (id === 'b' && nth === 1 ? arrival.promise : undefined) });
		h.send(deckMessage(1, at));
		await flush();
		const first = h.root.querySelector('.ph-stage:not([inert])');
		// b 에는 정지 자리가 둘이다. 두 번 눌러도 b 안에 있다
		h.send(key(code));
		await flush();
		h.send(key(code));
		await flush();
		expect(visibleText(h.root)).toEqual(['b:구간1']);
		arrival.reject(new Error('늦은 준비 거절'));
		await flush();
		expect(h.root.querySelector('.ph-stage:not([inert])')).toBe(first);
		expect(visibleText(h.root)).toEqual([back]);
		expect(h.replies.at(-1)).toMatchObject({ type: 'stop-failed', message: '늦은 준비 거절' });
	});

	it('되돌린 무대의 갱신이 거절돼도 화면을 비우지 않는다', async () => {
		const report = vi.spyOn(console, 'error').mockImplementation(() => {});
		let again = false;
		const fragile = {
			scene: { id: 'a', version: 1 },
			configureMedia: () => {},
			mount: (target: HTMLElement) => {
				const p = target.ownerDocument.createElement('p');
				p.textContent = 'a';
				target.append(p);
				return {
					ready: Promise.resolve(),
					update: (input: Input) => (again && input.phase === 'active' ? Promise.reject(new Error('되돌리기 거절')) : undefined),
					destroy: () => p.remove()
				};
			}
		};
		const arrival = deferred<void>();
		const h = start({ chunk: (id) => (id === 'a' ? Promise.resolve(fragile) : undefined), ready: (id) => (id === 'b' ? arrival.promise : undefined) });
		h.send(deckMessage(1, 0));
		await flush();
		again = true;
		h.send(key('ArrowRight'));
		await flush();
		arrival.reject(new Error('도착 거절'));
		await flush();
		expect(visibleText(h.root)).toEqual(['a']);
		expect(h.replies).toEqual([expect.objectContaining({ type: 'stop-failed', message: '도착 거절' })]);
		expect(report).toHaveBeenCalledWith(expect.stringContaining('되돌릴 구간 0'), expect.anything());
	});

	it('끝 자리의 mount 가 던져도, 지나온 차례와 관계없이 보던 화면이 남는다', async () => {
		const broken = { scene: { id: 'd', version: 1 }, configureMedia: () => {}, mount: () => { throw new Error('d 의 mount 가 던졌다'); } };
		const h = start({ chunk: (id) => (id === 'd' ? Promise.resolve(broken) : undefined) });
		// 처음부터 b 를 열면 b 가 가장 먼저 올린 무대다
		h.send(deckMessage(1, 1));
		await flush();
		expect(stages(h.root)).toHaveLength(3);
		h.send(key('End'));
		await flush();
		expect(h.replies.at(-1)).toMatchObject({ type: 'stop-failed', message: 'd 의 mount 가 던졌다' });
		expect(visibleText(h.root)).toEqual(['b:구간1']);
	});

	it('같은 장면 모듈을 두 구간에 함께 올리고 하나를 내려도 다른 것이 남는다', async () => {
		const mixed: TimelineJson = {
			...FOUR,
			segments: [segment(0, 'a'), segment(1, 'b'), segment(2, 'a'), segment(3, 'c')],
			stops: [stop(0, 0, 0), stop(1, 0, 1), stop(2, 0, 2), stop(3, 0, 3)]
		};
		const h = start({ timeline: mixed });
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.mounts.map((m) => m.label).sort()).toEqual(['a', 'a', 'b']);
		// 구간 2 로 가면 구간 0 의 a 를 내리고 구간 2 의 a 는 남아 지금 구간이 된다
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 2 }
		]);
		expect(h.destroys).toEqual(['a']);
		expect(visibleText(h.root)).toEqual(['a:구간2']);
		expect(stages(h.root).map((s) => s.text).sort()).toEqual(['a:구간2', 'b:구간1', 'c:구간3']);
	});
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Motion, Motions } from './animations.client.ts';
import { FontTimeout } from './deck.values.ts';
import { InvalidValue } from './scene-input.values.ts';
import { createPlayer, type PlayerMessageEvent, type PlayerOptions, type PlayerWindow } from './player.client.ts';
import type { FrameJson, PlaybackEffectJson, PlaybackEventJson, TimelineJson } from './ports.ts';

// 플레이어가 deck 을 펴서 재생을 시작하고, 재생이 낸 효과(프레임·settle·autoAfter·arrived)를 실행한다. 정지 자리를 그 덱의 테마로
// 그리고, 테마와 글꼴이 준비되면 settle 의 결과를 재생에 돌려주어 닿았다(arrived)는 효과가 나면 stop 으로 답한다.
// 창·효과 묶음(시계·타이머·프레임·가시성·글꼴 준비)·글꼴 받기·덱 펴기·재생·무대의 CSS 움직임은 가짜다. 실제 시간을 기다리지 않는다.

const ORIGIN = 'http://hub.test';
const BASE = `${ORIGIN}/g/0123456789abcdef/player.html`;
const GEN = '/g/0123456789abcdef';
const abs = (path: string): string => `${ORIGIN}${path}`;

const THEME_CSS = { brand: `${GEN}/themes/brand/theme-11111111.css`, default: `${GEN}/themes/default/theme-22222222.css` };
const FONT = {
	brand1: `${GEN}/themes/brand/fonts/b1.woff2`,
	brand2: `${GEN}/themes/brand/fonts/b2.woff2`,
	default1: `${GEN}/themes/default/fonts/d1.woff2`
};

type ThemesJson = Record<string, { css: string; fonts: string[] }>;
const BOTH_THEMES: ThemesJson = {
	brand: { css: THEME_CSS.brand, fonts: [FONT.brand1, FONT.brand2] },
	default: { css: THEME_CSS.default, fonts: [FONT.default1] }
};

/** expandDeck 이 내는 펴 놓은 덱(timeline 의 TimelineJson) */
const PLAN: TimelineJson = {
	canvas: { w: 1280, h: 800 },
	theme: 'brand',
	segments: [
		{
			id: 's1',
			scene: 'a',
			sceneFound: true,
			sceneVersion: 1,
			seed: 11,
			props: { title: '하나' },
			range: [0, 1],
			enter: { kind: 'cut', dur: 0, ease: 'ease-in-out', params: null },
			continueFrom: null,
			warnings: []
		},
		{
			id: 's2',
			scene: 'b',
			sceneFound: true,
			sceneVersion: 1,
			seed: 22,
			props: { title: '둘' },
			range: [0, 1],
			enter: { kind: 'cut', dur: 0, ease: 'ease-in-out', params: null },
			continueFrom: null,
			warnings: []
		}
	],
	stops: [
		{ segment: 0, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null },
		{ segment: 0, progress: 0.5, at: 0.8, dur: 800, ease: 'ease-in-out', autoAfter: null },
		{ segment: 1, progress: 1, at: 2.25, dur: 0, ease: 'ease-in-out', autoAfter: null }
	]
};

const DECK = { v: 1, id: 'demo' };
const METAS = { scenes: [] };

const deckMessage = (seq: number, o: { at?: number; themes?: ThemesJson; scenes?: Record<string, unknown> } = {}) => ({
	type: 'deck',
	seq,
	deck: DECK,
	sceneMetas: METAS,
	scenes: o.scenes ?? {
		a: { js: `${GEN}/scenes/a.js`, css: [`${GEN}/assets/a.css`] },
		b: { js: `${GEN}/scenes/b.js`, css: [] }
	},
	themes: o.themes ?? BOTH_THEMES,
	at: o.at ?? 1
});

const loadMessage = (seq: number, id: string) => ({
	type: 'load',
	seq,
	scene: { id, js: `${GEN}/scenes/${id}.js`, css: [] },
	input: { progress: 0, time: 0, props: { title: '제목' }, phase: 'active', mode: 'edit', seed: 0, canvas: { width: 1280, height: 720 } }
});

// ---------- 가짜 ----------

type Input = { progress: number; time: number; props: Readonly<Record<string, unknown>>; phase: string; mode: string; seed: number; canvas: unknown };

/** props.title 을 <p> 로 그리고, 받은 입력과 그때 테마 뿌리의 data-theme 을 적는다. update 는 받은 입력을 updates 에 적고 같은 <p> 를 고친다 */
const fakeScene = (label: string, log: unknown[] = [], updates: unknown[] = []) => ({
	scene: { id: label, version: 1 },
	configureMedia: () => {},
	mount: (target: HTMLElement, input: Input) => {
		const title = input.props.title;
		if (typeof title !== 'string') throw new Error('props.title 이 없다');
		log.push({ label, input, theme: target.getAttribute('data-theme') });
		const p = target.ownerDocument.createElement('p');
		p.textContent = `${label}:${title}`;
		target.append(p);
		return {
			update: (next: Input) => {
				updates.push({ label, input: next });
				p.textContent = `${label}:${String(next.props.title)}`;
			},
			destroy: () => p.remove()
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

/** 재생의 가짜와 그것이 받은 것 */
type FakePlayback = Pick<PlayerOptions, 'initialPlayback' | 'stepPlayback' | 'keyCommand'> & {
	/** 처음 상태를 만든 부름(처음 자리와 그때의 시각) */
	starts: { at: number; now: number }[];
	/** 넣은 사건, 넣은 차례 */
	events: PlaybackEventJson[];
	/** 낸 프레임, 낸 차례 */
	frames: FrameJson[];
};

const KEY_EVENTS: Readonly<Record<string, PlaybackEventJson>> = {
	ArrowRight: { next: true },
	ArrowDown: { next: true },
	Space: { next: true },
	PageDown: { next: true },
	ArrowLeft: { prev: true },
	ArrowUp: { prev: true },
	PageUp: { prev: true },
	Home: { first: true },
	End: { last: true }
};

/**
 * 재생의 가짜. 상태는 가짜 안에 두고, 무대에 건네는 상태는 덱마다의 번호다(지난 덱의 상태를 넘기면 던진다).
 * - 건너뛰기(seek·first·last·prev)는 이동 번호를 올리고 그 자리의 기준 화면(t = 1, 기준 시각, 전환 없음), settle, 그 자리에 대기가 있으면
 *   autoAfter 를 낸다. 앞 자리가 없으면(prev) 효과가 없다. 가는 중의 prev 는 떠난 자리로 간다.
 * - flowing 이 아니면 다음(next·autoDue)은 다음 자리에 바로 닿는다(건너뛰기와 같은 효과). tick 은 효과가 없다.
 * - flowing 이면 다음은 그 자리의 dur 동안 간다: 첫 프레임은 t = 0 이고, 다음 tick 에 때를 잡아 tick 마다 t 를 올린다(구간이 바뀌면
 *   전환을 싣는다). 닿으면 t = 1 의 프레임과 settle·autoAfter 를 내고, 그 뒤로는 tick 마다 시각만 흐르는 프레임(같은 번호, t = 1)을
 *   낸다. 장면 시각은 가는 자리의 기준 시각에서 때를 잡은 뒤의 경과만큼 흐른다. 가는 중의 다음은 지금 이동을 끝낸 것으로 보고 다음
 *   이동을 시작하거나, 다음 자리가 없으면 같은 번호로 닿는다.
 * - settled 는 기다리는 이동의 것이면 받고, ready 면 arrived 다. 다음 자리가 없는 다음은 효과가 없다.
 */
function fakePlayback(o: { flowing?: boolean } = {}): FakePlayback {
	const starts: FakePlayback['starts'] = [];
	const events: PlaybackEventJson[] = [];
	const frames: FrameJson[] = [];
	let deck: TimelineJson | null = null;
	let session = 0;
	let move = 0;
	let stop = 0;
	let now = 0;
	/** 건너뛰어 섬, 가는 중(떠난 자리, 때를 잡은 시각), 머묾(장면 시각을 잰 때) */
	let place: { held: true } | { moving: true; from: number; start: number | null } | { dwelling: true; clock: number } = { held: true };
	let awaiting: number | null = null;
	const stopOf = (index: number): TimelineJson['stops'][number] | null => deck?.stops[index] ?? null;
	const frame = (json: FrameJson): PlaybackEffectJson => {
		frames.push(json);
		return { frame: json };
	};
	const arrival = (index: number, time: number): PlaybackEffectJson[] => {
		const at = stopOf(index);
		if (at === null) throw new Error('시험의 결함: 덱 밖의 자리');
		awaiting = move;
		return [
			frame({ move, stop: index, t: 1, time, transition: null }),
			{ settle: move },
			...(at.autoAfter === null ? [] : [{ autoAfter: { move, ms: at.autoAfter } }])
		];
	};
	const skipTo = (index: number): PlaybackEffectJson[] => {
		const at = stopOf(index);
		if (at === null) return [];
		move += 1;
		stop = index;
		place = { held: true };
		return arrival(index, at.at);
	};
	const startNext = (from: number): PlaybackEffectJson[] => {
		const to = stopOf(from + 1);
		const here = stopOf(from);
		if (to === null || here === null) return [];
		move += 1;
		stop = from + 1;
		if (o.flowing !== true || to.dur === 0) {
			place = o.flowing === true ? { dwelling: true, clock: now } : { held: true };
			return arrival(stop, to.at);
		}
		place = { moving: true, from, start: null };
		const transition = to.segment === here.segment ? null : { from: here.segment, t: 0 };
		return [frame({ move, stop, t: 0, time: to.at, transition })];
	};
	const tick = (): PlaybackEffectJson[] => {
		const to = stopOf(stop);
		if (to === null) return [];
		if ('dwelling' in place) return [frame({ move, stop, t: 1, time: to.at + (now - place.clock) / 1000, transition: null })];
		if (!('moving' in place)) return [];
		const start = place.start ?? now;
		const time = to.at + (now - start) / 1000;
		const t = Math.min(1, (now - start) / to.dur);
		if (t === 1) {
			place = { dwelling: true, clock: start };
			return arrival(stop, time);
		}
		place = { ...place, start };
		const here = stopOf(place.from);
		const transition = here === null || here.segment === to.segment ? null : { from: here.segment, t };
		return [frame({ move, stop, t, time, transition })];
	};
	const step = (event: PlaybackEventJson): PlaybackEffectJson[] => {
		if ('tick' in event) {
			now = Math.max(now, event.tick);
			return tick();
		}
		if ('seek' in event) return skipTo(event.seek);
		if ('first' in event) return skipTo(0);
		if ('last' in event) return skipTo((deck?.stops.length ?? 1) - 1);
		if ('prev' in event) return stop === 0 ? [] : skipTo(stop - 1);
		if ('settled' in event) {
			if (event.settled !== move || awaiting !== move) return [];
			awaiting = null;
			return event.result === 'ready' ? [{ arrived: stop }] : [];
		}
		if ('autoDue' in event && (event.autoDue !== move || 'moving' in place)) return [];
		if (!('moving' in place)) return startNext(stop);
		// 가는 중의 다음: 지금 이동을 끝낸 것으로 보고 다음 이동을 시작한다. 다음 자리가 없으면 같은 번호로 닿는다
		if (stopOf(stop + 1) !== null) return startNext(stop);
		const start = place.start ?? now;
		place = { dwelling: true, clock: start };
		return arrival(stop, (stopOf(stop)?.at ?? 0) + (now - start) / 1000);
	};
	return {
		starts,
		events,
		frames,
		initialPlayback: (timeline, at, clock) => {
			if (at >= timeline.stops.length) throw new RangeError('시험의 결함: 덱 밖의 처음 자리');
			starts.push({ at, now: clock });
			deck = timeline;
			session += 1;
			move = 0;
			stop = at;
			now = clock;
			place = { held: true };
			awaiting = null;
			return session;
		},
		stepPlayback: (state, event) => {
			if (state !== session) throw new Error('지난 덱의 재생 상태를 받았다');
			events.push(event);
			return { state: session, effects: step(event) };
		},
		keyCommand: (key) => (key.repeat ? null : (KEY_EVENTS[key.code] ?? null))
	};
}

/** 약속 사이의 일과 매크로태스크 몇 번을 흘린다(무대의 settle 과 다른 것이다) */
const flush = async (): Promise<void> => {
	for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

const timeout = (ms: number): FontTimeout => {
	const parsed = FontTimeout.parse(ms);
	if (parsed instanceof InvalidValue) throw new Error('한도가 아니다');
	return parsed;
};

type Harness = {
	root: HTMLElement;
	replies: unknown[];
	send(data: unknown): void;
	close(): void;
	/** 걸린 타이머의 ms. 거둔 것과 부른 것은 빠진다 */
	timers(): number[];
	/** 걸린 타이머를 모두 부른다(한도가 지났다) */
	elapse(): void;
	/** 걸린 타이머 가운데 ms 인 것만 부른다 */
	fire(ms: number): void;
	/** 기다리는 프레임의 수(heldFrames 일 때). 거둔 것과 부른 것은 빠진다 */
	frames(): number;
	/** 기다리는 프레임을 모두 부른다(프레임 하나가 지났다) */
	frame(): void;
	/** 시계를 ms 만큼 옮긴다 */
	advance(ms: number): void;
	/** 문서를 숨기거나 다시 보이고, 가시성을 듣는 쪽에 알린다 */
	setHidden(hidden: boolean): void;
	/** 가시성을 듣는 쪽의 수 */
	visibilityListeners(): number;
	fontCalls: { theme: string | undefined; url: string }[];
	/** 한도에 걸려 테마 스타일에서 뗀 글꼴(그 스타일의 주소와 글꼴 주소) */
	dropped: { css: string; fonts: string[] }[];
	expandCalls: unknown[][];
	mounts: unknown[];
	updates: unknown[];
	playback: FakePlayback;
	/** 불러온 장면 청크의 주소, 부른 차례 */
	imported: string[];
};

type HarnessOptions = {
	chunks?: Record<string, unknown>;
	/** 장면 청크를 불러오는 약속을 바꾼다. undefined 면 그대로 */
	chunk?: (url: string, real: unknown) => Promise<unknown> | undefined;
	styleLoaded?: (link: HTMLLinkElement) => Promise<void>;
	fontLoaded?: (url: string) => Promise<void>;
	expandDeck?: PlayerOptions['expandDeck'];
	fontTimeoutMs?: number;
	motions?: PlayerOptions['motions'];
	/** 프레임을 시험이 frame() 으로 진행시킨다. 없으면 프레임은 바로(다음 마이크로태스크에) 지난다 */
	heldFrames?: boolean;
	/** 문서의 글꼴 준비(document.fonts.ready). 없으면 늘 끝나 있다 */
	fontsReady?: () => Promise<void>;
	/** 재생의 가짜. 없으면 다음이 바로 닿는 가짜다 */
	playback?: FakePlayback;
};

let cleanup: Array<() => void> = [];
afterEach(() => {
	for (const f of cleanup) f();
	cleanup = [];
	document.head.replaceChildren();
	document.body.replaceChildren();
});

function start(o: HarnessOptions = {}): Harness {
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
	const mounts: unknown[] = [];
	const updates: unknown[] = [];
	const chunks = o.chunks ?? {
		[abs(`${GEN}/scenes/a.js`)]: fakeScene('a', mounts, updates),
		[abs(`${GEN}/scenes/b.js`)]: fakeScene('b', mounts, updates)
	};
	const timers: { ms: number; done(): void; live: boolean }[] = [];
	const frames: { done(): void; live: boolean }[] = [];
	const fontCalls: Harness['fontCalls'] = [];
	const dropped: Harness['dropped'] = [];
	const expandCalls: unknown[][] = [];
	const imported: string[] = [];
	const playback = o.playback ?? fakePlayback();
	let now = 0;
	let hidden = false;
	const visibility = new Set<() => void>();
	const player = createPlayer({
		root,
		win,
		resolver: (ref) => ref,
		importChunk: (url) => {
			imported.push(url);
			const chunk = chunks[url];
			if (chunk === undefined) return Promise.reject(new Error(`없는 청크: ${url}`));
			return o.chunk?.(url, chunk) ?? Promise.resolve(chunk);
		},
		styleLoaded: o.styleLoaded ?? (async () => {}),
		fontLoaded: (link, url) => {
			fontCalls.push({ theme: link.dataset.themeStyle, url });
			return o.fontLoaded === undefined ? Promise.resolve() : o.fontLoaded(url);
		},
		dropFonts: (link, urls) => {
			dropped.push({ css: link.href, fonts: [...urls] });
		},
		effects: {
			now: () => now,
			after: (ms, done) => {
				const timer = { ms, done, live: true };
				timers.push(timer);
				return () => {
					timer.live = false;
				};
			},
			frame: (done) => {
				const frame = { done, live: true };
				if (o.heldFrames === true) {
					frames.push(frame);
				} else {
					void Promise.resolve().then(() => {
						if (frame.live) done();
					});
				}
				return () => {
					frame.live = false;
				};
			},
			hidden: () => hidden,
			onVisibilityChange: (listener) => {
				const entry = (): void => listener();
				visibility.add(entry);
				return () => visibility.delete(entry);
			},
			fontsReady: o.fontsReady ?? (() => Promise.resolve())
		},
		fontTimeout: timeout(o.fontTimeoutMs ?? 15_000),
		motions: o.motions ?? (() => ({ list: () => [], isKeyframes: () => false, isTransition: () => false })),
		expandDeck:
			o.expandDeck ??
			((deck, metas) => {
				expandCalls.push([deck, metas]);
				return PLAN;
			}),
		// 정지 자리에 닿은(t = 1) 진행도는 그 자리의 진행도다. 이 파일은 기준 화면만 그린다
		moveProgress: (timeline, to) => {
			const stop = timeline.stops[to];
			if (stop === undefined) throw new RangeError(`정지 자리 번호가 덱 밖이다: ${to}`);
			return stop.progress;
		},
		ease: (_name, t) => t,
		initialPlayback: playback.initialPlayback,
		stepPlayback: playback.stepPlayback,
		keyCommand: playback.keyCommand
	});
	cleanup.push(player.close);
	return {
		root,
		replies,
		send: (data) => {
			for (const listener of listeners) listener({ data, origin: ORIGIN, source: parent });
		},
		close: player.close,
		timers: () => timers.filter((t) => t.live).map((t) => t.ms),
		elapse: () => {
			for (const timer of timers.filter((t) => t.live)) {
				timer.live = false;
				timer.done();
			}
		},
		fire: (ms) => {
			for (const timer of timers.filter((t) => t.live && t.ms === ms)) {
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
		advance: (ms) => {
			now += ms;
		},
		setHidden: (value) => {
			hidden = value;
			for (const listener of [...visibility]) listener();
		},
		visibilityListeners: () => visibility.size,
		fontCalls,
		dropped,
		expandCalls,
		mounts,
		updates,
		playback,
		imported
	};
}

const themeLinks = (): { href: string; theme: string | undefined }[] =>
	[...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][data-theme-style]')].map((l) => ({
		href: l.getAttribute('href') ?? '',
		theme: l.dataset.themeStyle
	}));

/** 보이는 구간의 테마 뿌리. 구간마다 무대(.ph-stage)가 하나이고 그 하나뿐인 자식이 테마 뿌리다. 보이는 무대는 하나다 */
const themeRoot = (root: HTMLElement): HTMLElement => {
	const stages = [...root.querySelectorAll(':scope > .ph-stage')];
	for (const stage of stages) expect(stage.children).toHaveLength(1);
	const shown = stages.filter((stage) => !stage.hasAttribute('inert'));
	expect(shown).toHaveLength(1);
	const theme = shown[0]?.firstElementChild;
	if (!(theme instanceof HTMLElement) || theme.className !== 'ph-theme') throw new Error('테마 뿌리가 없다');
	return theme;
};

// ---------- 시험 ----------

describe('deck 그리기', () => {
	it('덱을 펴서 at 의 정지 자리를 그 구간의 장면과 기준 시각으로 그리고, 고른 테마를 걸고 stop 으로 답한다', async () => {
		const h = start();
		h.send(deckMessage(4, { at: 1 }));
		await flush();
		// 덱과 장면 메타 목록은 받은 그대로 넘긴다
		expect(h.expandCalls).toEqual([[DECK, METAS]]);
		expect(h.expandCalls[0]?.[0]).toBe(DECK);
		expect(h.replies).toEqual([{ type: 'stop', seq: 4, at: 1 }]);
		// 정지 자리 1: 구간 0 의 장면 a, 진행도 0.5, 기준 시각 0.8초. 멈춰 선 기준 화면(active), 허브에 넣은 플레이어(edit).
		// 다음 구간 1(장면 b)은 그 첫 정지 자리(2)의 기준 화면으로 숨겨 띄운다(idle)
		expect(h.mounts).toEqual([
			{
				label: 'a',
				input: {
					progress: 0.5,
					time: 0.8,
					props: { title: '하나' },
					phase: 'active',
					mode: 'edit',
					seed: 11,
					canvas: { width: 1280, height: 800 }
				},
				theme: 'brand'
			},
			{
				label: 'b',
				input: {
					progress: 1,
					time: 2.25,
					props: { title: '둘' },
					phase: 'idle',
					mode: 'edit',
					seed: 22,
					canvas: { width: 1280, height: 800 }
				},
				theme: 'brand'
			}
		]);
		const theme = themeRoot(h.root);
		expect(theme.dataset.theme).toBe('brand');
		expect(theme.textContent).toBe('a:하나');
		// 무대 뿌리에는 테마를 달지 않는다
		expect(h.root.querySelector('.ph-stage')?.hasAttribute('data-theme')).toBe(false);
		expect(themeLinks()).toEqual([{ href: abs(THEME_CSS.brand), theme: 'brand' }]);
		// 건 테마의 글꼴만 기다리고, 다 받았으니 타이머를 거뒀다
		expect(h.fontCalls).toEqual([
			{ theme: 'brand', url: abs(FONT.brand1) },
			{ theme: 'brand', url: abs(FONT.brand2) }
		]);
		expect(h.timers()).toEqual([]);
	});

	it('고른 테마가 세대에 없으면 default 로 그리고, theme-unavailable 을 stop 보다 먼저 보낸다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 2, themes: { default: BOTH_THEMES.default ?? { css: '', fonts: [] } } }));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'theme-unavailable', seq: 1, theme: 'brand' },
			{ type: 'stop', seq: 1, at: 2 }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('default');
		expect(themeRoot(h.root).textContent).toBe('b:둘');
		expect(themeLinks()).toEqual([{ href: abs(THEME_CSS.default), theme: 'default' }]);
		expect(h.fontCalls.map((c) => c.url)).toEqual([abs(FONT.default1)]);
	});

	it('default 도 없으면 테마 없이 그리고(data-theme 없음) 알린다', async () => {
		const h = start();
		h.send(deckMessage(1, { themes: {} }));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'theme-unavailable', seq: 1, theme: 'brand' },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(themeRoot(h.root).hasAttribute('data-theme')).toBe(false);
		expect(themeLinks()).toEqual([]);
		expect(h.fontCalls).toEqual([]);
	});

	it('테마 CSS 를 읽지 못하면 없는 테마로 다룬다. 읽지 못한 스타일 노드는 떼고 다시 걸지 않는다', async () => {
		const h = start({ styleLoaded: (link) => (link.href.includes('/brand/') ? Promise.reject(new Error('404')) : Promise.resolve()) });
		h.send(deckMessage(1));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'theme-unavailable', seq: 1, theme: 'brand' },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('default');
		expect(themeLinks()).toEqual([{ href: abs(THEME_CSS.default), theme: 'default' }]);

		h.send(deckMessage(2));
		await flush();
		expect(h.replies.slice(2)).toEqual([
			{ type: 'theme-unavailable', seq: 2, theme: 'brand' },
			{ type: 'stop', seq: 2, at: 1 }
		]);
		expect(themeLinks()).toEqual([{ href: abs(THEME_CSS.default), theme: 'default' }]);
	});

	it('한 번 건 테마 스타일은 문서에 남고, 같은 주소는 두 번 걸지 않는다', async () => {
		const h = start();
		h.send(deckMessage(1));
		await flush();
		h.send(deckMessage(2, { themes: { default: BOTH_THEMES.default ?? { css: '', fonts: [] } } }));
		await flush();
		h.send(deckMessage(3));
		await flush();
		expect(themeLinks()).toEqual([
			{ href: abs(THEME_CSS.brand), theme: 'brand' },
			{ href: abs(THEME_CSS.default), theme: 'default' }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('brand');
		expect(h.replies.filter((r) => typeof r === 'object' && r !== null && 'type' in r && r.type === 'stop')).toHaveLength(3);
	});
});

// 테마를 고친 새 세대가 오면 같은 테마 이름의 CSS 주소가 바뀐다(/g/<세대 id>/…). 문서는 그대로다
const GEN_A = '/g/aaaaaaaaaaaaaaaa';
const GEN_B = '/g/bbbbbbbbbbbbbbbb';
const brandCss = (gen: string): string => `${gen}/themes/brand/theme-33333333.css`;
const brandOf = (gen: string, fonts: string[] = []): ThemesJson => ({ brand: { css: brandCss(gen), fonts } });

describe('같은 테마 이름의 새 세대', () => {
	it('같은 이름의 다른 주소가 읽히면 앞의 스타일을 떼어 그 이름의 스타일은 하나다. 새 것이 읽히는 동안에는 앞의 것이 남는다', async () => {
		const heldB = deferred<void>();
		const h = start({ styleLoaded: (link) => (link.href.includes(GEN_B) ? heldB.promise : Promise.resolve()) });
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_A)), theme: 'brand' }]);

		h.send(deckMessage(2, { themes: brandOf(GEN_B) }));
		await flush();
		// 새 스타일이 아직 읽히지 않았다. 그리던 화면이 테마를 잃지 않게 앞의 것을 남긴다
		expect(themeLinks().map((l) => l.href)).toEqual([abs(brandCss(GEN_A)), abs(brandCss(GEN_B))]);

		heldB.resolve();
		await flush();
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_B)), theme: 'brand' }]);
		expect(stops(h.replies)).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 2, at: 1 }
		]);
	});

	it('A 에서 B 로 갔다가 A 로 돌아오면 A 의 스타일 하나만 걸린다', async () => {
		const h = start();
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		h.send(deckMessage(2, { themes: brandOf(GEN_B) }));
		await flush();
		h.send(deckMessage(3, { themes: brandOf(GEN_A) }));
		await flush();
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_A)), theme: 'brand' }]);
		expect(stops(h.replies)).toHaveLength(3);
	});

	it('B 가 읽히는 동안 밀려난 A 의 읽기가 늦게 끝나도 A 는 걸린 채 남지 않는다', async () => {
		const heldA = deferred<void>();
		const heldB = deferred<void>();
		const h = start({
			styleLoaded: (link) => (link.href.includes(GEN_A) ? heldA.promise : link.href.includes(GEN_B) ? heldB.promise : Promise.resolve())
		});
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		h.send(deckMessage(2, { themes: brandOf(GEN_B) }));
		await flush();
		heldA.resolve();
		await flush();
		expect(themeLinks().map((l) => l.href)).toEqual([abs(brandCss(GEN_B))]);

		heldB.resolve();
		await flush();
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_B)), theme: 'brand' }]);
		expect(h.replies).toEqual([{ type: 'stop', seq: 2, at: 1 }]);
		expect(themeRoot(h.root).dataset.theme).toBe('brand');
	});

	it('그만둔 일만 기다리던 같은 이름의 새 스타일은 늦게 읽혀도 걸지 않는다. 앞 스타일이 걸린 채 남는다', async () => {
		const heldB = deferred<void>();
		const h = start({ styleLoaded: (link) => (link.href.includes(GEN_B) ? heldB.promise : Promise.resolve()) });
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		h.send(deckMessage(2, { themes: brandOf(GEN_B) }));
		await flush();
		// 덱 밖의 at 이라 거절된다. 그 deck 은 B 를 기다리던 앞 일을 그만두게 한다
		h.send(deckMessage(3, { at: 3, themes: brandOf(GEN_B) }));
		await flush();
		heldB.resolve();
		await flush();
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_A)), theme: 'brand' }]);
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'deck-rejected', seq: 3, message: 'at 3 은 이 덱의 정지 자리(0–2) 밖이다' }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('brand');
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});

	it('B 를 기다리던 일을 그만두고 같은 B 를 다시 고른 일이 있으면 그 일이 결과를 받아 B 가 걸린다', async () => {
		const heldB = deferred<void>();
		let readsB = 0;
		const h = start({
			styleLoaded: (link) => {
				if (!link.href.includes(GEN_B)) return Promise.resolve();
				readsB += 1;
				return heldB.promise;
			}
		});
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		h.send(deckMessage(2, { themes: brandOf(GEN_B) }));
		await flush();
		h.send(deckMessage(3, { at: 3, themes: brandOf(GEN_B) }));
		await flush();
		h.send(deckMessage(4, { at: 0, themes: brandOf(GEN_B) }));
		await flush();
		heldB.resolve();
		await flush();
		// 같은 읽기를 함께 기다렸다(다시 걸지 않았다)
		expect(readsB).toBe(1);
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_B)), theme: 'brand' }]);
		expect(stops(h.replies)).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 4, at: 0 }
		]);
	});

	it('같은 읽기를 붙잡은 채 B 를 고른 일을 여러 번 그만두어도, 마지막 일이 받으면 B 가 걸린다', async () => {
		const heldB = deferred<void>();
		let readsB = 0;
		const h = start({
			styleLoaded: (link) => {
				if (!link.href.includes(GEN_B)) return Promise.resolve();
				readsB += 1;
				return heldB.promise;
			}
		});
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		// 뒤의 deck 이 올 때마다 B 를 기다리던 앞 일은 그만두어진다
		for (const seq of [2, 3, 4, 5]) {
			h.send(deckMessage(seq, { at: 0, themes: brandOf(GEN_B) }));
			await flush();
		}
		heldB.resolve();
		await flush();
		expect(readsB).toBe(1);
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_B)), theme: 'brand' }]);
		expect(stops(h.replies)).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 5, at: 0 }
		]);
	});

	it('그만둔 뒤 읽혀 버려진 스타일을 다시 고르면 새로 건다', async () => {
		const heldB = deferred<void>();
		let readsB = 0;
		const h = start({
			styleLoaded: (link) => {
				if (!link.href.includes(GEN_B)) return Promise.resolve();
				readsB += 1;
				return readsB === 1 ? heldB.promise : Promise.resolve();
			}
		});
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		h.send(deckMessage(2, { themes: brandOf(GEN_B) }));
		await flush();
		h.send(deckMessage(3, { at: 3, themes: brandOf(GEN_B) }));
		await flush();
		heldB.resolve();
		await flush();
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_A)), theme: 'brand' }]);

		h.send(deckMessage(4, { at: 0, themes: brandOf(GEN_B) }));
		await flush();
		expect(readsB).toBe(2);
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_B)), theme: 'brand' }]);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 4, at: 0 });
	});
});

describe('deck 의 글꼴', () => {
	it('글꼴 하나를 받지 못하면 font-unavailable 에 그 주소를 담아 stop 보다 먼저 보내고 그대로 그린다', async () => {
		const h = start({ fontLoaded: (url) => (url.endsWith('/b1.woff2') ? Promise.reject(new Error('404')) : Promise.resolve()) });
		h.send(deckMessage(1));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('brand');
		expect(h.timers()).toEqual([]);
	});

	it('한도를 넘으면 받지 못한 글꼴을 덱의 차례로 알리고 stop 이 온다. 한도는 부트 값이다', async () => {
		const b1 = deferred<void>();
		const b2 = deferred<void>();
		const h = start({
			fontTimeoutMs: 250,
			fontLoaded: (url) => (url.endsWith('/b1.woff2') ? b1.promise : b2.promise)
		});
		h.send(deckMessage(1));
		await flush();
		// 글꼴을 기다리는 동안은 답하지 않고 장면도 올리지 않는다
		expect(h.replies).toEqual([]);
		expect(h.mounts).toEqual([]);
		expect(h.timers()).toEqual([250]);
		b2.resolve();
		await flush();
		expect(h.replies).toEqual([]);

		h.elapse();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		// 늦게 와도 다시 알리지 않는다
		b1.resolve();
		await flush();
		expect(h.replies).toHaveLength(2);
	});

	it('한도에 걸린 글꼴은 테마 스타일에서 떼고, 그 스타일이 걸려 있는 동안 key·theme·deck 에서도 기다리지 않고 받지 못한 글꼴로 알린다', async () => {
		const b1 = deferred<void>();
		const h = start({
			fontTimeoutMs: 250,
			fontLoaded: (url) => (url.endsWith('/b1.woff2') ? b1.promise : Promise.resolve())
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.dropped).toEqual([]);
		h.elapse();
		await flush();
		// 장면을 올리기 전에 뗀다. 늦게 와도 그 스타일로는 그려지지 않는다
		expect(h.dropped).toEqual([{ css: abs(THEME_CSS.brand), fonts: [abs(FONT.brand1)] }]);
		expect(h.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 1, at: 0 }
		]);
		b1.resolve();
		await flush();

		const before = h.fontCalls.length;
		h.send(key('ArrowRight'));
		await flush();
		h.send({ type: 'theme', theme: 'default' });
		await flush();
		h.send({ type: 'theme', theme: 'brand' });
		await flush();
		h.send(deckMessage(2, { at: 0 }));
		await flush();
		// 한도를 다시 기다리지 않는다(타이머를 부르지 않았다). 뗀 글꼴은 다시 받지 않는다
		expect(h.timers()).toEqual([]);
		expect(h.fontCalls.slice(before).map((c) => c.url)).toEqual([
			abs(FONT.brand2),
			abs(FONT.default1),
			abs(FONT.brand2),
			abs(FONT.brand2)
		]);
		expect(h.replies.slice(2)).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'font-unavailable', seq: 2, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 2, at: 0 }
		]);
		expect(h.dropped).toHaveLength(1);
	});

	it('새 세대의 스타일이 걸리면 앞 세대에서 한도에 걸린 글꼴을 다시 받는다', async () => {
		const late = deferred<void>();
		const fontA = `${GEN_A}/themes/brand/fonts/b1.woff2`;
		const fontB = `${GEN_B}/themes/brand/fonts/b1.woff2`;
		const h = start({ fontTimeoutMs: 250, fontLoaded: (url) => (url.includes(GEN_A) ? late.promise : Promise.resolve()) });
		h.send(deckMessage(1, { themes: brandOf(GEN_A, [fontA]) }));
		await flush();
		h.elapse();
		await flush();
		h.send(deckMessage(2, { themes: brandOf(GEN_B, [fontB]) }));
		await flush();
		expect(h.fontCalls.map((c) => c.url)).toEqual([abs(fontA), abs(fontB)]);
		expect(h.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(fontA)] },
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 2, at: 1 }
		]);
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_B)), theme: 'brand' }]);
	});

	it('글꼴 확인이 던지면 그 글꼴을 받지 못한 글꼴로 알리고 stop 이 온다', async () => {
		const h = start({
			fontLoaded: (url) => {
				if (url.endsWith('/b1.woff2')) throw new Error('글꼴 확인이 던졌다');
				return Promise.resolve();
			}
		});
		h.send(deckMessage(1));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(h.timers()).toEqual([]);
	});

	it('theme-unavailable 과 font-unavailable 이 함께면 그 차례로 stop 보다 먼저 온다. font 의 theme 은 실제로 건 id 다', async () => {
		const h = start({ fontLoaded: () => Promise.reject(new Error('404')) });
		h.send(deckMessage(1, { themes: { default: BOTH_THEMES.default ?? { css: '', fonts: [] } } }));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'theme-unavailable', seq: 1, theme: 'brand' },
			{ type: 'font-unavailable', seq: 1, theme: 'default', fonts: [abs(FONT.default1)] },
			{ type: 'stop', seq: 1, at: 1 }
		]);
	});
});

describe('deck 의 실패', () => {
	it('칸이 틀린 deck 은 seq 를 읽었으면 deck-rejected 로 답하고, 읽지 못했으면 답하지 않는다', async () => {
		const h = start();
		h.send({ ...deckMessage(1), at: -1 });
		h.send({ ...deckMessage(2), scenes: { a: { js: 'https://evil.test/g/0123456789abcdef/a.js', css: [] } } });
		h.send({ ...deckMessage(3), seq: 'x' });
		await flush();
		expect(h.replies).toEqual([
			{ type: 'deck-rejected', seq: 1, message: 'deck 메시지의 칸이 맞지 않다: at' },
			{ type: 'deck-rejected', seq: 2, message: 'deck 메시지의 칸이 맞지 않다: scenes.a.js' }
		]);
		expect(h.expandCalls).toEqual([]);
	});

	it('펴지 못한 덱, 펴다 던진 덱, 범위 밖의 at 은 deck-rejected 로 답하고 그리던 화면은 그대로 둔다', async () => {
		let next: () => unknown = () => PLAN;
		const h = start({
			expandDeck: () => {
				const result = next();
				if (result instanceof Error) throw result;
				if (typeof result !== 'object' || result === null) throw new Error('시험의 결함');
				return 'errors' in result ? { errors: [{ rule: 'deck-shape', path: '', message: '덱은 JSON 객체 하나다' }] } : PLAN;
			}
		});
		h.send(deckMessage(1));
		await flush();
		next = () => ({ errors: [] });
		h.send(deckMessage(2));
		next = () => new Error('장면 메타 목록의 꼴이 맞지 않다');
		h.send(deckMessage(3));
		next = () => PLAN;
		h.send(deckMessage(4, { at: 3 }));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'deck-rejected', seq: 2, message: '덱을 펴지 못했다: [deck-shape] 덱은 JSON 객체 하나다' },
			{ type: 'deck-rejected', seq: 3, message: '덱을 펴지 못했다: 장면 메타 목록의 꼴이 맞지 않다' },
			{ type: 'deck-rejected', seq: 4, message: 'at 3 은 이 덱의 정지 자리(0–2) 밖이다' }
		]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});

	it('deck 메시지의 덱이 JSON 값이 아니거나 장면 메타 목록의 꼴이 아니면 펴는 함수에 넘기지 않고 deck-rejected 로 답한다', async () => {
		const h = start();
		const cyclic: Record<string, unknown> = { v: 1 };
		cyclic.self = cyclic;
		h.send({ ...deckMessage(1), deck: { v: 1, at: new Date(0) } });
		h.send({ ...deckMessage(2), deck: cyclic });
		h.send({ ...deckMessage(3), deck: { v: 1, segments: [undefined] } });
		h.send({ ...deckMessage(4), sceneMetas: { scenes: [{ id: 'a' }] } });
		h.send({ ...deckMessage(5), sceneMetas: [] });
		await flush();
		expect(h.replies).toEqual([
			{ type: 'deck-rejected', seq: 1, message: '덱을 펴지 못했다: deck 이 JSON 값이 아니다' },
			{ type: 'deck-rejected', seq: 2, message: '덱을 펴지 못했다: deck 이 JSON 값이 아니다' },
			{ type: 'deck-rejected', seq: 3, message: '덱을 펴지 못했다: deck 이 JSON 값이 아니다' },
			{ type: 'deck-rejected', seq: 4, message: '덱을 펴지 못했다: sceneMetas 의 장면 메타 0 의 꼴이 맞지 않다' },
			{ type: 'deck-rejected', seq: 5, message: '덱을 펴지 못했다: sceneMetas 가 장면 메타 목록({ scenes: [...] })이 아니다' }
		]);
		expect(h.expandCalls).toEqual([]);
	});

	it('펴 놓은 덱의 값이 맞지 않으면 deck-rejected 로 답한다', async () => {
		const bad: TimelineJson = { ...PLAN, stops: [{ segment: 5, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null }] };
		const h = start({ expandDeck: () => bad });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'deck-rejected', seq: 1, message: '펴 놓은 덱의 값이 맞지 않다: stops.0.segment' }
		]);
	});

	it('그 구간의 장면이 scenes 에 없으면 장면 id 를 적은 상자를 그리고 stop 으로, 장면 청크가 올라오지 못하면 stop-failed 로 답한다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 2, scenes: { a: { js: `${GEN}/scenes/a.js`, css: [] } } }));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 2 }]);
		expect(themeRoot(h.root).textContent).toBe('장면 b 가 없습니다');
		// 그 장면의 청크를 불러오지 못한다
		h.send(deckMessage(2, { at: 2, scenes: { b: { js: `${GEN}/scenes/missing.js`, css: [] } } }));
		await flush();
		expect(h.replies[1]).toEqual({ type: 'stop-failed', seq: 2, at: 2, message: expect.stringContaining('없는 청크') });
	});

	it('테마를 거는 일이 던지면 stop-failed 로 답하고 걸던 스타일을 남기지 않는다. 덱은 남아 다음 key 를 받는다', async () => {
		let broken = true;
		const h = start({
			styleLoaded: (link) => {
				if (broken && link.dataset.themeStyle !== undefined) throw new Error('스타일 확인이 던졌다');
				return Promise.resolve();
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: 0, message: expect.stringContaining('스타일 확인이 던졌다') }]);
		expect(themeLinks()).toEqual([]);
		expect(h.mounts).toEqual([]);

		broken = false;
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.slice(1)).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(themeLinks()).toEqual([{ href: abs(THEME_CSS.brand), theme: 'brand' }]);
	});
});

const key = (code: string, shiftKey = false) => ({ type: 'key', code, shiftKey });
const isUpdate = (u: unknown): u is { label: string; input: Input } => typeof u === 'object' && u !== null && 'label' in u && 'input' in u;
const stops = (replies: unknown[]): unknown[] =>
	replies.filter((r) => typeof r === 'object' && r !== null && 'type' in r && r.type === 'stop');

describe('key: 정지 자리 건너뛰기', () => {
	it('다음·앞·처음·끝 키로 정지 자리를 옮겨 그 자리의 기준 화면을 그리고, 덱의 seq 와 새 at 으로 stop 을 답한다', async () => {
		const h = start();
		h.send(deckMessage(7, { at: 0 }));
		await flush();
		const steps: [string, number, string][] = [
			['ArrowRight', 1, 'a:하나'],
			['ArrowDown', 2, 'b:둘'],
			['ArrowLeft', 1, 'a:하나'],
			['ArrowUp', 0, 'a:하나'],
			['Space', 1, 'a:하나'],
			['PageDown', 2, 'b:둘'],
			['PageUp', 1, 'a:하나'],
			['End', 2, 'b:둘'],
			['Home', 0, 'a:하나']
		];
		for (const [code, at, text] of steps) {
			h.send(key(code));
			await flush();
			expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 7, at });
			expect(themeRoot(h.root).textContent).toBe(text);
			expect(themeRoot(h.root).dataset.theme).toBe('brand');
		}
		expect(stops(h.replies)).toHaveLength(1 + steps.length);
		// 자리를 옮겨도 덱은 다시 펴지 않는다. 구간이 둘뿐이라 처음에 두 구간을 다 띄우고, 그 뒤로는 다시 올리지 않는다.
		// 지금 구간은 그 자리의 입력으로 update 하고, 다른 구간은 입력이 바뀔 때만(지금 구간에서 앞뒤 구간이 될 때) update 한다
		expect(h.expandCalls).toHaveLength(1);
		expect(h.mounts).toHaveLength(2);
		const A_HERE = ['a', 0.5, 0.8, 'active'];
		const A_FIRST = ['a', 0, 0, 'active'];
		const A_BEFORE = ['a', 0.5, 0.8, 'idle'];
		const B_HERE = ['b', 1, 2.25, 'active'];
		const B_NEXT = ['b', 1, 2.25, 'idle'];
		// 한 이동 안에서는 지금 구간을 먼저 그리고 앞뒤 구간을 그린다
		expect(h.updates.map((u) => (isUpdate(u) ? [u.label, u.input.progress, u.input.time, u.input.phase] : u))).toEqual([
			A_HERE,
			B_HERE,
			A_BEFORE,
			A_HERE,
			B_NEXT,
			A_FIRST,
			A_HERE,
			B_HERE,
			A_BEFORE,
			A_HERE,
			B_NEXT,
			B_HERE,
			A_BEFORE,
			A_FIRST,
			B_NEXT
		]);
	});

	it('끝에서 더 가는 키와 처음에서 더 돌아가는 키는 효과가 없어 답하지 않는다. 처음·끝 키는 그 자리에 있어도 다시 그려 답한다. shiftKey 는 이동을 바꾸지 않는다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 2 }));
		await flush();
		const updates = h.updates.length;
		h.send(key('ArrowRight'));
		await flush();
		// 효과가 없는 키는 그리지 않는다
		expect(h.updates).toHaveLength(updates);
		h.send(key('End', true));
		await flush();
		h.send(key('Home'));
		await flush();
		h.send(key('ArrowLeft', true));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 1, at: 0 }
		]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		// 키는 모두 재생에 넣었다. 재생이 효과를 내지 않은 키(다음·앞)에는 답이 없다
		expect(h.playback.events.filter((e) => !('settled' in e))).toEqual([{ seek: 2 }, { next: true }, { last: true }, { first: true }, { prev: true }]);
	});

	it('모르는 code 와 꼴이 틀린 key 는 버린다. 덱이 없으면 key 와 theme 을 버린다', async () => {
		const h = start();
		h.send(key('ArrowRight'));
		h.send({ type: 'theme', theme: 'default' });
		await flush();
		expect(h.replies).toEqual([]);
		expect(h.mounts).toEqual([]);

		h.send(deckMessage(1, { at: 0 }));
		await flush();
		h.send(key('KeyA'));
		h.send(key('Enter'));
		h.send({ type: 'key', code: 'ArrowRight' });
		h.send({ type: 'key', code: 'ArrowRight', shiftKey: 'yes' });
		h.send({ type: 'key', code: 7, shiftKey: false });
		h.send({ type: 'theme', theme: '../evil' });
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		// 지금 구간 a 와 다음 구간 b 를 한 번씩 올렸을 뿐이다
		expect(h.mounts).toHaveLength(2);
	});

	it('load 가 오거나 deck 이 거절되면 덱이 없어져 key 를 버린다', async () => {
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b'),
				[abs(`${GEN}/scenes/c.js`)]: fakeScene('c')
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		h.send(loadMessage(2, 'c'));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'mounted', seq: 2, scene: 'c' }
		]);

		h.send(deckMessage(3, { at: 0 }));
		await flush();
		h.send({ ...deckMessage(4), at: 'x' });
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.slice(2)).toEqual([
			{ type: 'stop', seq: 3, at: 0 },
			{ type: 'deck-rejected', seq: 4, message: 'deck 메시지의 칸이 맞지 않다: at' }
		]);
	});

	it('자리를 그리는 사이 다음 key 가 오면 앞 자리는 답하지 않고 마지막 key 의 자리만 답한다. 커서는 key 마다 바로 옮긴다', async () => {
		const held = deferred<void>();
		const h = start({ styleLoaded: (link) => (link.href.endsWith('/a.css') ? held.promise : Promise.resolve()) });
		// 정지 자리 2(구간 1 의 장면 b)를 그리려면 앞 구간의 장면 a 도 올린다. a 의 스타일을 기다리는 사이 key 가 둘 온다.
		// 일마다 a 의 스타일을 다시 걸고 기다린다
		h.send(deckMessage(1, { at: 2 }));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		held.resolve();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		// 앞 일들이 기다리던 장면 스타일은 뗐다. 남은 것은 마지막 key 가 건 하나다
		expect(document.head.querySelectorAll('link[data-scene-style="a"]')).toHaveLength(1);
		// 첫 deck 은 지금 구간 b 를 a 를 기다리지 않고 올렸다. a 는 마지막 key 가 지금 구간으로 올렸다
		expect(h.mounts).toEqual([
			expect.objectContaining({ label: 'b', input: expect.objectContaining({ phase: 'active' }) }),
			expect.objectContaining({ label: 'a', input: expect.objectContaining({ progress: 0, time: 0, phase: 'active' }) })
		]);
	});

	it('그리던 자리가 stop-failed 여도 덱은 남아 key 로 다른 자리로 간다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 2, scenes: { a: { js: `${GEN}/scenes/a.js`, css: [] }, b: { js: `${GEN}/scenes/missing.js`, css: [] } } }));
		await flush();
		h.send(key('Home'));
		await flush();
		// 덱은 남아 처음 자리로 가서 a 를 그린다. 다음 구간 b 를 불러오지 못하니 그 이동도 b 의 까닭으로 stop-failed 다
		expect(h.replies).toEqual([
			{ type: 'stop-failed', seq: 1, at: 2, message: expect.stringContaining('없는 청크') },
			{ type: 'stop-failed', seq: 1, at: 0, message: expect.stringMatching(/앞뒤 구간 1\(장면 b\).*없는 청크/) }
		]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});
});

/** a 와 같지만 update 가 updated() 가 돌려준 것을 돌려준다(약속을 쥐거나 던지게 한다) */
const updatingScene = (updated: () => void | Promise<void>, mounts: unknown[] = []) => ({
	scene: { id: 'a', version: 1 },
	configureMedia: () => {},
	mount: (target: HTMLElement, input: Input) => {
		mounts.push(input);
		const p = target.ownerDocument.createElement('p');
		p.textContent = `a:${String(input.props.title)}`;
		target.append(p);
		return { update: () => updated(), destroy: () => p.remove() };
	}
});

/**
 * 무대의 CSS 움직임 가짜. @keyframes 애니메이션 spin 과 전환 hover 가 늘 하나씩 있다(구간마다 따로다). 부름마다 무엇을 했는지와 그때까지 온
 * 답의 수를 적고, motions 가 받은 무대 뿌리를 roots 에 적는다. 움직임은 pause 하면 멈추고 play 하면 다시 흐른다
 */
function fakeMotions(replies: () => number): { motions: PlayerOptions['motions']; log: unknown[]; roots: HTMLElement[] } {
	const log: unknown[] = [];
	const roots: HTMLElement[] = [];
	const named = (name: string): Motion => {
		let playState: AnimationPlayState = 'running';
		return {
			get currentTime() {
				return null;
			},
			set currentTime(value) {
				log.push({ [name]: `currentTime=${String(value)}`, replies: replies() });
			},
			get playState() {
				return playState;
			},
			pause: () => {
				playState = 'paused';
				log.push({ [name]: 'pause', replies: replies() });
			},
			play: () => {
				playState = 'running';
				log.push({ [name]: 'play', replies: replies() });
			},
			finish: () => log.push({ [name]: 'finish', replies: replies() })
		};
	};
	const byRoot = new Map<HTMLElement, { spin: Motion; hover: Motion }>();
	const motions = (root: HTMLElement): Motions => {
		roots.push(root);
		const own = byRoot.get(root) ?? { spin: named('spin'), hover: named('hover') };
		byRoot.set(root, own);
		return { list: () => [own.spin, own.hover], isKeyframes: (m) => m === own.spin, isTransition: (m) => m === own.hover };
	};
	return { motions, log, roots };
}

describe('같은 구간 안의 이동과 CSS 움직임', () => {
	it('같은 구간 안에서 옮기면 장면을 다시 올리지 않고 그 자리의 입력으로 update 한 뒤 stop 으로 답한다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		const before = themeRoot(h.root).querySelector('p');
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 0 }
		]);
		// 지금 구간 a 와 다음 구간 b 를 처음에 한 번씩 올렸고, 입력이 바뀐 a 만 update 한다
		expect(h.mounts).toHaveLength(2);
		expect(h.updates).toEqual([
			{
				label: 'a',
				input: {
					progress: 0,
					time: 0,
					props: { title: '하나' },
					phase: 'active',
					mode: 'edit',
					seed: 11,
					canvas: { width: 1280, height: 800 }
				}
			}
		]);
		// 처음 올린 요소가 그대로 있다(걸려 있던 CSS 움직임도 요소와 함께 남는다)
		expect(before?.isConnected).toBe(true);
		expect(themeRoot(h.root).querySelector('p')).toBe(before);
	});

	it('건 테마가 바뀌거나 새 deck 이 오면 구간을 다시 올리고, 구간만 바뀌면 띄워 둔 구간을 update 한다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 2 }));
		await flush();
		h.send(key('Home'));
		await flush();
		h.send({ type: 'theme', theme: 'default' });
		await flush();
		h.send(deckMessage(2, { at: 1 }));
		await flush();
		expect(stops(h.replies)).toEqual([
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 2, at: 1 }
		]);
		// 처음 deck 이 두 구간을 올리고, 테마를 바꾸면 두 구간을 그 테마로, 새 deck 이 오면 그 덱의 테마로 다시 올린다
		expect(h.mounts.map((m) => (typeof m === 'object' && m !== null ? Reflect.get(m, 'theme') : null))).toEqual([
			'brand',
			'brand',
			'default',
			'default',
			'brand',
			'brand'
		]);
		// 구간 1 에서 구간 0 으로 간 Home 은 띄워 둔 두 구간을 update 한다(a 는 지금 구간으로, b 는 다음 구간으로)
		expect(h.updates.map((u) => (isUpdate(u) ? [u.label, u.input.phase] : u))).toEqual([
			['a', 'active'],
			['b', 'idle']
		]);
	});

	it('update 가 돌려준 약속이 끝난 뒤에 stop 으로 답한다. 그 사이 다음 key 가 오면 앞 자리는 답하지 않는다', async () => {
		const held = deferred<void>();
		const h = start({
			chunks: { [abs(`${GEN}/scenes/a.js`)]: updatingScene(() => held.promise), [abs(`${GEN}/scenes/b.js`)]: fakeScene('b') }
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		h.send(key('End'));
		await flush();
		held.resolve();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 2 }
		]);
		expect(themeRoot(h.root).textContent).toBe('b:둘');
	});

	it('update 가 던지거나 거절하면 stop-failed 로 답하고 장면을 거둔다. 덱은 남아 다음 key 에 다시 올린다', async () => {
		let next: () => void | Promise<void> = () => {
			throw new Error('update 가 던졌다');
		};
		const mounts: unknown[] = [];
		const h = start({ chunks: { [abs(`${GEN}/scenes/a.js`)]: updatingScene(() => next(), mounts), [abs(`${GEN}/scenes/b.js`)]: fakeScene('b') } });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies.slice(1)).toEqual([{ type: 'stop-failed', seq: 1, at: 0, message: 'update 가 던졌다' }]);
		// a 를 거두고 숨겨 띄운 다음 구간 b 만 남는다
		const onlyB = (): unknown => [...h.root.children].map((stage) => [stage.textContent, stage.hasAttribute('inert')]);
		expect(onlyB()).toEqual([['b:둘', true]]);

		// 거둔 뒤에는 같은 구간이어도 다시 올린다. 다시 올린 장면의 update 가 거절하면 같은 길로 답한다
		h.send(key('Home'));
		await flush();
		next = () => Promise.reject(new Error('update 가 거절했다'));
		h.send(deckMessage(2, { at: 1 }));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies.slice(2)).toEqual([
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 2, at: 1 },
			{ type: 'stop-failed', seq: 2, at: 0, message: 'update 가 거절했다' }
		]);
		expect(mounts).toHaveLength(3);
		expect(onlyB()).toEqual([['b:둘', true]]);
	});

	it('그만둔 update 가 늦게 거절해도 더 새 update 가 쓰는 장면을 거두지 않는다. 답은 마지막 자리의 stop 하나다', async () => {
		const first = deferred<void>();
		const second = deferred<void>();
		const pending = [first, second];
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => pending.shift()?.promise),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		const before = themeRoot(h.root).querySelector('p');
		h.send(key('ArrowLeft'));
		await flush();
		h.send(key('Home'));
		await flush();
		first.reject(new Error('앞 update 가 거절했다'));
		await flush();
		expect(before?.isConnected).toBe(true);
		expect(themeRoot(h.root).querySelector('p')).toBe(before);
		second.resolve();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 0 }
		]);
		expect(before?.isConnected).toBe(true);
	});

	it('더 새 update 가 이미 답한 뒤 그만둔 update 가 거절해도 장면은 남고 답은 더 가지 않는다', async () => {
		const first = deferred<void>();
		const pending: Array<Promise<void> | undefined> = [first.promise, undefined];
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => pending.shift()),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		const before = themeRoot(h.root).querySelector('p');
		h.send(key('ArrowLeft'));
		await flush();
		h.send(key('Home'));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 0 }
		]);
		first.reject(new Error('앞 update 가 거절했다'));
		await flush();
		expect(h.replies).toHaveLength(2);
		expect(before?.isConnected).toBe(true);
		expect(themeRoot(h.root).querySelector('p')).toBe(before);
	});

	it('update 를 기다리는 사이 다른 구간으로 옮기고 그만둔 update 가 늦게 거절해도 앞 구간을 거두지 않는다. 답은 새 자리의 stop 이다', async () => {
		const first = deferred<void>();
		const second = deferred<void>();
		const pending = [first, second];
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => pending.shift()?.promise),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		const before = themeRoot(h.root).querySelector('p');
		h.send(key('ArrowLeft'));
		await flush();
		// 구간 1 로 가면 a 는 앞 구간이 되어 그 입력으로 update 한다(second). 새 자리는 그 약속까지 기다린다
		h.send(key('End'));
		await flush();
		first.reject(new Error('앞 update 가 거절했다'));
		await flush();
		expect(before?.isConnected).toBe(true);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		second.resolve();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 2 }
		]);
		expect(themeRoot(h.root).textContent).toBe('b:둘');
		// a 는 앞 구간으로 숨겨 둔다
		expect(before?.isConnected).toBe(true);
	});

	it('정지 자리를 다 그린 뒤 stop 답 앞에서 무대의 CSS 움직임을 그 자리의 기준 시각으로 맞춘다. 올릴 때와 update 할 때 모두다', async () => {
		let replies = (): number => 0;
		const fake = fakeMotions(() => replies());
		const h = start({ motions: fake.motions });
		replies = () => h.replies.length;
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		h.send(key('End'));
		await flush();
		// 자리 1 에 a(0.8초)를 올리며 다음 구간 b(2.25초)를 함께 올리고, 자리 0(0초)으로 a 를 update 하고, 자리 2 로 가며 a(앞 구간의
		// 마지막 자리 0.8초)와 b(2.25초)를 update 했다. 구간마다 그 구간의 시각으로 맞추고, 맞춘 때는 저마다 그 자리의 stop 앞이다
		const held = (ms: number, replied: number) => [
			{ spin: 'pause', replies: replied },
			{ spin: `currentTime=${ms}`, replies: replied },
			{ hover: 'finish', replies: replied }
		];
		// 한 이동 안에서는 지금 구간을 먼저 맞춘다(자리 2 에서는 b 다음에 a)
		expect(fake.log).toEqual([...held(800, 0), ...held(2250, 0), ...held(0, 1), ...held(2250, 2), ...held(800, 2)]);
		expect(stops(h.replies)).toHaveLength(3);
		// 무대 뿌리 안(장면을 올린 테마 뿌리)의 움직임이다. 같은 구간의 update 는 같은 뿌리를 본다
		const [aRoot, bRoot] = fake.roots;
		expect(fake.roots.map((r) => (r === aRoot ? 'a' : r === bRoot ? 'b' : '?'))).toEqual(['a', 'b', 'a', 'b', 'a']);
		expect(bRoot).toBe(themeRoot(h.root));
		// a 는 앞 구간으로 숨겨 둔다
		expect(aRoot?.isConnected).toBe(true);
	});

	it('장면의 준비 약속이 끝나기 전에는 움직임을 맞추지 않고, load 는 움직임을 맞추지 않는다', async () => {
		const ready = deferred<void>();
		const fake = fakeMotions(() => 0);
		const h = start({
			motions: fake.motions,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: {
					...fakeScene('a'),
					mount: (target: HTMLElement, input: Input) => ({ ...fakeScene('a').mount(target, input), ready: ready.promise })
				},
				// 다음 구간 b 도 같은 준비 약속을 쥔다
				[abs(`${GEN}/scenes/b.js`)]: {
					...fakeScene('b'),
					mount: (target: HTMLElement, input: Input) => ({ ...fakeScene('b').mount(target, input), ready: ready.promise })
				},
				[abs(`${GEN}/scenes/c.js`)]: fakeScene('c')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(fake.log).toEqual([]);
		expect(h.replies).toEqual([]);
		ready.resolve();
		await flush();
		// a 와 b 를 저마다 맞췄다
		expect(fake.log).toHaveLength(6);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);

		h.send(loadMessage(2, 'c'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'mounted', seq: 2, scene: 'c' });
		expect(fake.log).toHaveLength(6);
	});

	it('앞으로 가는 이동은 지금 구간에서 엔진이 멈춘 @keyframes 애니메이션만 다시 흐르게 하고, 장면이 멈춰 둔 것은 멈춘 채 둔다. 건너뛰면 다시 멈춘다', async () => {
		const log: string[] = [];
		const byRoot = new Map<HTMLElement, Motion[]>();
		// 장면마다 흐르는 spin 과 장면이 멈춰 둔 still 이 있다. 적을 때 그 무대 뿌리가 그린 장면의 이름(a, b)을 붙인다
		const motions = (root: HTMLElement): Motions => {
			const label = (root.textContent ?? '').slice(0, 1);
			const named = (name: string, state: AnimationPlayState): Motion => {
				let playState = state;
				return {
					get currentTime() {
						return null;
					},
					set currentTime(value) {
						log.push(`${label}:${name}.currentTime=${String(value)}`);
					},
					get playState() {
						return playState;
					},
					pause: () => {
						playState = 'paused';
						log.push(`${label}:${name}.pause`);
					},
					play: () => {
						playState = 'running';
						log.push(`${label}:${name}.play`);
					},
					finish: () => log.push(`${label}:${name}.finish`)
				};
			};
			const own = byRoot.get(root) ?? [named('spin', 'running'), named('still', 'paused')];
			byRoot.set(root, own);
			return { list: () => own, isKeyframes: () => true, isTransition: () => false };
		};
		const h = start({ motions });
		/** label 의 장면에 적힌 것을 꺼낸다(꺼낸 것은 log 에서 뺀다) */
		const take = (label: string): string[] => {
			const mine = (line: string): boolean => line.startsWith(`${label}:`);
			const lines = log.filter(mine);
			const rest = log.filter((line) => !mine(line));
			log.splice(0, log.length, ...rest);
			return lines;
		};
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(take('a')).toEqual(['a:spin.pause', 'a:spin.currentTime=0', 'a:still.currentTime=0']);
		// 다음 키: 같은 구간 안에서 앞으로 간다. 엔진이 멈춘 spin 만 그 시각에서 다시 흐른다
		h.send(key('ArrowRight'));
		await flush();
		expect(take('a')).toEqual(['a:spin.play']);
		// 처음 키: 건너뛰어 다시 기준 시각에 멈춘다
		h.send(key('Home'));
		await flush();
		expect(take('a')).toEqual(['a:spin.pause', 'a:spin.currentTime=0', 'a:still.currentTime=0']);
		h.send(key('ArrowRight'));
		await flush();
		expect(take('a')).toEqual(['a:spin.play']);
		// 다음 구간 b 는 숨겨 띄운 채 그 기준 시각에 멈춰 있다(다시 흐르게 하지 않는다)
		expect(take('b')).toEqual(['b:spin.pause', 'b:spin.currentTime=2250', 'b:still.currentTime=2250']);
		expect(stops(h.replies)).toHaveLength(4);
	});
});

describe('준비됨(settle) 뒤의 답', () => {
	it('답이 settle 뒤에 간다(프레임 둘·글꼴 준비 앞에서는 답이 없다). 움직임은 프레임 앞에서 맞춘다', async () => {
		const fonts = deferred<void>();
		let replies = (): number => 0;
		const fake = fakeMotions(() => replies());
		const h = start({ heldFrames: true, fontsReady: () => fonts.promise, motions: fake.motions });
		replies = () => h.replies.length;
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		// 장면은 올렸고 움직임도 맞췄지만(지금 구간 a 와 다음 구간 b), 문서의 글꼴이 아직이라 답하지 않는다. 프레임도 아직 세지 않는다
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(fake.log).toHaveLength(6);
		expect(h.replies).toEqual([]);
		expect(h.frames()).toBe(0);
		expect(h.timers()).toEqual([15_000]);

		fonts.resolve();
		await flush();
		expect(h.replies).toEqual([]);
		expect(h.frames()).toBe(1);
		h.frame();
		await flush();
		expect(h.replies).toEqual([]);
		h.frame();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(h.timers()).toEqual([]);

		// 같은 구간 안의 update 도 같은 차례다
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.updates).toHaveLength(1);
		expect(h.replies).toHaveLength(1);
		h.frame();
		await flush();
		h.frame();
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
	});

	it('한도 안에 준비되지 않으면 그린 화면을 둔 채 stop-failed 로 답한다', async () => {
		const h = start({ fontsReady: () => new Promise<void>(() => {}) });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(h.replies).toEqual([]);
		expect(h.timers()).toEqual([15_000]);
		h.elapse();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop-failed', seq: 1, at: 1, message: '15초 안에 준비되지 않았다(장면의 준비 약속, 문서의 글꼴, 프레임 둘)' }
		]);
		// 시간 넘김에서는 장면을 거두지 않는다
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		// 덱은 남아 다음 key 를 받는다
		h.send(key('End'));
		await flush();
		h.elapse();
		await flush();
		expect(h.replies.at(-1)).toEqual(expect.objectContaining({ type: 'stop-failed', seq: 1, at: 2 }));
		expect(themeRoot(h.root).textContent).toBe('b:둘');
	});

	it('장면의 준비 약속이 거절되면 그 까닭으로 stop-failed 를 답하고 장면을 거둔다', async () => {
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
		await flush();
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: 1, message: '장면이 준비되지 못했다' }]);
		// 지금 구간 a 를 거두고, 숨겨 띄운 다음 구간 b 만 남는다
		expect([...h.root.children].map((stage) => [stage.textContent, stage.hasAttribute('inert')])).toEqual([['b:둘', true]]);
		expect(h.timers()).toEqual([]);
	});

	it('답이 오기 전에 key 가 쌓이면 뒤 이동이 앞 settle 을 취소하고 마지막 이동만 답한다', async () => {
		const h = start({ heldFrames: true });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		// 첫 자리의 settle 이 프레임을 기다린다. 허브는 답을 기다리지 않고 key 를 보낸다
		expect(h.frames()).toBe(1);
		h.send(key('ArrowRight'));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		// 앞 이동들의 프레임은 거두고 마지막 이동의 것만 남는다. 한도 타이머도 하나다
		expect(h.frames()).toBe(1);
		expect(h.timers()).toEqual([15_000]);
		expect(h.replies).toEqual([]);
		h.frame();
		await flush();
		h.frame();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(h.timers()).toEqual([]);
	});

	it('더 새 deck 이 오면 앞 deck 의 settle 은 답하지 않는다', async () => {
		const h = start({ heldFrames: true });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		h.send(deckMessage(2, { at: 2 }));
		await flush();
		h.frame();
		await flush();
		h.frame();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 2, at: 2 }]);
	});
});

describe('theme: 지금 자리의 테마 바꾸기', () => {
	it('지금 자리를 고른 테마로 다시 그리고 stop 을 답한다. 고른 테마는 다음 key 에도 남는다', async () => {
		const h = start();
		h.send(deckMessage(5, { at: 1 }));
		await flush();
		h.send({ type: 'theme', theme: 'default' });
		await flush();
		expect(h.replies.slice(1)).toEqual([{ type: 'stop', seq: 5, at: 1 }]);
		expect(themeRoot(h.root).dataset.theme).toBe('default');
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(h.expandCalls).toHaveLength(1);

		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 5, at: 2 });
		expect(themeRoot(h.root).dataset.theme).toBe('default');
		// 두 테마 스타일이 다 남아 있고 같은 주소는 한 번만 걸렸다
		expect(themeLinks().map((l) => l.theme)).toEqual(['brand', 'default']);
	});

	it('세대에 없는 테마를 고르면 theme-unavailable 뒤에 default 로 그린 stop 이 온다. 글꼴 알림도 같은 규칙이다', async () => {
		const h = start({ fontLoaded: (url) => (url.endsWith('/d1.woff2') ? Promise.reject(new Error('404')) : Promise.resolve()) });
		h.send(deckMessage(2, { at: 0 }));
		await flush();
		h.send({ type: 'theme', theme: 'missing' });
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 2, at: 0 },
			{ type: 'theme-unavailable', seq: 2, theme: 'missing' },
			{ type: 'font-unavailable', seq: 2, theme: 'default', fonts: [abs(FONT.default1)] },
			{ type: 'stop', seq: 2, at: 0 }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('default');
	});

	it('새 deck 은 그 덱의 테마와 at 에서 다시 시작한다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		h.send({ type: 'theme', theme: 'default' });
		h.send(key('End'));
		await flush();
		h.send(deckMessage(2, { at: 1 }));
		await flush();
		expect(h.replies.slice(1)).toEqual([
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 2, at: 1 }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('brand');
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 2, at: 2 });
	});
});

describe('deck 의 경합과 닫기', () => {
	it('다른 구간을 그리는 일이 스타일을 기다리는 사이 그만둔 일의 준비 약속이 늦게 거절되어도 그리던 화면을 거두지 않고 답하지 않는다', async () => {
		const aReady = deferred<void>();
		const bStyle = deferred<void>();
		let holdB = false;
		let aMounts = 0;
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: {
					...fakeScene('a'),
					// 처음 올린 a 만 준비 약속을 쥔다
					mount: (target: HTMLElement, input: Input) => {
						aMounts += 1;
						return { ...fakeScene('a').mount(target, input), ready: aMounts === 1 ? aReady.promise : undefined };
					}
				},
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			},
			styleLoaded: (link) => (holdB && link.href.endsWith('/assets/b.css') ? bStyle.promise : Promise.resolve())
		});
		const scenes = {
			a: { js: `${GEN}/scenes/a.js`, css: [] },
			b: { js: `${GEN}/scenes/b.js`, css: [`${GEN}/assets/b.css`] }
		};
		h.send(deckMessage(1, { at: 1, scenes }));
		await flush();
		// a 의 준비 약속을 기다리느라 아직 답이 없다
		expect(h.replies).toEqual([]);
		holdB = true;
		h.send(deckMessage(2, { at: 2, scenes }));
		await flush();
		aReady.reject(new Error('앞 장면이 늦게 거절했다'));
		await flush();
		// 새 deck 이 b 의 스타일을 기다리는 동안 화면은 비지 않고, 그만둔 deck 은 답하지 않는다
		expect(h.replies).toEqual([]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		bStyle.resolve();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 2, at: 2 }]);
		expect(themeRoot(h.root).textContent).toBe('b:둘');
	});

	it('테마 스타일을 기다리는 사이 더 새 deck 이 오면 앞 deck 은 답하지 않는다', async () => {
		const held = deferred<void>();
		const h = start({ styleLoaded: (link) => (link.href.includes('/brand/') ? held.promise : Promise.resolve()) });
		h.send(deckMessage(1));
		await flush();
		h.send(deckMessage(2, { themes: { default: BOTH_THEMES.default ?? { css: '', fonts: [] } } }));
		await flush();
		held.resolve();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'theme-unavailable', seq: 2, theme: 'brand' },
			{ type: 'stop', seq: 2, at: 1 }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('default');
		// 그만둔 앞 deck 만 기다리던 테마 스타일은 읽힌 뒤 걸지 않고 뗀다
		expect(themeLinks().map((l) => l.theme)).toEqual(['default']);
		// 새 deck 의 두 구간만 올렸다
		expect(h.mounts).toHaveLength(2);
	});

	it('글꼴을 기다리는 사이 더 새 load 가 오면 deck 은 답하지 않고 한도 타이머를 남기지 않는다', async () => {
		const font = deferred<void>();
		const h = start({
			fontLoaded: () => font.promise,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
				[abs(`${GEN}/scenes/c.js`)]: fakeScene('c')
			}
		});
		h.send(deckMessage(1));
		await flush();
		expect(h.timers()).toEqual([15_000]);
		h.send(loadMessage(2, 'c'));
		await flush();
		expect(h.timers()).toEqual([]);
		font.resolve();
		await flush();
		expect(h.replies).toEqual([{ type: 'mounted', seq: 2, scene: 'c' }]);
		expect(themeRoot(h.root).hasAttribute('data-theme')).toBe(false);
		expect(themeRoot(h.root).textContent).toBe('c:제목');
	});

	it('load 를 기다리는 사이 더 새 deck 이 오면 load 는 답하지 않고, 지나간 seq 의 deck 은 받지 않는다', async () => {
		const slow = deferred<unknown>();
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b'),
				[abs(`${GEN}/scenes/c.js`)]: slow.promise
			}
		});
		h.send(loadMessage(1, 'c'));
		h.send(deckMessage(2));
		await flush();
		slow.resolve(fakeScene('c'));
		await flush();
		h.send(deckMessage(2));
		h.send(deckMessage(1));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 2, at: 1 }]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});

	it('close() 뒤에는 테마·글꼴·장면이 늦게 와도 답하지 않고 타이머를 남기지 않는다', async () => {
		const style = deferred<void>();
		const first = start({ styleLoaded: () => style.promise });
		first.send(deckMessage(1));
		await flush();
		first.close();
		style.resolve();
		await flush();
		expect(first.replies).toEqual([]);
		expect(first.mounts).toEqual([]);

		const font = deferred<void>();
		const second = start({ fontLoaded: () => font.promise });
		second.send(deckMessage(1));
		await flush();
		expect(second.timers()).toEqual([15_000]);
		second.close();
		expect(second.timers()).toEqual([]);
		font.resolve();
		await flush();
		expect(second.replies).toEqual([]);
		expect(second.mounts).toEqual([]);
		expect(second.root.children).toHaveLength(0);

		// 닫은 뒤에 온 메시지에는 답하지 않는다
		const third = start();
		third.close();
		third.send(deckMessage(1));
		await flush();
		expect(third.replies).toEqual([]);
	});
});

// ---------- 재생의 효과 ----------

/** 앞으로 재생을 보는 덱. 자리 1 은 같은 구간 안에서 800ms, 자리 2 는 구간을 넘어 1000ms 걸린다 */
const FLOW: TimelineJson = {
	...PLAN,
	stops: [
		{ segment: 0, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null },
		{ segment: 0, progress: 0.5, at: 0.8, dur: 800, ease: 'ease-in-out', autoAfter: null },
		{ segment: 1, progress: 1, at: 2.25, dur: 1000, ease: 'ease-in-out', autoAfter: null }
	]
};

/** 자리 1 에 1.5초의 자동 진행 대기가 있는 덱 */
const WAITING: TimelineJson = { ...PLAN, stops: PLAN.stops.map((stop, i) => (i === 1 ? { ...stop, autoAfter: 1500 } : stop)) };

/** 프레임을 둘 지난다(준비됨이 기다리는 프레임 둘. 그 사이의 tick 도 함께 지난다) */
const passFrames = async (h: Harness): Promise<void> => {
	await flush();
	h.frame();
	await flush();
	h.frame();
	await flush();
};

/** 구간 label 의 장면이 마지막으로 받은 입력. update 한 적이 없으면 올릴 때의 입력이다 */
const lastInput = (h: Harness, label: string): Input | undefined => {
	const of = (list: unknown[]) => list.filter(isUpdate).filter((u) => u.label === label);
	return (of(h.updates).at(-1) ?? of(h.mounts).at(-1))?.input;
};

const settledEvents = (h: Harness): PlaybackEventJson[] => h.playback.events.filter((e) => 'settled' in e);
const ticks = (h: Harness): number => h.playback.events.filter((e) => 'tick' in e).length;

/**
 * 구간마다의 CSS 움직임 가짜. 장면마다 흐르는 spin 과 장면이 멈춰 둔 still 이 있다. 부름은 그 무대 뿌리가 그린 장면의 이름(a, b)을
 * 붙여 적는다. take 는 한 장면의 줄을 꺼내고(꺼낸 것은 지운다), reads 는 그 장면의 움직임을 읽은 수다(motions 를 부른 수)
 */
function labelledMotions(): { motions: PlayerOptions['motions']; take(label: string): string[]; reads(label: string): number } {
	const log: string[] = [];
	const byRoot = new Map<HTMLElement, Motion[]>();
	const counts = new Map<string, number>();
	const motions = (root: HTMLElement): Motions => {
		const label = (root.textContent ?? '').slice(0, 1);
		counts.set(label, (counts.get(label) ?? 0) + 1);
		const named = (name: string, state: AnimationPlayState): Motion => {
			let playState = state;
			return {
				get currentTime() {
					return null;
				},
				set currentTime(value) {
					log.push(`${label}:${name}.currentTime=${String(value)}`);
				},
				get playState() {
					return playState;
				},
				pause: () => {
					playState = 'paused';
					log.push(`${label}:${name}.pause`);
				},
				play: () => {
					playState = 'running';
					log.push(`${label}:${name}.play`);
				},
				finish: () => log.push(`${label}:${name}.finish`)
			};
		};
		const own = byRoot.get(root) ?? [named('spin', 'running'), named('still', 'paused')];
		byRoot.set(root, own);
		return { list: () => own, isKeyframes: () => true, isTransition: () => false };
	};
	const take = (label: string): string[] => {
		const mine = (line: string): boolean => line.startsWith(`${label}:`);
		const lines = log.filter(mine);
		log.splice(0, log.length, ...log.filter((line) => !mine(line)));
		return lines;
	};
	return { motions, take, reads: (label) => counts.get(label) ?? 0 };
}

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
});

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
				{ segment: 0, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null },
				{ segment: 2, progress: 0, at: 5, dur: 1000, ease: 'ease-in-out', autoAfter: null }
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

	it('가는 중 update 가 거절되면 그 구간을 거두고 같은 이동에서 다시 올리지 않으며, 닿으면 그 이동은 stop-failed 다', async () => {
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
		expect(updates).toBe(2);
		// a 를 거두었다. 같은 이동의 뒤 프레임은 a 를 다시 올리지 않는다
		expect([...h.root.children].map((stage) => stage.textContent)).toEqual(['b:둘']);
		expect(mounts).toHaveLength(1);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		for (let i = 0; i < 3; i++) {
			h.advance(250);
			h.frame();
			await flush();
		}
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
		// 가는 동안과 닿은 뒤 머무는 동안의 틱마다 b 를 update 하지만, 그 이동에서 움직임을 다시 읽거나 흐르게 하지 않는다
		for (let i = 0; i < 8; i++) {
			h.advance(250);
			h.frame();
			await flush();
		}
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(h.updates.filter(isUpdate).filter((u) => u.label === 'b').length).toBeGreaterThan(4);
		expect(m.take('b')).toEqual([]);
		expect(m.reads('b')).toBe(reads);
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
});

describe('재생의 효과: 빠른 입력', () => {
	/** FLOW 의 끝 구간에 자리 하나를 더 둔 덱. 자리 2 로 가는 이동은 구간을 넘고(전환), 자리 3 으로 가는 이동은 같은 구간 안이다 */
	const CROSSING: TimelineJson = {
		...PLAN,
		stops: [
			...FLOW.stops.slice(0, 2),
			{ segment: 1, progress: 0.5, at: 2.25, dur: 1000, ease: 'ease-in-out', autoAfter: null },
			{ segment: 1, progress: 1, at: 3, dur: 500, ease: 'ease-in-out', autoAfter: null }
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

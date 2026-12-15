import { afterEach, expect } from 'vitest';
import type { Motion, Motions } from './animations.client.ts';
import { FontTimeout } from './deck.values.ts';
import { InvalidValue } from './scene-input.values.ts';
import { createPlayer, type PlayerMessageEvent, type PlayerOptions, type PlayerWindow } from './player.client.ts';
import type { FrameJson, PlaybackEffectJson, PlaybackEventJson, TimelineJson } from './ports.ts';

// deck-player 의 시험 파일들(deck-player*.test.ts)이 함께 쓰는 가짜와 띄우기. 시험 파일만 부른다. 시험 파일의 접미사(.test.ts)를
// 달면 vitest 가 시험이 없는 시험 파일로 돌려 실패하므로, vitest 를 부를 수 있는 역할 가운데 .client.ts 를 단다.
// 플레이어가 deck 을 펴서 재생을 시작하고, 재생이 낸 효과(프레임·settle·autoAfter·arrived)를 실행한다. 정지 자리를 그 덱의 테마로
// 그리고, 테마와 글꼴이 준비되면 settle 의 결과를 재생에 돌려주어 닿았다(arrived)는 효과가 나면 stop 으로 답한다.
// 창·효과 묶음(시계·타이머·프레임·가시성·글꼴 준비)·글꼴 받기·덱 펴기·재생·무대의 CSS 움직임은 가짜다. 실제 시간을 기다리지 않는다.

const ORIGIN = 'http://hub.test';
const BASE = `${ORIGIN}/g/0123456789abcdef/player.html`;
export const GEN = '/g/0123456789abcdef';
export const abs = (path: string): string => `${ORIGIN}${path}`;

export const THEME_CSS = { brand: `${GEN}/themes/brand/theme-11111111.css`, default: `${GEN}/themes/default/theme-22222222.css` };
export const FONT = {
	brand1: `${GEN}/themes/brand/fonts/b1.woff2`,
	brand2: `${GEN}/themes/brand/fonts/b2.woff2`,
	default1: `${GEN}/themes/default/fonts/d1.woff2`
};

export type ThemesJson = Record<string, { css: string; fonts: string[] }>;
export const BOTH_THEMES: ThemesJson = {
	brand: { css: THEME_CSS.brand, fonts: [FONT.brand1, FONT.brand2] },
	default: { css: THEME_CSS.default, fonts: [FONT.default1] }
};

/** expandDeck 이 내는 펴 놓은 덱(timeline 의 TimelineJson) */
export const PLAN: TimelineJson = {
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

export const DECK = { v: 1, id: 'demo' };
export const METAS = { scenes: [] };

export const deckMessage = (seq: number, o: { at?: number; themes?: ThemesJson; scenes?: Record<string, unknown> } = {}) => ({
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

export const loadMessage = (seq: number, id: string) => ({
	type: 'load',
	seq,
	scene: { id, js: `${GEN}/scenes/${id}.js`, css: [] },
	input: { progress: 0, time: 0, props: { title: '제목' }, phase: 'active', mode: 'edit', seed: 0, canvas: { width: 1280, height: 720 } }
});

// ---------- 가짜 ----------

export type Input = { progress: number; time: number; props: Readonly<Record<string, unknown>>; phase: string; mode: string; seed: number; canvas: unknown };

/** props.title 을 <p> 로 그리고, 받은 입력과 그때 테마 뿌리의 data-theme 을 적는다. update 는 받은 입력을 updates 에 적고 같은 <p> 를 고친다 */
export const fakeScene = (label: string, log: unknown[] = [], updates: unknown[] = []) => ({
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

export const deferred = <T>(): { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void } => {
	let resolve: (value: T) => void = () => {};
	let reject: (error: unknown) => void = () => {};
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
};

/** 재생의 가짜와 그것이 받은 것 */
export type FakePlayback = Pick<PlayerOptions, 'initialPlayback' | 'stepPlayback' | 'keyCommand'> & {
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
export function fakePlayback(o: { flowing?: boolean } = {}): FakePlayback {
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
export const flush = async (): Promise<void> => {
	for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

const timeout = (ms: number): FontTimeout => {
	const parsed = FontTimeout.parse(ms);
	if (parsed instanceof InvalidValue) throw new Error('한도가 아니다');
	return parsed;
};

export type Harness = {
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
	/** 진행도 포트. 없으면 정지 자리의 진행도를 돌려준다(기준 화면만 그린다) */
	moveProgress?: PlayerOptions['moveProgress'];
};

export let cleanup: Array<() => void> = [];
afterEach(() => {
	for (const f of cleanup) f();
	cleanup = [];
	document.head.replaceChildren();
	document.body.replaceChildren();
});

export function start(o: HarnessOptions = {}): Harness {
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
		// 정지 자리에 닿은(t = 1) 진행도는 그 자리의 진행도다. 시험들은 기준 화면만 그린다
		moveProgress:
			o.moveProgress ??
			((timeline, to) => {
				const stop = timeline.stops[to];
				if (stop === undefined) throw new RangeError(`정지 자리 번호가 덱 밖이다: ${to}`);
				return stop.progress;
			}),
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

export const themeLinks = (): { href: string; theme: string | undefined }[] =>
	[...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][data-theme-style]')].map((l) => ({
		href: l.getAttribute('href') ?? '',
		theme: l.dataset.themeStyle
	}));

/** 보이는 구간의 테마 뿌리. 구간마다 무대(.ph-stage)가 하나이고 그 하나뿐인 자식이 테마 뿌리다. 보이는 무대는 하나다 */
export const themeRoot = (root: HTMLElement): HTMLElement => {
	const stages = [...root.querySelectorAll(':scope > .ph-stage')];
	for (const stage of stages) expect(stage.children).toHaveLength(1);
	const shown = stages.filter((stage) => !stage.hasAttribute('inert'));
	expect(shown).toHaveLength(1);
	const theme = shown[0]?.firstElementChild;
	if (!(theme instanceof HTMLElement) || theme.className !== 'ph-theme') throw new Error('테마 뿌리가 없다');
	return theme;
};

export const key = (code: string, shiftKey = false) => ({ type: 'key', code, shiftKey });
export const isUpdate = (u: unknown): u is { label: string; input: Input } => typeof u === 'object' && u !== null && 'label' in u && 'input' in u;
export const stops = (replies: unknown[]): unknown[] =>
	replies.filter((r) => typeof r === 'object' && r !== null && 'type' in r && r.type === 'stop');

/** a 와 같지만 update 가 updated() 가 돌려준 것을 돌려준다(약속을 쥐거나 던지게 한다) */
export const updatingScene = (updated: () => void | Promise<void>, mounts: unknown[] = []) => ({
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
export function fakeMotions(replies: () => number): { motions: PlayerOptions['motions']; log: unknown[]; roots: HTMLElement[] } {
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

// ---------- 재생의 효과 ----------

/** 앞으로 재생을 보는 덱. 자리 1 은 같은 구간 안에서 800ms, 자리 2 는 구간을 넘어 1000ms 걸린다 */
export const FLOW: TimelineJson = {
	...PLAN,
	stops: [
		{ segment: 0, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null },
		{ segment: 0, progress: 0.5, at: 0.8, dur: 800, ease: 'ease-in-out', autoAfter: null },
		{ segment: 1, progress: 1, at: 2.25, dur: 1000, ease: 'ease-in-out', autoAfter: null }
	]
};

/** 자리 1 에 1.5초의 자동 진행 대기가 있는 덱 */
export const WAITING: TimelineJson = { ...PLAN, stops: PLAN.stops.map((stop, i) => (i === 1 ? { ...stop, autoAfter: 1500 } : stop)) };

/** 프레임을 둘 지난다(준비됨이 기다리는 프레임 둘. 그 사이의 tick 도 함께 지난다) */
export const passFrames = async (h: Harness): Promise<void> => {
	await flush();
	h.frame();
	await flush();
	h.frame();
	await flush();
};

/** 구간 label 의 장면이 마지막으로 받은 입력. update 한 적이 없으면 올릴 때의 입력이다 */
export const lastInput = (h: Harness, label: string): Input | undefined => {
	const of = (list: unknown[]) => list.filter(isUpdate).filter((u) => u.label === label);
	return (of(h.updates).at(-1) ?? of(h.mounts).at(-1))?.input;
};

export const settledEvents = (h: Harness): PlaybackEventJson[] => h.playback.events.filter((e) => 'settled' in e);
export const ticks = (h: Harness): number => h.playback.events.filter((e) => 'tick' in e).length;

/**
 * 구간마다의 CSS 움직임 가짜. 장면마다 흐르는 spin 과 장면이 멈춰 둔 still 이 있다. 부름은 그 무대 뿌리가 그린 장면의 이름(a, b)을
 * 붙여 적는다. take 는 한 장면의 줄을 꺼내고(꺼낸 것은 지운다), reads 는 그 장면의 움직임을 읽은 수다(motions 를 부른 수)
 */
export function labelledMotions(): { motions: PlayerOptions['motions']; take(label: string): string[]; reads(label: string): number } {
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

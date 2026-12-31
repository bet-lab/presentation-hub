import { afterEach, expect } from 'vitest';
import type { Motion, Motions } from './animations.client.ts';
import { BootRejected } from './boot.model.ts';
import { readBoot } from './boot.wire.ts';
import type { DeckWindow } from './capture.client.ts';
import type { ReadFrameTiming } from './frame-timing.client.ts';
import { FontTimeout } from './deck.values.ts';
import { InvalidValue } from './scene-input.values.ts';
import { fakePlayback, type FakePlayback } from './playback-fake.client.ts';
import { createRequestDesk, type RequestHub } from './request-desk.client.ts';
import { createPlayer, type Player, type PlayerMessageEvent, type PlayerOptions, type PlayerWindow } from './player.client.ts';
import type { OpenPresenter, PlaybackEventJson, RelayTrace, TimelineJson } from './ports.ts';

export { fakePlayback, type FakePlayback };

// deck-player 의 시험 파일들(deck-player*.test.ts)이 함께 쓰는 가짜와 띄우기. 시험 파일만 부른다. 시험 파일의 접미사(.test.ts)를
// 달면 vitest 가 시험이 없는 시험 파일로 돌려 실패하므로, vitest 를 부를 수 있는 역할 가운데 .client.ts 를 단다.
// 플레이어가 deck 을 펴서 재생을 시작하고, 재생이 낸 효과(프레임·settle·autoAfter·arrived)를 실행한다. 정지 자리를 그 덱의 테마로
// 그리고, 테마와 글꼴이 준비되면 settle 의 결과를 재생에 돌려주어 닿았다(arrived)는 효과가 나면 stop 으로 답한다.
// 창·효과 묶음(시계·타이머·프레임·가시성·글꼴 준비)·글꼴 받기·덱 펴기·재생·무대의 CSS 움직임은 가짜다. 실제 시간을 기다리지 않는다.
// 재생의 가짜는 playback-fake.client.ts 에 있다.

const ORIGIN = 'http://hub.test';
export const BASE = `${ORIGIN}/g/0123456789abcdef/player.html`;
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
			morphCandidates: [],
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
			morphCandidates: [],
			warnings: []
		}
	],
	stops: [
		{ segment: 0, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
		{ segment: 0, progress: 0.5, at: 0.8, dur: 800, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
		{ segment: 1, progress: 1, at: 2.25, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null }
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

type BootReferencesJson = { deck: string; slides: { line: string; edit: string }[] };
type BootRequestsJson = { url: string; deck: string; events: string; ask: string };

/** 서버가 발표·캡처 문서에 넣는 덱 꼴의 부트 값. 덱과 장면·테마는 deckMessage 의 것과 같다 */
export const deckBoot = (
	mode: 'present' | 'capture', o: { themes?: ThemesJson; references?: BootReferencesJson; requests?: BootRequestsJson } = {}
): Record<string, unknown> => ({
	mode,
	deck: DECK,
	sceneMetas: METAS,
	generation: GEN.slice('/g/'.length),
	scenes: {
		a: { js: `${GEN}/scenes/a.js`, css: [`${GEN}/assets/a.css`] },
		b: { js: `${GEN}/scenes/b.js`, css: [] }
	},
	themes: o.themes ?? BOTH_THEMES,
	derived: [],
	...(o.references === undefined ? {} : { references: o.references }),
	...(o.requests === undefined ? {} : { requests: o.requests })
});

/** 서버가 덱을 열지 못한 문서의 부트 값 */
export const errorBoot = (mode: 'present' | 'capture', errors: { rule: string; path: string; message: string }[]): Record<string, unknown> => ({
	mode,
	errors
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
	/** 발표 문서가 공개한 집계 읽기. */
	readTiming?: ReadFrameTiming;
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
	/** 창 크기를 바꾸고 알린다 */
	resize(width: number, height: number): void;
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
	/** 문서의 창에 두는 캡처 창구(window.__deck) */
	deck: DeckWindow;
	/** 발표 주소의 해시와 발표자 보기를 잇는 쪽에 내는 면 */
	linkSource: Player['linkSource'];
	/**
	 * 배선이 하듯 해시의 자리, 해시에 적는 함수, 발표자 보기를 여는 함수를 넘겨 시작한다. remember 를 부른 때의 자리
	 * (linkSource.state().at)를 remembered 에 적는다. open 이 없으면 발표자 보기는 늘 열린다
	 */
	begin(initialAt: number | null, open?: OpenPresenter, elapsedMs?: number | null, relay?: RelayTrace): void;
	/** remember 를 부른 때마다 그때의 자리 */
	remembered: number[];
	/** 전체화면의 가짜. 넣고 빼기를 부른 차례(calls)를 적고, set 으로 전체화면 여부를 바꿔 듣는 쪽에 알린다 */
	fullscreen: { calls: ('enter' | 'leave')[]; set(active: boolean): void; listeners(): number };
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
	/** 파일을 끝까지 받는 약속. 없으면 바로 끝난다 */
	readFile?: (url: string, signal: AbortSignal) => Promise<void>;
	/** 진행도 포트. 없으면 정지 자리의 진행도를 돌려준다(기준 화면만 그린다) */
	moveProgress?: PlayerOptions['moveProgress'];
	/** 이징 포트. 없으면 받은 t 를 그대로 돌려준다 */
	ease?: PlayerOptions['ease'] | undefined;
	/** 문서의 부트 값(#ph-boot 의 JSON). 없으면 부트 값이 없는 문서(embed)다 */
	boot?: Record<string, unknown>;
	/** 문서를 전체화면에 넣을 수 있는 브라우저인지. 없으면 넣을 수 있다 */
	fullscreenSupported?: boolean;
	/** 그림 속 물체를 고르는 길. 없으면 구운 문서처럼 고를 수 없다 */
	objects?: PlayerOptions['objects'];
	/** 기기의 화면을 켜 두는 길. 없으면 켜 둘 수 없는 브라우저다 */
	wake?: PlayerOptions['wake'];
	/** 클립보드에 글을 담는 길. 없으면 담지 못한다 */
	copyText?: PlayerOptions['copyText'];
	/** 요청을 남길 허브. 적지 않은 길은 아무 일도 하지 않는다. 없으면 구운 문서처럼 요청을 남길 곳이 없다 */
	hub?: Partial<RequestHub>;
	/** 문서를 다시 부르는 길 */
	reload?: () => void;
};

/** 요청을 받지도 알리지도 않는 허브 */
const IDLE_HUB: RequestHub = {
	post: () => Promise.reject(new Error('보내지 않는다')),
	read: () => Promise.reject(new Error('읽지 않는다')),
	listen: () => () => {},
	write: () => Promise.reject(new Error('고치지 않는다')),
	renewed: () => Promise.resolve(false),
	find: () => Promise.resolve(null),
	warm: () => {},
	take: () => null,
	leaving: () => () => {}
};

export let cleanup: Array<() => void> = [];
afterEach(() => {
	for (const f of cleanup) f();
	cleanup = [];
	document.head.replaceChildren();
	document.body.replaceChildren();
});

/** 시험 문서와 수동 시계로 무대를 열고 시험이 끝나면 닫는다. */
export function start(o: HarnessOptions = {}): Harness {
	const listeners = new Set<(event: PlayerMessageEvent) => void>();
	const resizeListeners = new Set<(event: PlayerMessageEvent) => void>();
	const listenersOf = (type: 'message' | 'resize') => (type === 'message' ? listeners : resizeListeners);
	const replies: unknown[] = [];
	const parent = { postMessage: (message: unknown) => replies.push(message) };
	const view = { innerWidth: 1280, innerHeight: 800 };
	const win: PlayerWindow = {
		parent,
		location: { href: BASE, origin: ORIGIN },
		get innerWidth() { return view.innerWidth; },
		get innerHeight() { return view.innerHeight; },
		devicePixelRatio: 1,
		addEventListener: (type: 'message' | 'resize', listener: (event: PlayerMessageEvent) => void) => listenersOf(type).add(listener),
		removeEventListener: (type: 'message' | 'resize', listener: (event: PlayerMessageEvent) => void) => listenersOf(type).delete(listener)
	};
	const root = document.createElement('div');
	document.body.append(root);
	const boot = readBoot(o.boot === undefined ? null : JSON.stringify(o.boot), BASE);
	if (boot instanceof BootRejected) throw new Error(`시험의 결함: 부트 값이 맞지 않다(${boot.fields.map((f) => f.text).join(', ')})`);
	const remembered: number[] = [];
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
	const screenCalls: ('enter' | 'leave')[] = [];
	const screenListeners = new Set<() => void>();
	let fullscreen = false;
	let readTiming: ReadFrameTiming | undefined;
	const player = createPlayer({
		observeFrames: (read) => { readTiming = read; },
		objects: o.objects,
		root,
		win,
		mode: boot.mode,
		fullscreen: {
			supported: () => o.fullscreenSupported ?? true,
			active: () => fullscreen,
			enter: () => void screenCalls.push('enter'),
			leave: () => void screenCalls.push('leave'),
			onChange: (listener) => {
				const entry = (): void => listener();
				screenListeners.add(entry);
				return () => screenListeners.delete(entry);
			}
		},
		wake: o.wake ?? { supported: () => false, request: () => Promise.reject(new Error('화면을 켜 둘 수 없는 브라우저에 청했다')) },
		copyText: o.copyText ?? (() => Promise.reject(new Error('클립보드가 없는 문서다'))),
		openDesk: o.hub === undefined ? undefined : (desk) => createRequestDesk({
			...desk, reload: o.reload ?? (() => {}), hub: { ...IDLE_HUB, ...o.hub }
		}),
		resolver: (ref) => ref,
		importChunk: (url) => {
			imported.push(url);
			const chunk = chunks[url];
			if (chunk === undefined) return Promise.reject(new Error(`없는 청크: ${url}`));
			return o.chunk?.(url, chunk) ?? Promise.resolve(chunk);
		},
		readFile: o.readFile ?? (() => Promise.resolve()),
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
		ease: o.ease ?? ((_name, t) => t),
		initialPlayback: playback.initialPlayback,
		stepPlayback: playback.stepPlayback,
		keyCommand: playback.keyCommand
	});
	cleanup.push(player.close);
	return {
		readTiming,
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
		resize: (innerWidth, innerHeight) => {
			Object.assign(view, { innerWidth, innerHeight });
			for (const listener of [...resizeListeners]) listener({ data: null, origin: ORIGIN, source: null });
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
		imported,
		deck: player.deck,
		linkSource: player.linkSource,
		begin: (initialAt, open = () => 'opened', elapsedMs, relay) =>
			player.start(initialAt, () => remembered.push(player.linkSource.state().at), open, elapsedMs, relay),
		remembered,
		fullscreen: {
			calls: screenCalls,
			set: (active) => {
				fullscreen = active;
				for (const listener of [...screenListeners]) listener();
			},
			listeners: () => screenListeners.size
		}
	};
}

export const themeLinks = (): { href: string; theme: string | undefined }[] =>
	[...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][data-theme-style]')].map((l) => ({
		href: l.getAttribute('href') ?? '',
		theme: l.dataset.themeStyle
	}));

/**
 * 입력을 받는 구간의 테마 뿌리. 구간마다 무대(.ph-stage)가 하나이고 그 하나뿐인 자식이 테마 뿌리다. 전환 중에는 무대 둘이 겹쳐
 * 보이지만 입력을 받는(inert 가 아닌) 무대는 늘 하나다
 */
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
		{ segment: 0, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
		{ segment: 0, progress: 0.5, at: 0.8, dur: 800, ease: 'ease-in-out', autoAfter: null, pageFrame: null },
		{ segment: 1, progress: 1, at: 2.25, dur: 1000, ease: 'ease-in-out', autoAfter: null, pageFrame: null }
	]
};

/** FLOW 의 구간 1(b)에 들어오는 전환을 바꾼 덱. 자리 2 로 가는 이동이 구간을 넘어 1000ms 걸린다 */
export const entering = (enter: { kind: string; ease?: string }, o: { seed?: number; continueFrom?: number | null } = {}): TimelineJson => ({
	...FLOW,
	segments: FLOW.segments.map((segment, i) =>
		i === 1
			? {
					...segment,
					seed: o.seed ?? segment.seed,
					enter: { kind: enter.kind, dur: 1000, ease: enter.ease ?? 'linear', params: null },
					continueFrom: o.continueFrom ?? null
				}
			: segment
	)
});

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

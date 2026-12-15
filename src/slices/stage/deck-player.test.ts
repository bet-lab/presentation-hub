import { afterEach, describe, expect, it } from 'vitest';
import type { Motion, Motions } from './animations.client.ts';
import { FontTimeout } from './deck.values.ts';
import { InvalidValue } from './scene-input.values.ts';
import { createPlayer, type PlayerMessageEvent, type PlayerOptions, type PlayerWindow } from './player.client.ts';
import type { TimelineJson } from './ports.ts';

// 플레이어가 deck 을 펴서 정지 자리 하나를 그 덱의 테마로 그리고, 테마와 글꼴이 준비되면 stop 으로 답한다.
// 창·효과 묶음(타이머·프레임·가시성·글꼴 준비)·글꼴 받기·덱 펴기·무대의 CSS 움직임은 가짜다. 실제 시간을 기다리지 않는다.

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
	/** 기다리는 프레임의 수(heldFrames 일 때). 거둔 것과 부른 것은 빠진다 */
	frames(): number;
	/** 기다리는 프레임을 모두 부른다(프레임 하나가 지났다) */
	frame(): void;
	fontCalls: { theme: string | undefined; url: string }[];
	/** 한도에 걸려 테마 스타일에서 뗀 글꼴(그 스타일의 주소와 글꼴 주소) */
	dropped: { css: string; fonts: string[] }[];
	expandCalls: unknown[][];
	mounts: unknown[];
	updates: unknown[];
};

type HarnessOptions = {
	chunks?: Record<string, unknown>;
	styleLoaded?: (link: HTMLLinkElement) => Promise<void>;
	fontLoaded?: (url: string) => Promise<void>;
	expandDeck?: PlayerOptions['expandDeck'];
	fontTimeoutMs?: number;
	motions?: PlayerOptions['motions'];
	/** 프레임을 시험이 frame() 으로 진행시킨다. 없으면 프레임은 바로(다음 마이크로태스크에) 지난다 */
	heldFrames?: boolean;
	/** 문서의 글꼴 준비(document.fonts.ready). 없으면 늘 끝나 있다 */
	fontsReady?: () => Promise<void>;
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
	const player = createPlayer({
		root,
		win,
		resolver: (ref) => ref,
		importChunk: (url) => {
			const chunk = chunks[url];
			return chunk === undefined ? Promise.reject(new Error(`없는 청크: ${url}`)) : Promise.resolve(chunk);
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
			hidden: () => false,
			onVisibilityChange: () => () => {},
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
		initialPlayback: () => {
			throw new Error('덱 길이 아직 재생을 쓰지 않는다');
		},
		stepPlayback: () => {
			throw new Error('덱 길이 아직 재생을 쓰지 않는다');
		},
		keyCommand: () => {
			throw new Error('덱 길이 아직 재생을 쓰지 않는다');
		}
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
		frames: () => frames.filter((f) => f.live).length,
		frame: () => {
			for (const frame of frames.filter((f) => f.live)) {
				frame.live = false;
				frame.done();
			}
		},
		fontCalls,
		dropped,
		expandCalls,
		mounts,
		updates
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

	it('끝에서 더 가면 그 자리에 머물러 같은 자리를 다시 그리고 stop 을 답한다. shiftKey 는 이동을 바꾸지 않는다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 2 }));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		h.send(key('End', true));
		await flush();
		h.send(key('Home'));
		await flush();
		h.send(key('ArrowLeft', true));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 1, at: 0 }
		]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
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
 * 무대의 CSS 움직임 가짜. @keyframes 애니메이션 spin 과 전환 hover 가 늘 하나씩 있다. 부름마다 무엇을 했는지와 그때까지 온 답의 수를 적고,
 * motions 가 받은 무대 뿌리를 roots 에 적는다
 */
function fakeMotions(replies: () => number): { motions: PlayerOptions['motions']; log: unknown[]; roots: HTMLElement[] } {
	const log: unknown[] = [];
	const roots: HTMLElement[] = [];
	const named = (name: string): Motion => ({
		get currentTime() {
			return null;
		},
		set currentTime(value) {
			log.push({ [name]: `currentTime=${String(value)}`, replies: replies() });
		},
		pause: () => log.push({ [name]: 'pause', replies: replies() }),
		play: () => log.push({ [name]: 'play', replies: replies() }),
		finish: () => log.push({ [name]: 'finish', replies: replies() })
	});
	const spin = named('spin');
	const hover = named('hover');
	const motions = (root: HTMLElement): Motions => {
		roots.push(root);
		return { list: () => [spin, hover], isKeyframes: (m) => m === spin, isTransition: (m) => m === hover };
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
		h.send(deckMessage(2, { at: 0 }));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies.slice(2)).toEqual([
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 2, at: 0 },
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

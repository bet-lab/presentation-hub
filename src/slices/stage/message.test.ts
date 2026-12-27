import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmbedMode } from './boot.model.ts';
import { NoTheme, ThemeFiles } from './deck.model.ts';
import { FontTimeout } from './deck.values.ts';
import { Load, LoadRejected, NoReplyTarget, ReplyTarget } from './load.model.ts';
import { readLoad } from './message.wire.ts';
import { createPlayer, type PlayerMessageEvent, type PlayerWindow } from './player.client.ts';
import { THEME_STYLE_TIMEOUT_MS } from './theme.client.ts';

const ORIGIN = 'http://hub.test';
const BASE = `${ORIGIN}/g/0123456789abcdef/player.html`;
const GEN = '/g/0123456789abcdef';

type LoadOptions = { css?: unknown; props?: Record<string, unknown>; canvas?: unknown; seed?: unknown; theme?: unknown };

const loadMessage = (seq: number, id: string, js: string, o: LoadOptions = {}): Record<string, unknown> => ({
	type: 'load',
	seq,
	scene: { id, js, css: o.css ?? [] },
	input: {
		progress: 0,
		time: 0,
		props: o.props ?? { title: '제목' },
		phase: 'active',
		mode: 'edit',
		seed: 'seed' in o ? o.seed : 0,
		canvas: 'canvas' in o ? o.canvas : { width: 1280, height: 720 }
	},
	...('theme' in o ? { theme: o.theme } : {})
});

/** load 에 싣는 기본 테마. 주소는 플레이어 문서와 출처가 같은 /g/<세대 id>/ 아래다 */
const DEFAULT_THEME = {
	id: 'default',
	css: `${GEN}/themes/default/theme-22222222.css`,
	fonts: [`${GEN}/themes/default/fonts/d1.woff2`, `${GEN}/themes/default/fonts/d2.woff2`]
};

const fieldsOf = (read: Load | LoadRejected): string[] => {
	if (!(read instanceof LoadRejected)) throw new Error('거절이 아니다');
	return read.fields.map((f) => f.text).sort();
};

describe('readLoad', () => {
	it('커밋에 묶은 장면의 이름을 받고, 테마에는 그 꼴을 받지 않는다', () => {
		const pinned = `title@${'0a'.repeat(20)}`;
		expect(readLoad(loadMessage(1, pinned, `${GEN}/scenes/title.js`, { theme: DEFAULT_THEME }), BASE)).toBeInstanceOf(Load);
		expect(fieldsOf(readLoad(loadMessage(1, 'title@main', `${GEN}/scenes/title.js`), BASE))).toEqual(['scene.id']);
		const theme = { ...DEFAULT_THEME, id: `brand@${'0a'.repeat(20)}` };
		expect(fieldsOf(readLoad(loadMessage(1, 'title', `${GEN}/scenes/title.js`, { theme }), BASE))).toEqual(['theme.id']);
	});

	it('type 이 load 가 아니거나 input.canvas 가 1280×720|800 이 아니면 거절을 돌려준다', () => {
		expect(readLoad(loadMessage(1, 'title', `${GEN}/scenes/title.js`), BASE)).toBeInstanceOf(Load);
		expect(
			readLoad(loadMessage(1, 'title', `${GEN}/scenes/title.js`, { canvas: { width: 1280, height: 800 } }), BASE)
		).toBeInstanceOf(Load);

		const mounted = readLoad({ type: 'mounted', seq: 1, scene: 'title' }, BASE);
		expect(fieldsOf(mounted)).toEqual(['type']);
		// 플레이어가 보낸 답이나 다른 메시지에는 답하지 않는다
		expect(mounted instanceof LoadRejected && mounted.replyTo).toBeInstanceOf(NoReplyTarget);

		for (const canvas of [{ width: 1280, height: 600 }, { width: 1920, height: 1080 }, { width: '1280', height: 720 }, null]) {
			const read = readLoad(loadMessage(2, 'title', `${GEN}/scenes/title.js`, { canvas }), BASE);
			expect(fieldsOf(read)).toEqual(['input.canvas']);
			// seq 와 장면 id 를 읽었으므로 그 load 에 failed 로 답할 수 있다
			expect(read instanceof LoadRejected && read.replyTo).toBeInstanceOf(ReplyTarget);
		}
		expect(fieldsOf(readLoad('load', BASE))).toEqual(['type']);
		expect(fieldsOf(readLoad(null, BASE))).toEqual(['type']);
	});

	it('거절은 틀린 필드를 모두 담는다', () => {
		const read = readLoad(
			{
				type: 'load',
				seq: -1,
				scene: { id: 'Bad Id', js: 'https://evil.test/g/0123456789abcdef/a.js', css: 'a.css' },
				input: {
					progress: 2,
					time: -1,
					props: [],
					phase: 'shown',
					mode: 'print',
					seed: 1.5,
					canvas: { width: 1280, height: 600 }
				}
			},
			BASE
		);
		expect(fieldsOf(read)).toEqual(
			[
				'input.canvas',
				'input.mode',
				'input.phase',
				'input.progress',
				'input.props',
				'input.seed',
				'input.time',
				'scene.css',
				'scene.id',
				'scene.js',
				'seq'
			].sort()
		);
		// seq 를 읽지 못하면 답할 곳이 없다
		expect(read instanceof LoadRejected && read.replyTo).toBeInstanceOf(NoReplyTarget);

		expect(fieldsOf(readLoad({ type: 'load', seq: 3 }, BASE))).toEqual(['input', 'scene']);
	});

	it('input.seed 는 0 이상 2**32-1 이하의 정수만 받는다. scene-kit 의 seededRandom 이 받는 범위와 같다', () => {
		const withSeed = (seed: unknown) => loadMessage(4, 'title', `${GEN}/scenes/title.js`, { seed });
		for (const seed of [0, 1, 4294967295]) expect(readLoad(withSeed(seed), BASE), String(seed)).toBeInstanceOf(Load);
		for (const seed of [-1, 4294967296, 1.5, Number.MAX_SAFE_INTEGER, Number.NaN, Infinity, '7', null]) {
			const read = readLoad(withSeed(seed), BASE);
			expect(fieldsOf(read), String(seed)).toEqual(['input.seed']);
			// 그 load 에 failed 로 답한다
			expect(read instanceof LoadRejected && read.replyTo, String(seed)).toBeInstanceOf(ReplyTarget);
		}
	});

	it('장면 주소는 플레이어와 출처가 같고 /g/<세대 id>/ 아래인 것만 받는다', () => {
		const ok = [`${GEN}/scenes/a.js`, `${ORIGIN}${GEN}/scenes/a.js`, '/g/fedcba9876543210/chunks/b.js'];
		for (const js of ok) expect(readLoad(loadMessage(1, 'a', js), BASE)).toBeInstanceOf(Load);
		const bad = [
			'https://evil.test/g/0123456789abcdef/scenes/a.js',
			'/scenes/a.js',
			'/g/0123/scenes/a.js',
			`${GEN}/../../etc/passwd`,
			'//evil.test/g/0123456789abcdef/a.js',
			'data:text/javascript,export%20const%20mount=1',
			`${GEN}`
		];
		for (const js of bad) expect(fieldsOf(readLoad(loadMessage(1, 'a', js), BASE))).toEqual(['scene.js']);
		expect(fieldsOf(readLoad(loadMessage(1, 'a', `${GEN}/a.js`, { css: ['/other/a.css'] }), BASE))).toEqual([
			'scene.css'
		]);
	});

	it('theme 칸은 없어도 되고, 있으면 테마 이름과 CSS·글꼴 주소를 deck 의 테마와 같은 잣대로 읽는다', () => {
		const without = readLoad(loadMessage(1, 'a', `${GEN}/a.js`), BASE);
		expect(without).toBeInstanceOf(Load);
		expect(without instanceof Load && without.theme).toBeInstanceOf(NoTheme);

		const withTheme = readLoad(loadMessage(1, 'a', `${GEN}/a.js`, { theme: DEFAULT_THEME }), BASE);
		if (!(withTheme instanceof Load) || !(withTheme.theme instanceof ThemeFiles)) throw new Error('테마를 실은 load 를 읽지 못했다');
		expect(withTheme.theme.name.text).toBe('default');
		expect(withTheme.theme.css.href).toBe(`${ORIGIN}${DEFAULT_THEME.css}`);
		expect(withTheme.theme.fonts.map((font) => font.href)).toEqual(DEFAULT_THEME.fonts.map((font) => `${ORIGIN}${font}`));

		const wrong: [unknown, string[]][] = [
			[null, ['theme']],
			['default', ['theme']],
			[[DEFAULT_THEME], ['theme']],
			[{ ...DEFAULT_THEME, id: 'Bad Id' }, ['theme.id']],
			[{ ...DEFAULT_THEME, css: 'https://evil.test/g/0123456789abcdef/themes/default/t.css' }, ['theme.css']],
			[{ ...DEFAULT_THEME, css: '/themes/default/t.css' }, ['theme.css']],
			[{ ...DEFAULT_THEME, fonts: ['/other/d1.woff2'] }, ['theme.fonts']],
			[{ ...DEFAULT_THEME, fonts: `${GEN}/themes/default/fonts/d1.woff2` }, ['theme.fonts']],
			[{ id: 'default' }, ['theme.css', 'theme.fonts']]
		];
		for (const [theme, fields] of wrong) {
			const read = readLoad(loadMessage(2, 'a', `${GEN}/a.js`, { theme }), BASE);
			expect(fieldsOf(read), JSON.stringify(theme)).toEqual(fields);
			// seq 와 장면 id 를 읽었으므로 그 load 에 failed 로 답할 수 있다
			expect(read instanceof LoadRejected && read.replyTo, JSON.stringify(theme)).toBeInstanceOf(ReplyTarget);
		}
	});
});

// ---------- 플레이어 ----------

type FakeWindow = {
	win: PlayerWindow;
	replies: unknown[];
	send(data: unknown, from?: { origin?: string; source?: unknown }): void;
};

function fakeWindow(): FakeWindow {
	const listeners = new Set<(event: PlayerMessageEvent) => void>();
	const replies: unknown[] = [];
	const parent = {
		postMessage: (message: unknown, targetOrigin: string) => {
			expect(targetOrigin).toBe(ORIGIN);
			replies.push(message);
		}
	};
	const win: PlayerWindow = {
		parent,
		location: { href: BASE, origin: ORIGIN },
		innerWidth: 1280,
		innerHeight: 720,
		devicePixelRatio: 1,
		addEventListener: (type: 'message' | 'resize', listener: (event: PlayerMessageEvent) => void) => {
			if (type === 'message') listeners.add(listener);
		},
		removeEventListener: (type: 'message' | 'resize', listener: (event: PlayerMessageEvent) => void) => {
			if (type === 'message') listeners.delete(listener);
		}
	};
	const send = (data: unknown, from: { origin?: string; source?: unknown } = {}): void => {
		const event = { data, origin: from.origin ?? ORIGIN, source: from.source ?? parent };
		for (const listener of listeners) listener(event);
	};
	return { win, replies, send };
}

type FakeInput = { props: Readonly<Record<string, unknown>> };

/** props.title 을 <p> 로 그린다. title 이 없으면 mount 가 던진다. */
const fakeScene = (label: string, log: string[] = []) => ({
	scene: { id: label },
	configureMedia: () => {
		log.push(`configureMedia ${label}`);
	},
	mount: (target: HTMLElement, input: FakeInput) => {
		const title = input.props.title;
		if (typeof title !== 'string') throw new Error('props.title 이 없다');
		log.push(`mount ${label}`);
		const p = target.ownerDocument.createElement('p');
		p.textContent = `${label}:${title}`;
		target.append(p);
		return {
			update: () => {},
			destroy: () => {
				log.push(`destroy ${label}`);
				p.remove();
			}
		};
	}
});

const deferred = <T>(): { promise: Promise<T>; resolve(value: T): void } => {
	let resolve: (value: T) => void = () => {};
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
};

const settle = async (): Promise<void> => {
	for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

const stylesheets = (): string[] =>
	[...document.head.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute('href') ?? '');

/** 문서에 건 테마 스타일(주소와 테마 이름) */
const themeStyles = (): { href: string; theme: string | undefined }[] =>
	[...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][data-theme-style]')].map((l) => ({
		href: l.href,
		theme: l.dataset.themeStyle
	}));

/**
 * 문서에 건 스타일의 읽은 시트의 대역. jsdom 은 스타일을 받지 않아 시트가 없다. 시트의 미디어는 읽는 때의 링크 media 속성으로 정해진다
 * (브라우저가 시트를 만드는 때와 같다). 그 뒤 링크의 속성과 시트의 미디어는 따로 간다
 */
const giveSheet = (link: HTMLLinkElement): void => {
	Object.defineProperty(link, 'sheet', { configurable: true, value: { media: { mediaText: link.getAttribute('media') ?? '' } } });
};

/** 링크의 읽은 시트의 미디어. 시트가 없으면 null */
const sheetMedia = (link: HTMLLinkElement): string | null => link.sheet?.media.mediaText ?? null;

/** 문서에 걸려 효력이 있는 테마 스타일. 읽은 시트가 없거나 시트의 미디어가 효력을 막은 것(읽어 둔 것)은 뺀다 */
const effectiveThemeStyles = (): { href: string; theme: string | undefined }[] =>
	[...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][data-theme-style]')]
		.filter((l) => !l.disabled && sheetMedia(l) !== null && sheetMedia(l) !== 'not all')
		.map((l) => ({ href: l.href, theme: l.dataset.themeStyle }));

/** 무대 뿌리 하나와 그 아래 하나뿐인 테마 뿌리 */
const themeRootOf = (root: HTMLElement): HTMLElement => {
	const stages = root.querySelectorAll(':scope > .ph-stage');
	expect(stages).toHaveLength(1);
	const theme = stages[0]?.firstElementChild;
	if (!(theme instanceof HTMLElement) || theme.className !== 'ph-theme') throw new Error('테마 뿌리가 없다');
	return theme;
};

/** 손으로 울리는 타이머. fire(ms) 는 그 한도로 건 타이머를 모두 울린다 */
const manualTimers = (): { after(ms: number, done: () => void): () => void; fire(ms: number): void; pending(): number } => {
	const timers = new Set<{ ms: number; done: () => void }>();
	return {
		after: (ms, done) => {
			const timer = { ms, done };
			timers.add(timer);
			return () => {
				timers.delete(timer);
			};
		},
		fire: (ms) => {
			for (const timer of [...timers]) {
				if (timer.ms !== ms) continue;
				timers.delete(timer);
				timer.done();
			}
		},
		pending: () => timers.size
	};
};

let cleanup: Array<() => void> = [];
afterEach(() => {
	for (const f of cleanup) f();
	cleanup = [];
	document.head.replaceChildren();
	document.body.replaceChildren();
});

/**
 * 테마를 실은 load 가 쓰는 것: 테마 글꼴 받기와 떼기, 타이머(테마 스타일과 글꼴의 한도). 주지 않으면 불릴 때 던져, 테마 없는 load 가
 * 그것을 쓰는 결함이 시험에 드러난다
 */
type ThemeDeps = {
	fontLoaded?(link: HTMLLinkElement, url: string): Promise<void>;
	dropFonts?(link: HTMLLinkElement, urls: readonly string[]): void;
	after?(ms: number, done: () => void): () => void;
};

function startFake(
	chunks: Record<string, Promise<unknown> | unknown>,
	styleLoaded: (link: HTMLLinkElement) => Promise<void> = async () => {},
	themeDeps: ThemeDeps = {}
): FakeWindow & { root: HTMLElement; imported: string[]; close(): void } {
	const fake = fakeWindow();
	const root = document.createElement('div');
	document.body.append(root);
	const imported: string[] = [];
	const player = createPlayer({
		root,
		win: fake.win,
		resolver: (ref) => `/media/${ref.slice('media:'.length)}`,
		importChunk: (url) => {
			imported.push(url);
			const chunk = chunks[url];
			return chunk === undefined ? Promise.reject(new Error(`없는 청크: ${url}`)) : Promise.resolve(chunk);
		},
		// 건 스타일마다 읽은 시트의 대역을 단 뒤 시험의 읽기를 부른다(시험의 읽기가 그 시트를 바꿀 수 있다)
		readFile: () => Promise.resolve(),
		styleLoaded: (link) => {
			giveSheet(link);
			return styleLoaded(link);
		},
		// load 길은 덱을 펴지 않는다. 불리면 그 결함이 시험에 드러난다
		expandDeck: () => {
			throw new Error('load 길이 덱을 폈다');
		},
		moveProgress: () => {
			throw new Error('load 길이 진행도를 물었다');
		},
		ease: () => {
			throw new Error('load 길이 이징을 물었다');
		},
		// load 길은 재생을 돌리지 않는다
		initialPlayback: () => {
			throw new Error('load 길이 재생을 시작했다');
		},
		stepPlayback: () => {
			throw new Error('load 길이 재생에 사건을 넣었다');
		},
		keyCommand: () => {
			throw new Error('load 길이 키를 읽었다');
		},
		fontLoaded: themeDeps.fontLoaded ?? (() => Promise.reject(new Error('테마 없는 load 길이 테마 글꼴을 기다렸다'))),
		dropFonts:
			themeDeps.dropFonts ??
			(() => {
				throw new Error('테마 없는 load 길이 테마 글꼴을 뗐다');
			}),
		// load 길은 장면의 약속만 기다린다(테마를 실었으면 그 테마의 스타일과 글꼴도). 프레임·가시성·글꼴 준비를 쓰면 그 결함이 시험에 드러난다
		effects: {
			now: () => {
				throw new Error('load 길이 시계를 읽었다');
			},
			after:
				themeDeps.after ??
				(() => {
					throw new Error('테마 없는 load 길이 타이머를 걸었다');
				}),
			frame: () => {
				throw new Error('load 길이 프레임을 기다렸다');
			},
			hidden: () => {
				throw new Error('load 길이 문서의 가시성을 읽었다');
			},
			onVisibilityChange: () => {
				throw new Error('load 길이 가시성 바뀜을 들었다');
			},
			fontsReady: () => Promise.reject(new Error('load 길이 문서의 글꼴 준비를 기다렸다'))
		},
		fontTimeout: FontTimeout.standard(),
		mode: new EmbedMode(),
		fullscreen: { supported: () => false, active: () => false, enter: () => {}, leave: () => {}, onChange: () => () => {} },
		wake: { supported: () => false, request: () => Promise.reject(new Error('화면을 켜 둘 수 없는 브라우저에 청했다')) },
		copyText: () => Promise.reject(new Error('클립보드가 없는 문서다')),
		motions: () => {
			throw new Error('load 길이 무대의 CSS 움직임을 맞췄다');
		}
	});
	cleanup.push(player.close);
	return { ...fake, root, imported, close: player.close };
}

describe('플레이어', () => {
	it('테마 칸이 없는 load 는 무대 뿌리 바로 아래 하나뿐인 테마 뿌리에 장면을 올리고, 테마를 걸지 않는다', async () => {
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') });
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(player.replies).toEqual([{ type: 'mounted', seq: 1, scene: 'a' }]);

		const stage = player.root.querySelector(':scope > .ph-stage');
		if (!(stage instanceof HTMLElement)) throw new Error('무대 뿌리가 없다');
		expect(stage.children).toHaveLength(1);
		const theme = stage.firstElementChild;
		if (!(theme instanceof HTMLElement)) throw new Error('테마 뿌리가 없다');
		expect(theme.className).toBe('ph-theme');
		expect(theme.hasAttribute('data-theme')).toBe(false);
		expect(stage.hasAttribute('data-theme')).toBe(false);
		// 테마 뿌리는 무대를 꽉 채우고 제 안에서 장면의 배치를 받는다(무대 뿌리와 같은 상자)
		expect(theme.style.position).toBe('absolute');
		expect([theme.style.left, theme.style.top, theme.style.width, theme.style.height]).toEqual(['0px', '0px', '100%', '100%']);
		// 물려주는 속성은 테마 뿌리에 걸지 않는다. 플레이어 문서의 평범한 CSS 가 지금 모습을 낸다
		expect([theme.style.color, theme.style.fontFamily, theme.style.fontSize]).toEqual(['', '', '']);
		expect(theme.textContent).toBe('a:제목');
		// 장면의 스타일만 걸린다. 테마 스타일은 없다
		expect(stylesheets()).toEqual([`${ORIGIN}${GEN}/assets/a.css`]);
	});

	it('load 에 테마를 실으면 테마 스타일을 걸고 글꼴을 기다린 뒤, 테마 뿌리에 그 테마를 달고 장면을 올린다', async () => {
		const timers = manualTimers();
		const fonts: string[] = [];
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') }, async () => {}, {
			fontLoaded: async (_link, url) => {
				fonts.push(url);
			},
			after: timers.after
		});
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { css: [`${GEN}/assets/a.css`], theme: DEFAULT_THEME }));
		await settle();
		expect(player.replies).toEqual([{ type: 'mounted', seq: 1, scene: 'a' }]);
		expect(themeRootOf(player.root).getAttribute('data-theme')).toBe('default');
		expect(themeRootOf(player.root).textContent).toBe('a:제목');
		// 장면 청크를 불러온 뒤 테마를 걸고, 그 뒤에 장면 스타일을 건다
		expect(stylesheets()).toEqual([`${ORIGIN}${DEFAULT_THEME.css}`, `${ORIGIN}${GEN}/assets/a.css`]);
		expect(themeStyles()).toEqual([{ href: `${ORIGIN}${DEFAULT_THEME.css}`, theme: 'default' }]);
		expect(fonts).toEqual(DEFAULT_THEME.fonts.map((font) => `${ORIGIN}${font}`));
		// 테마 스타일과 글꼴의 한도 타이머는 다 거뒀다
		expect(timers.pending()).toBe(0);
	});

	it('테마 CSS 를 읽지 못하면 장면을 테마 없이 올리고, theme-unavailable 뒤에 mounted 로 답한다', async () => {
		const timers = manualTimers();
		const themeCss = `${ORIGIN}${DEFAULT_THEME.css}`;
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') },
			async (link) => {
				if (link.href === themeCss) throw new Error('테마 스타일을 받지 못했다');
			},
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		expect(player.replies).toEqual([
			{ type: 'theme-unavailable', seq: 1, theme: 'default' },
			{ type: 'mounted', seq: 1, scene: 'a' }
		]);
		expect(themeRootOf(player.root).hasAttribute('data-theme')).toBe(false);
		expect(themeRootOf(player.root).textContent).toBe('a:제목');
		expect(themeStyles()).toEqual([]);
		expect(timers.pending()).toBe(0);
	});

	it('테마 글꼴을 받지 못하면 그 테마로 장면을 올리고, font-unavailable 뒤에 mounted 로 답한다', async () => {
		const timers = manualTimers();
		const missing = `${ORIGIN}${DEFAULT_THEME.fonts[1] ?? ''}`;
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') }, async () => {}, {
			fontLoaded: async (_link, url) => {
				if (url === missing) throw new Error('글꼴을 받지 못했다');
			},
			after: timers.after
		});
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		expect(player.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'default', fonts: [missing] },
			{ type: 'mounted', seq: 1, scene: 'a' }
		]);
		expect(themeRootOf(player.root).getAttribute('data-theme')).toBe('default');
	});

	it('테마 CSS 와 장면 스타일을 모두 읽지 못하면 theme-unavailable 뒤에 failed 로 답한다', async () => {
		const timers = manualTimers();
		const themeCss = `${ORIGIN}${DEFAULT_THEME.css}`;
		const broken = `${ORIGIN}${GEN}/assets/a.css`;
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') },
			async (link) => {
				if (link.href === themeCss) throw new Error('테마 스타일을 받지 못했다');
				if (link.href === broken) throw new Error('장면 스타일을 받지 못했다');
			},
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME, css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(player.replies).toEqual([
			{ type: 'theme-unavailable', seq: 1, theme: 'default' },
			{ type: 'failed', seq: 1, scene: 'a', message: '장면 스타일을 받지 못했다' }
		]);
		expect(themeStyles()).toEqual([]);
		expect(timers.pending()).toBe(0);
	});

	it('테마 글꼴을 받지 못하고 장면 스타일도 읽지 못하면 font-unavailable 뒤에 failed 로 답하고, 읽어 둔 테마 스타일을 남기지 않는다', async () => {
		const timers = manualTimers();
		const missing = `${ORIGIN}${DEFAULT_THEME.fonts[1] ?? ''}`;
		const broken = `${ORIGIN}${GEN}/assets/a.css`;
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') },
			async (link) => {
				if (link.href === broken) throw new Error('장면 스타일을 받지 못했다');
			},
			{
				fontLoaded: async (_link, url) => {
					if (url === missing) throw new Error('글꼴을 받지 못했다');
				},
				after: timers.after
			}
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME, css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(player.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'default', fonts: [missing] },
			{ type: 'failed', seq: 1, scene: 'a', message: '장면 스타일을 받지 못했다' }
		]);
		expect(themeStyles()).toEqual([]);
	});

	it('테마 스타일이 한도 안에 읽히지 않으면 그 스타일을 떼고 장면을 테마 없이 올려, theme-unavailable 뒤에 mounted 로 답한다', async () => {
		const timers = manualTimers();
		const themeCss = `${ORIGIN}${DEFAULT_THEME.css}`;
		const late = deferred<void>();
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') },
			(link) => (link.href === themeCss ? late.promise : Promise.resolve()),
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME, css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(player.replies).toEqual([]);
		timers.fire(THEME_STYLE_TIMEOUT_MS);
		await settle();
		expect(player.replies).toEqual([
			{ type: 'theme-unavailable', seq: 1, theme: 'default' },
			{ type: 'mounted', seq: 1, scene: 'a' }
		]);
		expect(themeRootOf(player.root).hasAttribute('data-theme')).toBe(false);
		expect(themeRootOf(player.root).textContent).toBe('a:제목');
		expect(stylesheets()).toEqual([`${ORIGIN}${GEN}/assets/a.css`]);
		expect(timers.pending()).toBe(0);
		// 늦게 읽혀도 걸지 않는다
		late.resolve();
		await settle();
		expect(themeStyles()).toEqual([]);
		expect(player.replies).toHaveLength(2);
	});

	it('한도에 걸린 테마 스타일은 읽지 못한 것으로 기억하지 않는다. 다음 load 가 다시 걸어 읽히면 그 테마로 그린다', async () => {
		const timers = manualTimers();
		const themeCss = `${ORIGIN}${DEFAULT_THEME.css}`;
		let held = true;
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') },
			(link) => (link.href === themeCss && held ? new Promise<void>(() => {}) : Promise.resolve()),
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		timers.fire(THEME_STYLE_TIMEOUT_MS);
		await settle();
		held = false;
		player.send(loadMessage(2, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		expect(player.replies.at(-1)).toEqual({ type: 'mounted', seq: 2, scene: 'a' });
		expect(themeRootOf(player.root).getAttribute('data-theme')).toBe('default');
		expect(themeStyles()).toEqual([{ href: themeCss, theme: 'default' }]);
	});

	it('테마 스타일을 문서에 거는 일이 던지면 장면을 올리지 않고 그 까닭으로 failed 를 보낸다', async () => {
		const timers = manualTimers();
		const themeCss = `${ORIGIN}${DEFAULT_THEME.css}`;
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') },
			(link) => {
				if (link.href === themeCss) throw new Error('스타일의 읽기를 볼 수 없다');
				return Promise.resolve();
			},
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME, css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(player.replies).toEqual([{ type: 'failed', seq: 1, scene: 'a', message: '스타일의 읽기를 볼 수 없다' }]);
		expect(player.root.textContent).toBe('');
		expect(stylesheets()).toEqual([]);
	});

	it('닫으면 load 가 건 테마 스타일(읽는 중인 것, 읽어 둔 것, 걸린 것)을 문서에 남기지 않는다', async () => {
		const timers = manualTimers();
		const NEXT = '/g/fedcba9876543210';
		const nextTheme = { ...DEFAULT_THEME, css: `${NEXT}/themes/default/theme-33333333.css`, fonts: [] };
		const reading = `${ORIGIN}${NEXT}/themes/default/theme-44444444.css`;
		const heldScene = `${ORIGIN}${NEXT}/assets/a.css`;
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a'), [`${ORIGIN}${NEXT}/scenes/a.js`]: fakeScene('a') },
			(link) => (link.href === reading || link.href === heldScene ? new Promise<void>(() => {}) : Promise.resolve()),
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		// 걸린 것(1), 읽어 둔 것(2. 장면 스타일을 기다린다)
		player.send(loadMessage(2, 'a', `${NEXT}/scenes/a.js`, { theme: nextTheme, css: [`${NEXT}/assets/a.css`] }));
		await settle();
		expect(themeStyles()).toHaveLength(2);
		player.close();
		expect(themeStyles()).toEqual([]);
		expect(stylesheets()).toEqual([]);

		// 읽는 중인 것
		const again = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') }, (link) => (link.href === reading ? new Promise<void>(() => {}) : Promise.resolve()), {
			fontLoaded: async () => {},
			after: timers.after
		});
		again.send(loadMessage(3, 'a', `${GEN}/scenes/a.js`, { theme: { ...nextTheme, css: `${NEXT}/themes/default/theme-44444444.css` } }));
		await settle();
		expect(themeStyles()).toEqual([{ href: reading, theme: 'default' }]);
		again.close();
		expect(themeStyles()).toEqual([]);
		expect(again.replies).toEqual([]);
		expect(timers.pending()).toBe(0);
	});

	it('테마 스타일이 읽힌 바로 그 뒤에 더 새 load 가 앞 일을 그만두게 하면, 앞 일이 읽어 둔 테마 스타일은 문서에 남지 않는다', async () => {
		const timers = manualTimers();
		const themeCss = `${ORIGIN}${DEFAULT_THEME.css}`;
		const read = deferred<void>();
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') },
			(link) => (link.href === themeCss ? read.promise : Promise.resolve()),
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		expect(themeStyles()).toEqual([{ href: themeCss, theme: 'default' }]);
		// 읽기가 끝나 그 스타일을 앞 일이 쥐는 차례와, 앞 일이 읽기의 결과를 받는 차례 사이에 테마 없는 load 가 온다
		read.resolve();
		queueMicrotask(() => player.send(loadMessage(2, 'a', `${GEN}/scenes/a.js`)));
		await settle();
		expect(player.replies).toEqual([{ type: 'mounted', seq: 2, scene: 'a' }]);
		expect(themeStyles()).toEqual([]);
		expect(timers.pending()).toBe(0);
	});

	it('테마 칸이 없는 load 는 장면 청크를 불러온 그 차례에 장면 id 를 한 번 보고 바로 장면 스타일을 건다', async () => {
		// 한 차례(동기 구간) 안의 scene.id 읽기를 확인 하나로 센다
		const log: string[] = [];
		let reading = false;
		const real = fakeScene('a');
		const scene = {
			...real,
			scene: {
				get id(): string {
					if (!reading) {
						reading = true;
						log.push('id');
						queueMicrotask(() => {
							reading = false;
						});
					}
					return 'a';
				}
			}
		};
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: scene }, () => {
			log.push('style');
			return Promise.resolve();
		});
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(player.replies).toEqual([{ type: 'mounted', seq: 1, scene: 'a' }]);
		// 청크 뒤의 확인, 장면 스타일, 스타일 뒤의 확인
		expect(log.slice(0, 3)).toEqual(['id', 'style', 'id']);
	});

	it('장면 스타일을 다 읽은 뒤 load 로 돌아오기 전에 닫으면, 장면을 올리지 않고 그 스타일을 문서에 남기지 않는다', async () => {
		const log: string[] = [];
		const real = fakeScene('a', log);
		const sceneCss = `${ORIGIN}${GEN}/assets/a.css`;
		let styled = false;
		let close = (): void => {};
		// 장면 스타일을 읽은 뒤 처음 scene.id 를 볼 때(스타일 뒤의 마지막 확인) 닫기를 예약한다
		const scene = {
			...real,
			scene: {
				get id(): string {
					if (styled) {
						styled = false;
						queueMicrotask(() => close());
					}
					return 'a';
				}
			}
		};
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: scene }, (link) =>
			link.href === sceneCss
				? Promise.resolve().then(() => {
						styled = true;
					})
				: Promise.resolve()
		);
		close = player.close;
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(log).toEqual([]);
		expect(player.replies).toEqual([]);
		expect(player.root.textContent).toBe('');
		expect(stylesheets()).toEqual([]);
	});

	it('장면 청크를 불러온 뒤 load 로 돌아오기 전에 닫으면, 테마를 읽지 않는다', async () => {
		const timers = manualTimers();
		const real = fakeScene('a');
		let close = (): void => {};
		let first = true;
		const scene = {
			...real,
			scene: {
				get id(): string {
					if (first) {
						first = false;
						queueMicrotask(() => close());
					}
					return 'a';
				}
			}
		};
		// 테마 스타일은 읽히지 않는다(건 것이 있으면 문서에 남아 보인다)
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: scene },
			(link) => (link.dataset.themeStyle === undefined ? Promise.resolve() : new Promise<void>(() => {})),
			{ fontLoaded: async () => {}, after: timers.after }
		);
		close = player.close;
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		expect(player.replies).toEqual([]);
		expect(themeStyles()).toEqual([]);
		expect(timers.pending()).toBe(0);
	});

	it('테마 칸의 꼴이 틀린 load 는 장면을 불러오지 않고, 틀린 칸을 적은 failed 로 답한다', async () => {
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') });
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: { ...DEFAULT_THEME, css: '/themes/default/t.css' } }));
		await settle();
		expect(player.imported).toEqual([]);
		expect(player.replies).toEqual([{ type: 'failed', seq: 1, scene: 'a', message: 'load 메시지의 칸이 맞지 않다: theme.css' }]);
		expect(player.root.textContent).toBe('');
	});

	it('테마를 기다리는 사이 더 새 load 가 오면, 앞 load 는 올리지도 답하지도 않는다', async () => {
		const timers = manualTimers();
		const themeCss = `${ORIGIN}${DEFAULT_THEME.css}`;
		const first = deferred<void>();
		let held = true;
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a'), [`${ORIGIN}${GEN}/scenes/b.js`]: fakeScene('b') },
			(link) => {
				if (link.href !== themeCss || !held) return Promise.resolve();
				held = false;
				return first.promise;
			},
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME, css: [`${GEN}/assets/a.css`] }));
		await settle();
		player.send(loadMessage(2, 'b', `${GEN}/scenes/b.js`, { theme: DEFAULT_THEME }));
		first.resolve();
		await settle();
		expect(player.replies).toEqual([{ type: 'mounted', seq: 2, scene: 'b' }]);
		expect(themeRootOf(player.root).textContent).toBe('b:제목');
		expect(themeRootOf(player.root).getAttribute('data-theme')).toBe('default');
		// 그만둔 앞 load 가 건 장면 스타일은 문서에 남지 않는다
		expect(stylesheets()).toEqual([themeCss]);
		expect(themeStyles()).toEqual([{ href: themeCss, theme: 'default' }]);
		expect(player.imported).toEqual([`${ORIGIN}${GEN}/scenes/a.js`, `${ORIGIN}${GEN}/scenes/b.js`]);
		expect(timers.pending()).toBe(0);
	});

	it('테마를 기다리는 동안에는 새 장면의 스타일을 문서에 걸지 않고, 테마가 정해진 뒤에 걸어 올린다', async () => {
		const timers = manualTimers();
		const themeCss = `${ORIGIN}${DEFAULT_THEME.css}`;
		const theme = deferred<void>();
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a'), [`${ORIGIN}${GEN}/scenes/b.js`]: fakeScene('b') },
			(link) => (link.href === themeCss && player.replies.length > 0 ? theme.promise : Promise.resolve()),
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(player.replies).toEqual([{ type: 'mounted', seq: 1, scene: 'a' }]);

		player.send(loadMessage(2, 'b', `${GEN}/scenes/b.js`, { css: [`${GEN}/assets/b.css`], theme: DEFAULT_THEME }));
		await settle();
		// 테마 스타일이 읽히기를 기다리는 동안: 그리던 장면과 그 스타일만 있고, 새 장면의 스타일은 아직 없다
		expect(player.imported).toContain(`${ORIGIN}${GEN}/scenes/b.js`);
		expect(stylesheets()).toEqual([`${ORIGIN}${GEN}/assets/a.css`, themeCss]);
		expect(themeRootOf(player.root).textContent).toBe('a:제목');

		theme.resolve();
		await settle();
		expect(player.replies.at(-1)).toEqual({ type: 'mounted', seq: 2, scene: 'b' });
		expect(stylesheets()).toEqual([themeCss, `${ORIGIN}${GEN}/assets/b.css`]);
		expect(themeRootOf(player.root).getAttribute('data-theme')).toBe('default');
	});

	it('새 세대의 load 가 장면 스타일을 읽지 못하면, 그 load 를 받은 때부터 답할 때까지 그리던 장면의 테마 스타일만 효력이 있고 그 주소를 다시 청하지 않는다', async () => {
		const timers = manualTimers();
		const NEXT = '/g/fedcba9876543210';
		const nextTheme = { ...DEFAULT_THEME, css: `${NEXT}/themes/default/theme-33333333.css`, fonts: [] };
		const shownCss = `${ORIGIN}${DEFAULT_THEME.css}`;
		const nextCss = `${ORIGIN}${nextTheme.css}`;
		const broken = `${ORIGIN}${NEXT}/assets/a.css`;
		const nextRead = deferred<void>();
		let failBroken = (): void => {};
		const brokenRead = new Promise<void>((_, reject) => {
			failBroken = () => reject(new Error('장면 스타일을 받지 못했다'));
		});
		const asked: string[] = [];
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a'), [`${ORIGIN}${NEXT}/scenes/a.js`]: fakeScene('a') },
			(link) => {
				asked.push(link.href);
				// 그리던 장면의 테마 스타일을 다시 청하면 이번에는 읽지 못한다
				if (link.href === shownCss && asked.filter((href) => href === shownCss).length > 1) {
					return Promise.reject(new Error('앞 세대의 테마 스타일을 다시 받지 못했다'));
				}
				if (link.href === nextCss) return nextRead.promise;
				if (link.href === broken) return brokenRead;
				return Promise.resolve();
			},
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		const shownOnly = [{ href: shownCss, theme: 'default' }];
		expect(effectiveThemeStyles()).toEqual(shownOnly);

		player.send(loadMessage(2, 'a', `${NEXT}/scenes/a.js`, { theme: nextTheme, css: [`${NEXT}/assets/a.css`], props: { title: '둘' } }));
		await settle();
		// 새 테마의 스타일을 기다리는 동안
		expect(effectiveThemeStyles()).toEqual(shownOnly);
		expect(themeRootOf(player.root).getAttribute('data-theme')).toBe('default');
		nextRead.resolve();
		await settle();
		// 새 테마의 스타일은 읽혔고, 새 장면의 스타일을 기다리는 동안
		expect(effectiveThemeStyles()).toEqual(shownOnly);
		expect(themeRootOf(player.root).textContent).toBe('a:제목');
		failBroken();
		await settle();
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 1, scene: 'a' },
			{ type: 'failed', seq: 2, scene: 'a', message: '장면 스타일을 받지 못했다' }
		]);
		expect(themeRootOf(player.root).textContent).toBe('a:제목');
		// 읽어 둔 새 테마의 스타일은 거뒀다
		expect(themeStyles()).toEqual(shownOnly);
		expect(stylesheets()).toEqual([shownCss]);
		expect(asked.filter((href) => href === shownCss)).toHaveLength(1);
		expect(timers.pending()).toBe(0);
	});

	it('새 세대의 load 는 장면을 올리는 순간에 새 테마의 스타일로 바꾸고, 그 전에는 그리던 장면의 테마 스타일만 효력이 있다', async () => {
		const timers = manualTimers();
		const NEXT = '/g/fedcba9876543210';
		const nextTheme = { ...DEFAULT_THEME, css: `${NEXT}/themes/default/theme-33333333.css`, fonts: [`${NEXT}/themes/default/fonts/d1.woff2`] };
		const shownCss = `${ORIGIN}${DEFAULT_THEME.css}`;
		const nextCss = `${ORIGIN}${nextTheme.css}`;
		const sceneCss = `${ORIGIN}${NEXT}/assets/a.css`;
		const sceneRead = deferred<void>();
		const atMount: { href: string; theme: string | undefined }[][] = [];
		// 새 테마의 글꼴을 받을 때: 그 글꼴을 싣는 스타일의 읽은 시트의 미디어, 그때 효력이 있는 테마 스타일
		const atFont: { url: string; media: string | null; effective: { href: string; theme: string | undefined }[] }[] = [];
		// 새 테마의 글꼴을 받을 때 그 스타일의 읽은 시트
		const readSheets: unknown[] = [];
		const next = fakeScene('a');
		const recording = {
			...next,
			mount: (target: HTMLElement, input: FakeInput) => {
				atMount.push(effectiveThemeStyles());
				return next.mount(target, input);
			}
		};
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a'), [`${ORIGIN}${NEXT}/scenes/a.js`]: recording },
			(link) => (link.href === sceneCss ? sceneRead.promise : Promise.resolve()),
			{
				fontLoaded: async (link, url) => {
					if (link.href !== nextCss) return;
					atFont.push({ url, media: sheetMedia(link), effective: effectiveThemeStyles() });
					readSheets.push(link.sheet);
				},
				after: timers.after
			}
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		player.send(loadMessage(2, 'a', `${NEXT}/scenes/a.js`, { theme: nextTheme, css: [`${NEXT}/assets/a.css`], props: { title: '둘' } }));
		await settle();
		expect(effectiveThemeStyles()).toEqual([{ href: shownCss, theme: 'default' }]);
		// 새 테마의 글꼴은 장면을 올리기 전에, 효력을 막아 읽어 둔 스타일로 받는다
		expect(atFont).toEqual([{ url: `${ORIGIN}${nextTheme.fonts[0] ?? ''}`, media: 'not all', effective: [{ href: shownCss, theme: 'default' }] }]);
		expect(atMount).toEqual([]);
		sceneRead.resolve();
		await settle();
		expect(player.replies.at(-1)).toEqual({ type: 'mounted', seq: 2, scene: 'a' });
		// 새 장면의 mount 가 불릴 때는 이미 새 테마의 스타일 하나만 효력이 있다
		expect(atMount).toEqual([[{ href: nextCss, theme: 'default' }]]);
		expect(themeStyles()).toEqual([{ href: nextCss, theme: 'default' }]);
		// 효력은 읽어 둔 그 시트의 미디어를 바꿔 준다. 링크의 media 속성은 처음 건 그대로다(속성을 바꾸면 엔진이 시트를 새로 만들 수 있다)
		const shownLink = document.head.querySelector<HTMLLinkElement>('link[data-theme-style]');
		expect(shownLink?.getAttribute('media')).toBe('not all');
		expect(shownLink === null ? null : sheetMedia(shownLink)).toBe('all');
		expect(readSheets).toHaveLength(1);
		expect(readSheets[0]).toBe(shownLink?.sheet);
		expect(themeRootOf(player.root).textContent).toBe('a:둘');
		expect(timers.pending()).toBe(0);
	});

	it('효력을 막아 읽어 둔 테마 스타일의 시트가 장면을 올릴 때 문서에 없으면, 그리던 장면과 그 테마를 그대로 두고 failed 로 한 번 답한다', async () => {
		const timers = manualTimers();
		const NEXT = '/g/fedcba9876543210';
		const nextTheme = { ...DEFAULT_THEME, css: `${NEXT}/themes/default/theme-33333333.css`, fonts: [] };
		const shownCss = `${ORIGIN}${DEFAULT_THEME.css}`;
		const nextCss = `${ORIGIN}${nextTheme.css}`;
		const sceneCss = `${ORIGIN}${NEXT}/assets/a.css`;
		const sceneRead = deferred<void>();
		const log: string[] = [];
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a', log), [`${ORIGIN}${NEXT}/scenes/a.js`]: fakeScene('a', log) },
			(link) => (link.href === sceneCss ? sceneRead.promise : Promise.resolve()),
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		player.send(loadMessage(2, 'a', `${NEXT}/scenes/a.js`, { theme: nextTheme, css: [`${NEXT}/assets/a.css`], props: { title: '둘' } }));
		await settle();
		// 새 장면의 스타일을 기다리는 동안 엔진이 읽어 둔 시트를 버린다
		const held = [...document.head.querySelectorAll<HTMLLinkElement>('link[data-theme-style]')].find((l) => l.href === nextCss);
		if (held === undefined) throw new Error('읽어 둔 테마 스타일이 없다');
		Object.defineProperty(held, 'sheet', { configurable: true, value: null });
		sceneRead.resolve();
		await settle();
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 1, scene: 'a' },
			{ type: 'failed', seq: 2, scene: 'a', message: `테마 default 의 읽어 둔 스타일을 문서에서 찾지 못했다: ${nextCss}` }
		]);
		// 그리던 장면을 거두지 않았다
		expect(log).toEqual(['configureMedia a', 'mount a']);
		expect(themeRootOf(player.root).textContent).toBe('a:제목');
		expect(effectiveThemeStyles()).toEqual([{ href: shownCss, theme: 'default' }]);
		expect(themeStyles()).toEqual([{ href: shownCss, theme: 'default' }]);
		// 새 장면의 스타일도 문서에 남지 않는다
		expect(stylesheets()).toEqual([shownCss]);
		expect(timers.pending()).toBe(0);
	});

	it('읽어 둔 테마에 효력을 줄 채비를 보다 던지면, 앞 장면을 거두지 않고 새 장면의 스타일과 읽어 둔 테마를 뗀 뒤 failed 로 한 번 답한다', async () => {
		const timers = manualTimers();
		const NEXT = '/g/fedcba9876543210';
		const nextTheme = { ...DEFAULT_THEME, css: `${NEXT}/themes/default/theme-33333333.css`, fonts: [] };
		const shownCss = `${ORIGIN}${DEFAULT_THEME.css}`;
		const nextCss = `${ORIGIN}${nextTheme.css}`;
		const sceneCss = `${ORIGIN}${NEXT}/assets/a.css`;
		const sceneRead = deferred<void>();
		const log: string[] = [];
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a', log), [`${ORIGIN}${NEXT}/scenes/a.js`]: fakeScene('a', log) },
			(link) => (link.href === sceneCss ? sceneRead.promise : Promise.resolve()),
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		player.send(loadMessage(2, 'a', `${NEXT}/scenes/a.js`, { theme: nextTheme, css: [`${NEXT}/assets/a.css`], props: { title: '둘' } }));
		await settle();
		// 읽어 둔 테마 스타일의 시트를 읽으면 던진다
		const held = [...document.head.querySelectorAll<HTMLLinkElement>('link[data-theme-style]')].find((l) => l.href === nextCss);
		if (held === undefined) throw new Error('읽어 둔 테마 스타일이 없다');
		Object.defineProperty(held, 'sheet', {
			configurable: true,
			get: () => {
				throw new Error('시트를 읽지 못했다');
			}
		});
		sceneRead.resolve();
		await settle();
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 1, scene: 'a' },
			{ type: 'failed', seq: 2, scene: 'a', message: '시트를 읽지 못했다' }
		]);
		expect(log).toEqual(['configureMedia a', 'mount a']);
		expect(themeRootOf(player.root).textContent).toBe('a:제목');
		expect(themeStyles()).toEqual([{ href: shownCss, theme: 'default' }]);
		expect(stylesheets()).toEqual([shownCss]);
		expect(timers.pending()).toBe(0);
	});

	it('새 세대의 테마를 읽어 둔 load 를 더 새 load 가 그만두게 하고 그 load 도 실패하면, 그리던 장면의 테마 스타일은 그대로이고 읽어 둔 스타일은 남지 않는다', async () => {
		const timers = manualTimers();
		const NEXT = '/g/fedcba9876543210';
		const nextTheme = { ...DEFAULT_THEME, css: `${NEXT}/themes/default/theme-33333333.css`, fonts: [] };
		const held = `${ORIGIN}${NEXT}/assets/a.css`;
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a'), [`${ORIGIN}${NEXT}/scenes/a.js`]: fakeScene('a') },
			(link) => (link.href === held ? new Promise<void>(() => {}) : Promise.resolve()),
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		// 새 세대의 테마는 읽어 두었고 장면 스타일을 기다리는 중이다. 효력이 있는 것은 그리던 장면의 테마 스타일이다
		player.send(loadMessage(2, 'a', `${NEXT}/scenes/a.js`, { theme: nextTheme, css: [`${NEXT}/assets/a.css`] }));
		await settle();
		expect(effectiveThemeStyles()).toEqual([{ href: `${ORIGIN}${DEFAULT_THEME.css}`, theme: 'default' }]);
		expect(themeStyles()).toEqual([
			{ href: `${ORIGIN}${DEFAULT_THEME.css}`, theme: 'default' },
			{ href: `${ORIGIN}${nextTheme.css}`, theme: 'default' }
		]);
		// 더 새 load 는 청크를 불러오지 못한다
		player.send(loadMessage(3, 'b', `${NEXT}/scenes/b.js`, { theme: nextTheme }));
		await settle();
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 1, scene: 'a' },
			{ type: 'failed', seq: 3, scene: 'b', message: `없는 청크: ${ORIGIN}${NEXT}/scenes/b.js` }
		]);
		expect(themeRootOf(player.root).textContent).toBe('a:제목');
		expect(themeStyles()).toEqual([{ href: `${ORIGIN}${DEFAULT_THEME.css}`, theme: 'default' }]);
		expect(stylesheets()).toEqual([`${ORIGIN}${DEFAULT_THEME.css}`]);
	});

	it('새 세대의 테마를 읽어 둔 load 를 칸이 틀린 더 새 load 가 그만두게 하면, 그리던 장면의 테마 스타일은 그대로 두고 읽어 둔 스타일을 뗀 뒤 거절로 답한다', async () => {
		const timers = manualTimers();
		const NEXT = '/g/fedcba9876543210';
		const nextTheme = { ...DEFAULT_THEME, css: `${NEXT}/themes/default/theme-33333333.css`, fonts: [] };
		const held = `${ORIGIN}${NEXT}/assets/a.css`;
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a'), [`${ORIGIN}${NEXT}/scenes/a.js`]: fakeScene('a') },
			(link) => (link.href === held ? new Promise<void>(() => {}) : Promise.resolve()),
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		player.send(loadMessage(2, 'a', `${NEXT}/scenes/a.js`, { theme: nextTheme, css: [`${NEXT}/assets/a.css`] }));
		await settle();
		expect(effectiveThemeStyles()).toEqual([{ href: `${ORIGIN}${DEFAULT_THEME.css}`, theme: 'default' }]);
		player.send(loadMessage(3, 'a', `${NEXT}/scenes/a.js`, { theme: { ...nextTheme, css: '/themes/default/t.css' } }));
		await settle();
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 1, scene: 'a' },
			{ type: 'failed', seq: 3, scene: 'a', message: 'load 메시지의 칸이 맞지 않다: theme.css' }
		]);
		expect(themeRootOf(player.root).textContent).toBe('a:제목');
		expect(themeStyles()).toEqual([{ href: `${ORIGIN}${DEFAULT_THEME.css}`, theme: 'default' }]);
		expect(stylesheets()).toEqual([`${ORIGIN}${DEFAULT_THEME.css}`]);
	});

	it('새 세대의 장면을 불러오지 못하면 그리던 장면도 앞 세대의 테마 스타일도 그대로 두고 failed 로 답한다', async () => {
		const timers = manualTimers();
		const NEXT = '/g/fedcba9876543210';
		const nextTheme = { ...DEFAULT_THEME, css: `${NEXT}/themes/default/theme-33333333.css`, fonts: [] };
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') }, async () => {}, {
			fontLoaded: async () => {},
			after: timers.after
		});
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		// 새 세대의 청크는 없다(불러오기가 거절된다)
		player.send(loadMessage(2, 'a', `${NEXT}/scenes/a.js`, { theme: nextTheme, props: { title: '둘' } }));
		await settle();
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 1, scene: 'a' },
			{ type: 'failed', seq: 2, scene: 'a', message: `없는 청크: ${ORIGIN}${NEXT}/scenes/a.js` }
		]);
		expect(themeRootOf(player.root).textContent).toBe('a:제목');
		expect(themeStyles()).toEqual([{ href: `${ORIGIN}${DEFAULT_THEME.css}`, theme: 'default' }]);
		expect(timers.pending()).toBe(0);
	});

	it('다시 올리는 load 도 테마를 걸고, 세대가 바뀌어 테마 CSS 의 주소가 바뀌면 새 주소의 스타일만 남는다', async () => {
		const timers = manualTimers();
		const NEXT = '/g/fedcba9876543210';
		const nextTheme = { ...DEFAULT_THEME, css: `${NEXT}/themes/default/theme-33333333.css`, fonts: [`${NEXT}/themes/default/fonts/d1.woff2`] };
		const player = startFake(
			{ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a'), [`${ORIGIN}${NEXT}/scenes/a.js`]: fakeScene('a') },
			async () => {},
			{ fontLoaded: async () => {}, after: timers.after }
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME }));
		await settle();
		player.send(loadMessage(2, 'a', `${GEN}/scenes/a.js`, { theme: DEFAULT_THEME, props: { title: '둘' } }));
		await settle();
		expect(themeRootOf(player.root).getAttribute('data-theme')).toBe('default');
		expect(themeRootOf(player.root).textContent).toBe('a:둘');
		expect(themeStyles()).toEqual([{ href: `${ORIGIN}${DEFAULT_THEME.css}`, theme: 'default' }]);

		player.send(loadMessage(3, 'a', `${NEXT}/scenes/a.js`, { theme: nextTheme, props: { title: '셋' } }));
		await settle();
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 1, scene: 'a' },
			{ type: 'mounted', seq: 2, scene: 'a' },
			{ type: 'mounted', seq: 3, scene: 'a' }
		]);
		expect(themeRootOf(player.root).getAttribute('data-theme')).toBe('default');
		expect(themeRootOf(player.root).textContent).toBe('a:셋');
		expect(themeStyles()).toEqual([{ href: `${ORIGIN}${nextTheme.css}`, theme: 'default' }]);
		expect(timers.pending()).toBe(0);
	});

	it('장면 청크의 scene.id 가 load 의 장면과 다르면 mount 하지 않고 failed 로 답한다', async () => {
		// 정적 검사는 defineScene 의 id 만 본다. 선언 뒤에 scene.id 를 바꾼 청크는 여기서 걸린다
		const player = startFake({
			[`${ORIGIN}${GEN}/scenes/a.js`]: { ...fakeScene('a'), scene: { id: 'other' } },
			[`${ORIGIN}${GEN}/scenes/b.js`]: { ...fakeScene('b'), scene: null }
		});
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`));
		await settle();
		expect(player.root.textContent).toBe('');
		expect(player.replies).toEqual([
			{ type: 'failed', seq: 1, scene: 'a', message: '장면 청크의 scene.id(other)가 불러온 장면(a)과 다르다' }
		]);
		player.send(loadMessage(2, 'b', `${GEN}/scenes/b.js`));
		await settle();
		expect(player.replies.at(-1)).toEqual({
			type: 'failed', seq: 2, scene: 'b', message: '장면 청크의 scene.id(없음)가 불러온 장면(b)과 다르다'
		});
	});

	it('장면의 CSS 를 기다리는 사이 scene.id 가 바뀌면 mount 하지 않고 건 <link> 를 떼고 failed 로 답한다', async () => {
		const chunk = { ...fakeScene('a'), scene: { id: 'a' } };
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: chunk }, async () => {
			chunk.scene.id = 'other';
		});
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(player.root.textContent).toBe('');
		expect(stylesheets()).toEqual([]);
		expect(player.replies).toEqual([
			{ type: 'failed', seq: 1, scene: 'a', message: '장면 청크의 scene.id(other)가 불러온 장면(a)과 다르다' }
		]);
	});

	it('같은 청크를 다시 불러올 때 앞 장면의 destroy 가 scene.id 를 바꾸면 mount 하지 않고 failed 로 답한다', async () => {
		const log: string[] = [];
		const base = fakeScene('a', log);
		const chunk = {
			...base,
			scene: { id: 'a' },
			mount: (target: HTMLElement, input: FakeInput) => {
				const mounted = base.mount(target, input);
				return {
					update: mounted.update,
					destroy: () => {
						mounted.destroy();
						chunk.scene.id = 'other';
					}
				};
			}
		};
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: chunk });
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`));
		await settle();
		player.send(loadMessage(2, 'a', `${GEN}/scenes/a.js`, { css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(log).toEqual(['configureMedia a', 'mount a', 'destroy a', 'configureMedia a']);
		expect(player.root.textContent).toBe('');
		expect(stylesheets()).toEqual([]);
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 1, scene: 'a' },
			{ type: 'failed', seq: 2, scene: 'a', message: '장면 청크의 scene.id(other)가 불러온 장면(a)과 다르다' }
		]);
	});

	it('장면의 configureMedia 가 scene.id 를 바꾸면 mount 를 부르지 않고 failed 로 답한다', async () => {
		const log: string[] = [];
		const base = fakeScene('a', log);
		const chunk = {
			...base,
			scene: { id: 'a' },
			configureMedia: () => {
				base.configureMedia();
				chunk.scene.id = 'other';
			}
		};
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: chunk });
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(log).toEqual(['configureMedia a']);
		expect(player.root.textContent).toBe('');
		expect(player.root.children).toHaveLength(0);
		expect(stylesheets()).toEqual([]);
		expect(player.replies).toEqual([
			{ type: 'failed', seq: 1, scene: 'a', message: '장면 청크의 scene.id(other)가 불러온 장면(a)과 다르다' }
		]);
	});

	it('seq 가 작은 load 의 결과가 늦게 와도 화면에 올리지 않는다', async () => {
		const slow = deferred<unknown>();
		const player = startFake({
			[`${ORIGIN}${GEN}/scenes/a.js`]: slow.promise,
			[`${ORIGIN}${GEN}/scenes/b.js`]: fakeScene('b')
		});
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`));
		player.send(loadMessage(2, 'b', `${GEN}/scenes/b.js`));
		await settle();
		expect(player.root.textContent).toBe('b:제목');
		expect(player.replies).toEqual([{ type: 'mounted', seq: 2, scene: 'b' }]);

		slow.resolve(fakeScene('a'));
		await settle();
		expect(player.root.textContent).toBe('b:제목');
		expect(player.replies).toEqual([{ type: 'mounted', seq: 2, scene: 'b' }]);

		// 이미 지나간 seq 의 load 는 받지 않는다
		player.send(loadMessage(2, 'a', `${GEN}/scenes/a.js`));
		await settle();
		expect(player.root.textContent).toBe('b:제목');
	});

	it('새 load 를 올리면 앞 load 가 건 스타일 노드가 문서에 없다', async () => {
		const log: string[] = [];
		const player = startFake({
			[`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a', log),
			// 같은 장면 a 의 새 세대 청크다. 그리는 글만 a2 로 구별한다
			[`${ORIGIN}/g/fedcba9876543210/scenes/a.js`]: { ...fakeScene('a2', log), scene: { id: 'a' } }
		});
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(stylesheets()).toEqual([`${ORIGIN}${GEN}/assets/a.css`]);

		// 같은 장면을 새 세대의 청크로 다시 올린다
		player.send(
			loadMessage(2, 'a', '/g/fedcba9876543210/scenes/a.js', { css: ['/g/fedcba9876543210/assets/a.css'] })
		);
		await settle();
		expect(stylesheets()).toEqual([`${ORIGIN}/g/fedcba9876543210/assets/a.css`]);
		expect(player.root.textContent).toBe('a2:제목');
		expect(log).toEqual(['configureMedia a', 'mount a', 'destroy a', 'configureMedia a2', 'mount a2']);
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 1, scene: 'a' },
			{ type: 'mounted', seq: 2, scene: 'a' }
		]);
	});

	it('앞 load 의 스타일 하나가 아직 읽히는 중에 다음 load 를 올리면, 앞 load 가 건 스타일 노드는 그때 문서에 없다', async () => {
		const held = deferred<void>();
		const player = startFake(
			{
				[`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a'),
				[`${ORIGIN}${GEN}/scenes/b.js`]: fakeScene('b')
			},
			(link) => (link.href.endsWith('/a2.css') ? held.promise : Promise.resolve())
		);
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { css: [`${GEN}/assets/a1.css`, `${GEN}/assets/a2.css`] }));
		await settle();
		expect(stylesheets()).toEqual([`${ORIGIN}${GEN}/assets/a1.css`, `${ORIGIN}${GEN}/assets/a2.css`]);

		player.send(loadMessage(2, 'b', `${GEN}/scenes/b.js`, { css: [`${GEN}/assets/b.css`] }));
		await settle();
		expect(player.root.textContent).toBe('b:제목');
		expect(stylesheets()).toEqual([`${ORIGIN}${GEN}/assets/b.css`]);
		expect(player.replies).toEqual([{ type: 'mounted', seq: 2, scene: 'b' }]);

		// 앞 스타일이 늦게 읽혀도 아무것도 바뀌지 않는다
		held.resolve();
		await settle();
		expect(stylesheets()).toEqual([`${ORIGIN}${GEN}/assets/b.css`]);
		expect(player.root.textContent).toBe('b:제목');
		expect(player.replies).toEqual([{ type: 'mounted', seq: 2, scene: 'b' }]);
	});

	it('close() 뒤에는 청크나 스타일이 늦게 와도 mount 하지 않고 답하지 않으며, 건 스타일 노드도 없다', async () => {
		// 청크를 기다리는 중에 닫는다
		const chunk = deferred<unknown>();
		const log: string[] = [];
		const first = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: chunk.promise });
		first.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`));
		await settle();
		first.close();
		chunk.resolve(fakeScene('a', log));
		await settle();
		expect(log).toEqual([]);
		expect(first.root.textContent).toBe('');
		expect(first.replies).toEqual([]);

		// 스타일을 기다리는 중에 닫는다
		const style = deferred<void>();
		const second = startFake({ [`${ORIGIN}${GEN}/scenes/b.js`]: fakeScene('b', log) }, () => style.promise);
		second.send(loadMessage(1, 'b', `${GEN}/scenes/b.js`, { css: [`${GEN}/assets/b.css`] }));
		await settle();
		expect(stylesheets()).toEqual([`${ORIGIN}${GEN}/assets/b.css`]);
		second.close();
		expect(stylesheets()).toEqual([]);
		style.resolve();
		await settle();
		expect(log).toEqual([]);
		expect(second.root.textContent).toBe('');
		expect(second.replies).toEqual([]);
		expect(stylesheets()).toEqual([]);

		// 장면이 준비되기를 기다리는 중에 닫는다
		const ready = deferred<void>();
		const slow = {
			...fakeScene('c', log),
			mount: (target: HTMLElement) => {
				log.push('mount c');
				target.textContent = 'c';
				return { ready: ready.promise, update: () => {}, destroy: () => log.push('destroy c') };
			}
		};
		const third = startFake({ [`${ORIGIN}${GEN}/scenes/c.js`]: slow });
		third.send(loadMessage(1, 'c', `${GEN}/scenes/c.js`));
		await settle();
		third.close();
		ready.resolve();
		await settle();
		expect(log).toEqual(['configureMedia c', 'mount c', 'destroy c']);
		expect(third.root.textContent).toBe('');
		expect(third.replies).toEqual([]);
	});

	it('load 의 scene.js 나 css 가 같은 출처의 /g/<세대 id>/ 아래 주소가 아니면 불러오지 않고 failed 로 답한다', async () => {
		const player = startFake({ 'https://evil.test/g/0123456789abcdef/scenes/a.js': fakeScene('a') });
		player.send(loadMessage(1, 'a', 'https://evil.test/g/0123456789abcdef/scenes/a.js'));
		player.send(loadMessage(2, 'a', `${GEN}/scenes/a.js`, { css: ['https://evil.test/x.css'] }));
		await settle();
		expect(player.imported).toEqual([]);
		expect(stylesheets()).toEqual([]);
		expect(player.replies).toEqual([
			{ type: 'failed', seq: 1, scene: 'a', message: expect.stringContaining('scene.js') },
			{ type: 'failed', seq: 2, scene: 'a', message: expect.stringContaining('scene.css') }
		]);
	});

	it('장면의 mount 가 던지면 failed 와 그 까닭으로 답하고, 다음 load 는 그대로 받는다', async () => {
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') });
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { props: {} }));
		await settle();
		expect(player.replies).toEqual([
			{ type: 'failed', seq: 1, scene: 'a', message: expect.stringContaining('props.title 이 없다') }
		]);
		expect(player.root.textContent).toBe('');

		player.send(loadMessage(2, 'a', `${GEN}/scenes/a.js`, { props: { title: '다시' } }));
		await settle();
		expect(player.root.textContent).toBe('a:다시');
		expect(player.replies.at(-1)).toEqual({ type: 'mounted', seq: 2, scene: 'a' });
	});

	it('장면의 준비가 실패한 뒤 그 장면의 destroy 가 던져도, 준비의 실패로 한 번 답하고 올린 것을 거둔다', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		cleanup.push(() => errors.mockRestore());
		const broken = {
			scene: { id: 'a' },
			configureMedia: () => {},
			mount: (target: HTMLElement) => {
				target.textContent = 'a';
				return {
					ready: Promise.reject(new Error('준비하지 못했다')),
					update: () => {},
					destroy: () => {
						throw new Error('destroy 가 던졌다');
					}
				};
			}
		};
		const player = startFake({
			[`${ORIGIN}${GEN}/scenes/a.js`]: broken,
			[`${ORIGIN}${GEN}/scenes/b.js`]: fakeScene('b')
		});
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { css: [`${GEN}/assets/a.css`] }));
		await settle();
		expect(player.replies).toEqual([
			{ type: 'failed', seq: 1, scene: 'a', message: expect.stringContaining('준비하지 못했다') }
		]);
		expect(player.root.textContent).toBe('');
		expect(stylesheets()).toEqual([]);
		// 거두다 난 오류는 적어 두기만 한다
		expect(errors).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ message: 'destroy 가 던졌다' }));

		player.send(loadMessage(2, 'b', `${GEN}/scenes/b.js`));
		await settle();
		expect(player.root.textContent).toBe('b:제목');
		expect(player.replies.at(-1)).toEqual({ type: 'mounted', seq: 2, scene: 'b' });
	});

	it('그리던 장면의 destroy 가 던져도 다음 장면을 올리고, close() 도 던지지 않는다', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		cleanup.push(() => errors.mockRestore());
		const throwing = (label: string) => {
			const scene = fakeScene(label);
			return {
				...scene,
				mount: (target: HTMLElement, input: FakeInput) => ({
					...scene.mount(target, input),
					destroy: () => {
						target.replaceChildren();
						throw new Error(`destroy ${label} 가 던졌다`);
					}
				})
			};
		};
		const player = startFake({
			[`${ORIGIN}${GEN}/scenes/a.js`]: throwing('a'),
			[`${ORIGIN}${GEN}/scenes/b.js`]: throwing('b')
		});
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`, { css: [`${GEN}/assets/a.css`] }));
		await settle();
		player.send(loadMessage(2, 'b', `${GEN}/scenes/b.js`, { css: [`${GEN}/assets/b.css`] }));
		await settle();
		expect(player.root.textContent).toBe('b:제목');
		expect(stylesheets()).toEqual([`${ORIGIN}${GEN}/assets/b.css`]);
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 1, scene: 'a' },
			{ type: 'mounted', seq: 2, scene: 'b' }
		]);

		expect(() => player.close()).not.toThrow();
		expect(player.root.textContent).toBe('');
		expect(stylesheets()).toEqual([]);
		expect(errors).toHaveBeenCalledTimes(2);
	});

	it('장면 청크를 읽지 못하거나 mount 를 내보내지 않으면 failed 로 답하고 그리던 장면은 그대로 둔다', async () => {
		const player = startFake({
			[`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a'),
			[`${ORIGIN}${GEN}/scenes/empty.js`]: { scene: {} }
		});
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`));
		await settle();
		player.send(loadMessage(2, 'b', `${GEN}/scenes/missing.js`));
		await settle();
		player.send(loadMessage(3, 'empty', `${GEN}/scenes/empty.js`));
		await settle();
		expect(player.root.textContent).toBe('a:제목');
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 1, scene: 'a' },
			{ type: 'failed', seq: 2, scene: 'b', message: expect.stringContaining('없는 청크') },
			{ type: 'failed', seq: 3, scene: 'empty', message: expect.stringContaining('mount') }
		]);
	});

	it('부모 창이 아니거나 출처가 다른 메시지는 받지 않는다', async () => {
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: fakeScene('a') });
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`), { origin: 'https://evil.test' });
		player.send(loadMessage(2, 'a', `${GEN}/scenes/a.js`), { source: {} });
		await settle();
		expect(player.imported).toEqual([]);
		expect(player.replies).toEqual([]);
	});

	it('장면 모듈의 configureMedia 로 해석기를 건 뒤 mount 한다', async () => {
		const resolved: string[] = [];
		// 장면 청크마다 scene-kit 사본이 따로 있어, 해석기도 그 청크의 것에 건다
		let resolver: ((ref: string) => string) | null = null;
		const scene = {
			scene: { id: 'a' },
			configureMedia: (next: (ref: string) => string) => {
				resolver = next;
			},
			mount: (target: HTMLElement) => {
				if (resolver === null) throw new Error('해석기를 걸기 전에 mount 했다');
				resolved.push(resolver(`media:${'a'.repeat(64)}`));
				target.textContent = 'ok';
				return { update: () => {}, destroy: () => {} };
			}
		};
		const player = startFake({ [`${ORIGIN}${GEN}/scenes/a.js`]: scene });
		player.send(loadMessage(1, 'a', `${GEN}/scenes/a.js`));
		await settle();
		expect(resolved).toEqual([`/media/${'a'.repeat(64)}`]);
	});
});

describe('장면 하나의 진행도 갱신', () => {
	const command = (revision: number, progress: number) => ({ type: 'progress', seq: 5, scene: 'a', revision, progress });
	const js = GEN + '/scenes/a.js';

	it('원본의 멈춤점으로 푼 등장 번호를 갱신에도 쓰고, 빈 목록과 생략을 구별한다', async () => {
		const seen: unknown[] = [];
		const player = startFake({ [ORIGIN + js]: {
			...fakeScene('a'),
			scene: { id: 'a', beats: [0.7, 1], props: { appear: { kind: 'beat' } } },
			mount: (_target: HTMLElement, input: FakeInput) => {
				seen.push(input.props.appear);
				return {
					update(next: FakeInput) { seen.push(next.props.appear); },
					destroy() {}
				};
			}
		} });
		const load = loadMessage(5, 'a', js, { props: { appear: 1 } });
		player.send({ ...load, beats: [0.2, 1] });
		await settle();
		player.send(command(1, 0.5));
		await settle();
		player.send({ ...load, seq: 6, beats: [] });
		await settle();
		player.send({ ...command(2, 1), seq: 6 });
		player.send({ ...load, seq: 7 });
		await settle();
		expect(seen).toEqual([0.2, 0.2, 0.7]);
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 5, scene: 'a' },
			{ type: 'updated', seq: 5, scene: 'a', revision: 1 },
			{ type: 'failed', seq: 6, scene: 'a', message: expect.stringContaining('props.appear') },
			{ type: 'mounted', seq: 7, scene: 'a' }
		]);
	});

	it('올리기 전·다른 창·다른 장면·잘못된 번호를 버리고 진행도만 바꿔 같은 장면에 그린다', async () => {
		const inputs: unknown[] = [];
		const ready = deferred<void>();
		const player = startFake({ [ORIGIN + js]: {
			...fakeScene('a'),
			mount: () => ({
				ready: ready.promise,
				update(input: unknown) { inputs.push(input); },
				destroy() {}
			})
		} });
		const load = loadMessage(5, 'a', js, { seed: 12 });
		player.send(load);
		await settle();
		player.send(command(7, 0.5));
		ready.resolve();
		await settle();
		const initial = themeRootOf(player.root);
		player.send(command(7, 0.5), { origin: 'http://other.test' });
		player.send(command(7, 0.5), { source: {} });
		player.send({ ...command(7, 0.5), scene: 'b' });
		player.send({ ...command(7, 0.5), seq: 4 });
		player.send(command(1, 0.33));
		player.send(command(1, 1));
		player.send(command(3, 0));
		player.send(command(2, 0.6));
		await settle();
		expect(inputs).toEqual([0.33, 0].map((progress) => ({ ...Object(load.input), progress })));
		expect(themeRootOf(player.root)).toBe(initial);
		expect(player.replies.at(-1)).toEqual({ type: 'updated', seq: 5, scene: 'a', revision: 3 });
	});

	it('거절 뒤 다시 그릴 수 있고, 더 새 진행도·새 load·닫기 뒤 끝난 갱신은 답하지 않는다', async () => {
		const waits = [deferred<void>(), deferred<void>(), deferred<void>()];
		const player = startFake({ [ORIGIN + js]: {
			...fakeScene('a'),
			mount: () => ({
				update({ progress }: { progress: number }) {
					if (progress === 0) throw new Error('그리기 실패');
					if (progress === 1) return Promise.reject(new Error('거절'));
					return waits.shift()?.promise.then(() => { throw new Error('늦은 거절'); });
				},
				destroy() {}
			})
		} });
		const [older, replaced, closed] = waits;
		player.send(loadMessage(5, 'a', js));
		await settle();
		player.send(command(1, 0));
		player.send(command(2, 0.3));
		player.send(command(3, 1));
		await settle();
		older?.resolve();
		player.send(command(4, 0.4));
		player.send(loadMessage(6, 'a', js));
		replaced?.resolve();
		await settle();
		player.send({ ...command(1, 0.8), seq: 6 });
		player.close();
		closed?.resolve();
		await settle();
		expect(waits).toHaveLength(0);
		expect(player.replies).toEqual([
			{ type: 'mounted', seq: 5, scene: 'a' },
			{ type: 'update-failed', seq: 5, scene: 'a', revision: 1, message: '그리기 실패' },
			{ type: 'update-failed', seq: 5, scene: 'a', revision: 3, message: '거절' },
			{ type: 'mounted', seq: 6, scene: 'a' }
		]);
	});
});

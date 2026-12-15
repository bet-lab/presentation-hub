import type { FontTimeout, ThemeName } from './deck.values.ts';
import type { ChunkUrl } from './scene-input.values.ts';
import { themeCandidates } from './deck.decide.ts';
import {
	FontsUnavailable,
	NoTheme,
	ThemeOutcome,
	ThemeUnavailable,
	type ThemeFiles,
	type ThemeLibrary,
	type ThemeNotice
} from './deck.model.ts';

// 덱의 테마를 건다. 테마 CSS 를 문서에 걸어 읽히기를 한도까지 기다리고, 건 테마의 글꼴을 한도까지만 기다린다.
// 테마 뿌리의 data-theme 은 장면을 올릴 때 무대가 단다(mount.client.ts 의 createStageFrame).

/**
 * 테마 스타일이 읽히기를 기다리는 시간 한도(ms). 기다리기 시작한 때부터 센다. 테마를 정해야 구간을 그리므로, 읽기가 끝나지 않는
 * 스타일은 이 한도가 끝낸다(준비됨의 한도는 그린 뒤부터 센다)
 */
export const THEME_STYLE_TIMEOUT_MS = 15_000;

export type ThemeStyleOptions = {
	doc: Document;
	/** 문서에 건 스타일이 읽히면 끝난다. 읽지 못하면 거절한다 */
	styleLoaded(link: HTMLLinkElement): Promise<void>;
	/** 테마 CSS(link)가 싣는 글꼴 파일 하나를 받아 무대에서 쓸 수 있게 되면 끝난다. 받지 못하면 거절한다 */
	fontLoaded(link: HTMLLinkElement, url: string): Promise<void>;
	/**
	 * 한도 안에 판정이 나지 않은 글꼴 파일을 적은 규칙 가운데 아직 받지 못한 것을 테마 CSS(link)에서 뗀다. 그 파일이 늦게 와도
	 * 이 스타일로는 쓰이지 않고, 무대 글자는 그 테마의 다음 글꼴 가족으로 남는다. 다 받은 규칙은 남긴다
	 */
	dropFonts(link: HTMLLinkElement, urls: readonly string[]): void;
	/** ms 뒤에 done 을 부른다. 돌려준 함수는 아직 부르지 않은 done 을 거둔다 */
	after(ms: number, done: () => void): () => void;
	fontTimeout: FontTimeout;
};

export type ThemeStyles = {
	/**
	 * 고른 테마를 건다. 세대에 없거나 CSS 를 읽지 못하면 default 를, 그것도 안 되면 테마 없이 간다. 그만두라는 신호가 오면
	 * 기다림(스타일, 글꼴, 타이머)을 바로 거두고 끝난다. 그때의 결과는 쓰지 않는다. 문서에 거는 일이나 한도에 걸린 글꼴을
	 * 떼는 일이 던지면 거절한다(받지 못한 스타일·글꼴과 달리 알림으로 갈음하지 않는다). 스타일이 한도(THEME_STYLE_TIMEOUT_MS) 안에
	 * 읽히지 않아도 거절한다: 기다리던 스타일을 떼고, 그 주소를 읽지 못한 것으로 기억하지는 않는다(다음에 고르면 다시 건다).
	 */
	apply(chosen: ThemeName, library: ThemeLibrary, signal: AbortSignal): Promise<ThemeOutcome>;
};

/**
 * 문서에 건 테마 스타일 하나. waiters 는 읽히기를 기다리는 일들의 그만두라는 신호이고, 읽기가 끝나면 비운다. unavailable 은 이
 * 스타일에서 받지 못한 것으로 판정이 난 글꼴 파일의 주소다(받기가 실패한 것과 한도에 걸린 것). 그 스타일이 걸려 있는 동안 기억한다
 */
type Sheet = {
	readonly href: string;
	readonly link: HTMLLinkElement;
	readonly loaded: Promise<Sheet | null>;
	readonly waiters: Set<AbortSignal>;
	readonly unavailable: Set<string>;
};
/** 테마 이름 하나의 스타일: 읽혀서 걸린 것과, 그 이름의 새 주소라 읽히기를 기다리는 것 */
type Slot = { shown: Sheet | null; next: Sheet | null };
/** 테마 스타일을 건 결과: 기다릴 것 없이 정해졌거나(걸려 있는 스타일, 읽지 못한 주소면 null), 읽히기를 기다리는 스타일 */
type Attached = { readonly settled: Sheet | null } | { readonly slot: Slot; readonly waiting: Sheet };

export function createThemeStyles(o: ThemeStyleOptions): ThemeStyles {
	/**
	 * 테마 이름마다 걸린 스타일은 하나다. 테마를 고친 새 세대가 오면 같은 이름의 CSS 주소가 바뀐다(/g/<세대 id>/…). 새 주소의
	 * 스타일이 읽히면 앞의 것을 문서에서 뗀다. 새 것이 읽히기 전에는 앞의 것을 두어, 그리던 화면이 테마를 잃지 않는다.
	 * 이름이 다른 테마의 스타일은 문서에 함께 남는다(테마 뿌리 선택자와 이름 규칙 때문에 서로 닿지 않는다. 허브 화면 계획 4.2절).
	 * 읽기를 기다리던 스타일은 같은 이름의 더 새 주소가 오면 바로 떼고, 늦게 읽혀도 걸지 않는다. 읽힌 순간에 그 스타일을 기다리는,
	 * 그만두지 않은 일이 하나도 없어도 걸지 않고 뗀다(앞 스타일은 그대로다). 그만둔 일이 화면을 바꾸지 않게 하기 위해서다.
	 * 읽히기 전에 같은 주소를 다시 고른 일은 그 읽기를 함께 기다려 결과를 받고(그때 이미 그만둔 일의 신호는 걷는다), 버려진 뒤에
	 * 다시 고르면 새로 건다. 읽지 못한 주소는 다시 걸지 않는다.
	 */
	const slots = new Map<string, Slot>();
	const unreadable = new Set<string>();

	const attach = (files: ThemeFiles, signal: AbortSignal): Attached => {
		const href = files.css.href;
		const slot = slots.get(files.name.text) ?? { shown: null, next: null };
		slots.set(files.name.text, slot);
		// 가장 나중에 고른 주소가 이긴다. 그 이름의 다른 주소를 기다리던 스타일은 뗀다(앞 세대로 돌아온 경우 포함)
		if (slot.next !== null && slot.next.href !== href) {
			slot.next.link.remove();
			slot.next = null;
		}
		if (unreadable.has(href)) return { settled: null };
		if (slot.shown?.href === href) return { settled: slot.shown };
		if (slot.next !== null) {
			const { waiters } = slot.next;
			for (const waiter of waiters) if (waiter.aborted) waiters.delete(waiter);
			waiters.add(signal);
			return { slot, waiting: slot.next };
		}
		const link = o.doc.createElement('link');
		link.rel = 'stylesheet';
		link.href = href;
		link.dataset.themeStyle = files.name.text;
		o.doc.head.append(link);
		let reading: Promise<void>;
		try {
			reading = o.styleLoaded(link);
		} catch (error) {
			link.remove();
			throw error;
		}
		const sheet: Sheet = {
			href,
			link,
			waiters: new Set([signal]),
			unavailable: new Set(),
			loaded: reading.then(
				() => {
					const waited = [...sheet.waiters].some((waiter) => !waiter.aborted);
					sheet.waiters.clear();
					if (slot.next !== sheet) {
						link.remove();
						return null;
					}
					if (!waited) {
						link.remove();
						slot.next = null;
						return null;
					}
					slot.shown?.link.remove();
					slot.shown = sheet;
					slot.next = null;
					return sheet;
				},
				() => {
					sheet.waiters.clear();
					link.remove();
					if (slot.next === sheet) {
						slot.next = null;
						unreadable.add(href);
					}
					return null;
				}
			)
		};
		slot.next = sheet;
		return { slot, waiting: sheet };
	};

	/**
	 * 기다리는 스타일이 읽히거나(걸리지 않고 버려졌으면 null) 그만두라는 신호가 오면(null) 끝난다. 한도 안에 읽히지 않으면 그 스타일을
	 * 떼고 버린 뒤 거절한다. 늦게 읽혀도 걸리지 않는다(그 이름이 기다리는 스타일이 아니게 됐다). 읽지 못한 주소로 기억하지는 않는다
	 */
	const untilRead = (files: ThemeFiles, slot: Slot, sheet: Sheet, signal: AbortSignal): Promise<Sheet | null> => {
		if (signal.aborted) return Promise.resolve(null);
		return new Promise((resolve, reject) => {
			let cancelTimer = (): void => {};
			const stop = (): void => {
				cancelTimer();
				resolve(null);
			};
			const settled = (): void => {
				cancelTimer();
				signal.removeEventListener('abort', stop);
			};
			signal.addEventListener('abort', stop, { once: true });
			cancelTimer = o.after(THEME_STYLE_TIMEOUT_MS, () => {
				signal.removeEventListener('abort', stop);
				if (slot.next === sheet) {
					sheet.link.remove();
					slot.next = null;
				}
				reject(new Error(`테마 ${files.name.text} 의 스타일을 ${THEME_STYLE_TIMEOUT_MS / 1000}초 안에 읽지 못했다`));
			});
			sheet.loaded.then(
				(value) => {
					settled();
					resolve(value);
				},
				(error: unknown) => {
					settled();
					reject(error);
				}
			);
		});
	};

	/** 글꼴 확인을 부른다. 확인이 바로 던져도 그 글꼴의 실패로 돌려준다 */
	const fontLoaded = (link: HTMLLinkElement, url: string): Promise<void> => {
		try {
			return o.fontLoaded(link, url);
		} catch (error) {
			return Promise.reject(error);
		}
	};

	/**
	 * 건 테마의 글꼴을 한도까지 기다린다. 받지 못한 글꼴을 덱이 적은 차례로 돌려준다. 받기가 실패한 파일과 한도가 지나도 판정이
	 * 나지 않은 파일은 받지 못한 것으로 판정이 나고, 그 스타일이 걸려 있는 동안 기억한다(unavailable). 한도에 걸린 파일은 그 파일을
	 * 적은 규칙 가운데 아직 받지 못한 것을 그 스타일에서 뗀다(dropFonts). 기억한 파일은 다시 기다리지 않고 받지 못한 글꼴로 세므로,
	 * 같은 스타일을 다시 걸어도 알림이 처음과 같다(남은 규칙이 그 파일을 다른 파일로 받아도 다시 판정하지 않는다). 그만두라는 신호로
	 * 끝나면 그때까지 판정이 난 실패만 기억하고, 판정이 나지 않은 파일은 다음에 다시 기다린다. CSS 가 만든 FontFace 의 실패는 그
	 * 스타일에서 다시 받지 않으므로 실패를 기억해도 잃는 것이 없다.
	 */
	const waitFonts = (sheet: Sheet, fonts: readonly ChunkUrl[], signal: AbortSignal): Promise<ChunkUrl[]> => {
		const asked = fonts.filter((font) => !sheet.unavailable.has(font.href));
		if (asked.length === 0 || signal.aborted) return Promise.resolve(fonts.filter((font) => sheet.unavailable.has(font.href)));
		return new Promise((resolve, reject) => {
			const loaded = new Set<ChunkUrl>();
			const failed = new Set<ChunkUrl>();
			let finished = false;
			let cancelTimer = (): void => {};
			const finish = (): void => {
				if (finished) return;
				finished = true;
				cancelTimer();
				signal.removeEventListener('abort', finish);
				for (const font of failed) sheet.unavailable.add(font.href);
				resolve(fonts.filter((font) => !loaded.has(font)));
			};
			const giveUp = (): void => {
				if (finished) return;
				const late = asked.filter((font) => !loaded.has(font) && !failed.has(font)).map((font) => font.href);
				try {
					o.dropFonts(sheet.link, late);
				} catch (error) {
					finished = true;
					signal.removeEventListener('abort', finish);
					reject(error);
					return;
				}
				for (const href of late) sheet.unavailable.add(href);
				finish();
			};
			signal.addEventListener('abort', finish, { once: true });
			cancelTimer = o.after(o.fontTimeout.ms, giveUp);
			for (const font of asked) {
				fontLoaded(sheet.link, font.href)
					.then(
						() => {
							loaded.add(font);
						},
						() => {
							failed.add(font);
						}
					)
					.finally(() => {
						if (loaded.size + failed.size === asked.length) finish();
					});
			}
		});
	};

	return {
		async apply(chosen, library, signal) {
			let applied: { files: ThemeFiles; sheet: Sheet } | null = null;
			for (const name of themeCandidates(chosen)) {
				const files = library.find(name);
				if (files === null) continue;
				const attached = attach(files, signal);
				// 이미 정해진 스타일도 한 차례 뒤에 잇는다(걸기는 늘 부른 차례 뒤에 끝난다)
				const sheet = 'waiting' in attached ? await untilRead(files, attached.slot, attached.waiting, signal) : await Promise.resolve(attached.settled);
				if (signal.aborted) return new ThemeOutcome(new NoTheme(), []);
				if (sheet !== null) {
					applied = { files, sheet };
					break;
				}
			}
			const notices: ThemeNotice[] = [];
			if (applied === null || !applied.files.name.is(chosen)) notices.push(new ThemeUnavailable(chosen));
			if (applied === null) return new ThemeOutcome(new NoTheme(), notices);
			const missing = await waitFonts(applied.sheet, applied.files.fonts, signal);
			if (missing.length > 0) notices.push(new FontsUnavailable(applied.files.name, missing));
			return new ThemeOutcome(applied.files.name, notices);
		}
	};
}

// ---------- 브라우저의 글꼴 받기 ----------

const unquote = (family: string): string => family.trim().replace(/^(["'])(.*)\1$/, '$2');

/** 짝짓기에 쓰는 FontFace 의 서술자 */
export type FontFaceDescriptorsRead = Pick<FontFace, 'family' | 'style' | 'weight' | 'stretch' | 'unicodeRange'>;

/**
 * 서술자를 이 엔진이 FontFace 에 적는 꼴로 맞춘 열쇠(가족, 모양, 굵기, 폭, 글자 범위). 글자 범위의 16진수는 대문자로 맞춘다:
 * WebKit 은 new FontFace 가 받은 범위를 소문자(U+0-10ffff)로, CSS 가 만든 FontFace 의 범위를 대문자(U+0-10FFFF)로 적는다.
 */
export const fontFaceKey = (face: FontFaceDescriptorsRead): string =>
	[unquote(face.family), face.style, face.weight, face.stretch, face.unicodeRange.toUpperCase()].join('|');

const URL_IN_SRC = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/g;

/**
 * @font-face 규칙과 같은 서술자로 만든 FontFace. 문서에 더하지 않고 받지도 않는다(받기는 load() 를 불러야 시작한다).
 * 규칙의 서술자 글을 엔진이 FontFace 에 적는 꼴(굵기의 normal 과 400 등)로 맞추는 데만 쓴다.
 */
const probeOf = (rule: CSSFontFaceRule): FontFace => {
	const get = (name: string): string => rule.style.getPropertyValue(name).trim();
	const descriptors: FontFaceDescriptors = {};
	if (get('font-style') !== '') descriptors.style = get('font-style');
	if (get('font-weight') !== '') descriptors.weight = get('font-weight');
	if (get('font-stretch') !== '') descriptors.stretch = get('font-stretch');
	if (get('unicode-range') !== '') descriptors.unicodeRange = get('unicode-range');
	return new FontFace(unquote(get('font-family')), get('src'), descriptors);
};

/** @font-face 규칙의 src 에 적힌 url 들(절대 주소) */
const sourcesOf = (rule: CSSFontFaceRule, base: string): string[] =>
	[...rule.style.getPropertyValue('src').matchAll(URL_IN_SRC)].map((m) => new URL(m[1] ?? m[2] ?? m[3] ?? '', base).href);

/**
 * 테마 CSS(link)가 싣는 글꼴 파일 url 을 받는다. 테마 CSS 의 @font-face 가운데 src 에 url 이 있는 규칙을 찾고, 문서의 글꼴 목록
 * (document.fonts)에서 서술자가 같은 FontFace 를 load() 한다. CSS 가 만든 FontFace 는 src 를 내보이지 않으므로 서술자로 짝짓는다.
 * 무대 글자가 쓰기 전에 받아 둔다. 판정은 딸린 FontFace 가 모두 끝난 뒤에 낸다. 하나가 먼저 실패해도 나머지를 기다려, 한도에 걸린
 * 받기가 「끝난 것」으로 빠지지 않게 한다(한도 안에 오지 않은 것은 dropThemeFonts 가 규칙째 떼므로 늦게 와도 stop 뒤에 글꼴이
 * 바뀌지 않는다). 그런 FontFace 가 없거나(뗀 글꼴 포함) 하나라도 받지 못하면 거절한다.
 */
export function themeFontLoaded(link: HTMLLinkElement, url: string): Promise<void> {
	const sheet = link.sheet;
	if (sheet === null) return Promise.reject(new Error(`테마 스타일이 읽히지 않았다: ${link.href}`));
	const base = sheet.href ?? link.href;
	const keys = new Set<string>();
	for (const rule of Array.from(sheet.cssRules)) {
		if (!(rule instanceof CSSFontFaceRule)) continue;
		if (sourcesOf(rule, base).includes(url)) keys.add(fontFaceKey(probeOf(rule)));
	}
	const faces: FontFace[] = [];
	link.ownerDocument.fonts.forEach((face) => {
		if (keys.has(fontFaceKey(face))) faces.push(face);
	});
	if (faces.length === 0) return Promise.reject(new Error(`이 글꼴 파일을 싣는 @font-face 를 문서에서 찾지 못했다: ${url}`));
	return Promise.allSettled(faces.map((face) => face.load())).then((results) => {
		if (results.some((result) => result.status === 'rejected')) throw new Error(`이 글꼴 파일을 싣는 FontFace 를 받지 못했다: ${url}`);
	});
}

/**
 * 테마 CSS(link)에서 src 에 urls 가운데 하나가 적힌 @font-face 규칙 가운데, 아직 받지 못한 FontFace 의 규칙만 뗀다. 같은 파일을
 * 적었어도 다른 파일로 이미 받은 규칙은 남긴다(그 굵기의 글꼴이 사라지지 않게). CSS 가 만든 FontFace 는 문서의 글꼴 목록에서
 * 지울 수 없고(FontFaceSet.delete 가 듣지 않는다) 받기를 그만둘 수도 없다. 규칙을 떼면 엔진이 그 FontFace 를 목록에서 빼므로,
 * 받기가 늦게 끝나도 무대 글자는 그 테마의 다음 글꼴 가족으로 남는다. 스타일을 다시 걸면(새 세대의 주소) 규칙이 돌아온다.
 */
export function dropThemeFonts(link: HTMLLinkElement, urls: readonly string[]): void {
	const sheet = link.sheet;
	if (sheet === null || urls.length === 0) return;
	const base = sheet.href ?? link.href;
	// 서술자 열쇠마다 그 열쇠의 FontFace 를 모두 받았는지
	const received = new Map<string, boolean>();
	link.ownerDocument.fonts.forEach((face) => {
		const key = fontFaceKey(face);
		received.set(key, (received.get(key) ?? true) && face.status === 'loaded');
	});
	for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
		const rule = sheet.cssRules.item(i);
		if (!(rule instanceof CSSFontFaceRule) || !sourcesOf(rule, base).some((url) => urls.includes(url))) continue;
		if (received.get(fontFaceKey(probeOf(rule))) !== true) sheet.deleteRule(i);
	}
}

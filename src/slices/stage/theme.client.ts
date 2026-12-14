import type { ChunkUrl, FontTimeout, ThemeName } from './canvas.values.ts';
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

// 덱의 테마를 건다. 테마 CSS 를 문서에 걸어 읽히기를 기다리고, 건 테마의 글꼴을 한도까지만 기다린다.
// 테마 뿌리의 data-theme 은 장면을 올릴 때 무대가 단다(mount.client.ts 의 createStageFrame).

export type ThemeStyleOptions = {
	doc: Document;
	/** 문서에 건 스타일이 읽히면 끝난다. 읽지 못하면 거절한다 */
	styleLoaded(link: HTMLLinkElement): Promise<void>;
	/** 테마 CSS(link)가 싣는 글꼴 파일 하나를 받아 무대에서 쓸 수 있게 되면 끝난다. 받지 못하면 거절한다 */
	fontLoaded(link: HTMLLinkElement, url: string): Promise<void>;
	/** ms 뒤에 done 을 부른다. 돌려준 함수는 아직 부르지 않은 done 을 거둔다 */
	after(ms: number, done: () => void): () => void;
	fontTimeout: FontTimeout;
};

export type ThemeStyles = {
	/**
	 * 고른 테마를 건다. 세대에 없거나 CSS 를 읽지 못하면 default 를, 그것도 안 되면 테마 없이 간다. 그만두라는 신호가 오면
	 * 기다림(스타일, 글꼴, 타이머)을 바로 거두고 끝난다. 그때의 결과는 쓰지 않는다.
	 */
	apply(chosen: ThemeName, library: ThemeLibrary, signal: AbortSignal): Promise<ThemeOutcome>;
};

/** 약속이 끝나거나 그만두라는 신호가 오면 끝난다. 신호로 끝나면 null 이다 */
function until<T>(promise: Promise<T>, signal: AbortSignal): Promise<T | null> {
	if (signal.aborted) return Promise.resolve(null);
	return new Promise((resolve, reject) => {
		const stop = (): void => resolve(null);
		signal.addEventListener('abort', stop, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener('abort', stop);
				resolve(value);
			},
			(error: unknown) => {
				signal.removeEventListener('abort', stop);
				reject(error);
			}
		);
	});
}

export function createThemeStyles(o: ThemeStyleOptions): ThemeStyles {
	/**
	 * 건 테마 스타일. 주소마다 한 번만 건다. 한 번 건 스타일은 문서에 남긴다(한 문서에 여러 테마의 CSS 가 함께 실려도 테마 뿌리
	 * 선택자와 이름 규칙 때문에 서로 닿지 않는다. 허브 화면 계획 4.2절). 읽지 못한 스타일은 떼고 null 로 남긴다(다시 걸지 않는다).
	 * 걸던 일을 그만둬도 읽기는 이어지고, 다음에 같은 테마를 고른 일이 그 결과를 받는다.
	 */
	const sheets = new Map<string, Promise<HTMLLinkElement | null>>();

	const attach = (files: ThemeFiles): Promise<HTMLLinkElement | null> => {
		const existing = sheets.get(files.css.href);
		if (existing !== undefined) return existing;
		const link = o.doc.createElement('link');
		link.rel = 'stylesheet';
		link.href = files.css.href;
		link.dataset.themeStyle = files.name.text;
		o.doc.head.append(link);
		const loaded = o.styleLoaded(link).then(
			() => link,
			() => {
				link.remove();
				return null;
			}
		);
		sheets.set(files.css.href, loaded);
		return loaded;
	};

	/** 건 테마의 글꼴을 한도까지 기다린다. 받지 못한 글꼴을 덱이 적은 차례로 돌려준다 */
	const waitFonts = (link: HTMLLinkElement, fonts: readonly ChunkUrl[], signal: AbortSignal): Promise<ChunkUrl[]> => {
		if (fonts.length === 0 || signal.aborted) return Promise.resolve([]);
		return new Promise((resolve) => {
			const loaded = new Set<ChunkUrl>();
			let settled = 0;
			let finished = false;
			let cancelTimer = (): void => {};
			const finish = (): void => {
				if (finished) return;
				finished = true;
				cancelTimer();
				signal.removeEventListener('abort', finish);
				resolve(fonts.filter((font) => !loaded.has(font)));
			};
			signal.addEventListener('abort', finish, { once: true });
			cancelTimer = o.after(o.fontTimeout.ms, finish);
			for (const font of fonts) {
				o.fontLoaded(link, font.href)
					.then(
						() => {
							loaded.add(font);
						},
						() => {}
					)
					.finally(() => {
						settled += 1;
						if (settled === fonts.length) finish();
					});
			}
		});
	};

	return {
		async apply(chosen, library, signal) {
			let applied: { files: ThemeFiles; link: HTMLLinkElement } | null = null;
			for (const name of themeCandidates(chosen)) {
				const files = library.find(name);
				if (files === null) continue;
				const link = await until(attach(files), signal);
				if (signal.aborted) return new ThemeOutcome(new NoTheme(), []);
				if (link !== null) {
					applied = { files, link };
					break;
				}
			}
			const notices: ThemeNotice[] = [];
			if (applied === null || !applied.files.name.is(chosen)) notices.push(new ThemeUnavailable(chosen));
			if (applied === null) return new ThemeOutcome(new NoTheme(), notices);
			const missing = await waitFonts(applied.link, applied.files.fonts, signal);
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

/**
 * 테마 CSS(link)가 싣는 글꼴 파일 url 을 받는다. 테마 CSS 의 @font-face 가운데 src 에 url 이 있는 규칙을 찾고, 문서의 글꼴 목록
 * (document.fonts)에서 서술자가 같은 FontFace 를 load() 한다. CSS 가 만든 FontFace 는 src 를 내보이지 않으므로 서술자로 짝짓는다.
 * 무대 글자가 쓰기 전에 받아 두므로 stop 뒤에 글꼴이 바뀌지 않는다. 그런 FontFace 가 없거나 하나라도 받지 못하면 거절한다.
 */
export function themeFontLoaded(link: HTMLLinkElement, url: string): Promise<void> {
	const sheet = link.sheet;
	if (sheet === null) return Promise.reject(new Error(`테마 스타일이 읽히지 않았다: ${link.href}`));
	const base = sheet.href ?? link.href;
	const keys = new Set<string>();
	for (const rule of Array.from(sheet.cssRules)) {
		if (!(rule instanceof CSSFontFaceRule)) continue;
		const urls = [...rule.style.getPropertyValue('src').matchAll(URL_IN_SRC)].map(
			(m) => new URL(m[1] ?? m[2] ?? m[3] ?? '', base).href
		);
		if (urls.includes(url)) keys.add(fontFaceKey(probeOf(rule)));
	}
	const faces: FontFace[] = [];
	link.ownerDocument.fonts.forEach((face) => {
		if (keys.has(fontFaceKey(face))) faces.push(face);
	});
	if (faces.length === 0) return Promise.reject(new Error(`이 글꼴 파일을 싣는 @font-face 를 문서에서 찾지 못했다: ${url}`));
	return Promise.all(faces.map((face) => face.load())).then(() => undefined);
}

import { type FontTimeout, ThemeName } from './deck.values.ts';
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
	apply(chosen: ThemeName, library: ThemeLibrary | ThemeName, signal: AbortSignal): Promise<ThemeOutcome>;
	/**
	 * load 길이 쓴다. apply 와 같은 차례로 테마를 정하되, 문서에서 효력이 있는 스타일은 바꾸지 않고 새 스타일을 읽어 둔다. 장면을 올리는
	 * 순간에 arm 이 돌려준 함수로 바꾸고, 올리지 않고 그만두면 discard 로 읽어 둔 것을 거둔다. 그만두라는 신호가 오면 기다림을 거두고, 이 일이
	 * 읽어 둔 것을 거둔 뒤 테마 없는 결과로 끝난다. 문서에 거는 일이나 한도에 걸린 글꼴을 떼는 일이 던지면 읽어 둔 것을 거두고 거절한다.
	 * apply 와 달리 스타일이 한도(THEME_STYLE_TIMEOUT_MS) 안에 읽히지 않으면 읽지 못한 스타일처럼 다음 테마(default, 그다음
	 * 테마 없음)로 간다(장면은 테마 없이라도 올린다). 그 스타일은 떼고, 그 주소를 읽지 못한 것으로 기억하지는 않는다(다음에 고르면 다시 건다).
	 */
	prepare(chosen: ThemeName, library: ThemeLibrary, signal: AbortSignal): Promise<PreparedTheme>;
	/**
	 * load 길이 쓴다. 이 장치가 문서에 건 테마 스타일(읽는 중인 것, 읽어 둔 것, 걸린 것)을 모두 뗀다. 플레이어를 닫을 때, 이 장치를 쓰는
	 * 일을 모두 그만두게 한 뒤에 부른다. 늦게 읽힌 스타일도 걸지 않는다
	 */
	close(): void;
};

/** prepare 가 정한 테마. 장면을 올리는 순간까지 문서에서 효력이 있는 테마 스타일은 그리던 장면의 것 그대로다 */
export type PreparedTheme = {
	/** 건 테마(테마 없이 가면 NoTheme)와 받지 못한 테마·글꼴의 알림. 글꼴은 이미 한도까지 기다렸다 */
	readonly outcome: ThemeOutcome;
	/**
	 * 장면을 올리기로 한 때, 앞 장면을 거두기 전에 부른다. 읽어 둔 스타일에 효력을 줄 수 있는지 보고, 줄 수 없으면(효력을 막아 읽은 시트가
	 * 문서에 없다. 읽는 동안 떼였거나 엔진이 버렸다) 던진다. 돌려준 함수는 앞 장면을 거둔 그 동기 구간에서, 장면을 mount 하기 바로 앞에
	 * 부른다: 읽어 둔 스타일에 효력을 주고 같은 이름의 앞 스타일을 뗀다
	 */
	arm(): () => void;
	/** 올리지 않고 그만둘 때 부른다. 이 일이 읽어 둔 스타일을 뗀다(더 새 일이 이어받았으면 둔다). 걸려 있는 스타일은 건드리지 않는다 */
	discard(): void;
};

/**
 * 읽어 두는 스타일의 효력을 막는 media. 문서는 그 스타일을 받아 읽지만 규칙과 @font-face 를 쓰지 않는다. 링크의 media 속성에 이것을 달아
 * 걸면 읽은 시트의 미디어도 이것이 된다. 효력은 읽은 시트의 미디어를 바꿔 주고(reveal), 링크의 속성은 처음 건 그대로 둔다
 */
const HELD_MEDIA = 'not all';

/**
 * 읽은 시트가 효력을 막은 채인가. 링크의 media 속성이 아니라 시트의 미디어로 본다: 효력을 준 뒤에도 링크의 속성에는 HELD_MEDIA 가 남는다
 */
const withheld = (sheet: CSSStyleSheet): boolean => sheet.media.mediaText === HELD_MEDIA;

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
/** prepare 가 읽어 두고 아직 올리지 않은 스타일과, 그것을 쥔 일들의 그만두라는 신호 */
type Held = { readonly sheet: Sheet; readonly holders: Set<AbortSignal> };
/**
 * 테마 이름 하나의 스타일: 읽혀서 걸린 것, 그 이름의 새 주소라 읽히기를 기다리는 것, prepare 가 읽어 두고 장면을 올리기를 기다리는 것
 */
type Slot = { shown: Sheet | null; next: Sheet | null; held: Held | null };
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
	 * prepare(load 길)는 읽힌 스타일을 바로 걸지 않고 읽어 둔다(held). 그 이름의 걸린 스타일이 있으면 새 스타일은 효력을 막아 읽고,
	 * 장면을 올리는 순간에 읽은 시트의 미디어를 바꿔 효력을 주며 앞의 것을 뗀다(reveal). 그만둔 일이 읽어 둔 스타일은 그 일이 discard 로 놓고, 더 새 일이 같은 주소를 고르면 이어받는다.
	 */
	const slots = new Map<string, Slot>();
	const unreadable = new Set<string>();

	const slotOf = (files: ThemeFiles): Slot => {
		const slot = slots.get(files.name.text) ?? { shown: null, next: null, held: null };
		slots.set(files.name.text, slot);
		return slot;
	};

	/**
	 * 테마 스타일을 건다. 읽히면 adopt 가 그 스타일을 그 이름의 자리에 둔다(apply 는 바로 걸고 앞의 것을 떼며, prepare 는 읽어 둔다).
	 * withheld 면 효력을 막아 건다(prepare 가 같은 이름의 걸린 스타일을 두고 새 주소를 읽을 때)
	 */
	const attach = (
		files: ThemeFiles,
		slot: Slot,
		signal: AbortSignal,
		withheld: boolean,
		adopt: (sheet: Sheet, holders: AbortSignal[]) => Sheet
	): Attached => {
		const href = files.css.href;
		// 가장 나중에 고른 주소가 이긴다. 그 이름의 다른 주소를 기다리던 스타일과 읽어 둔 스타일은 뗀다(앞 세대로 돌아온 경우 포함).
		// 읽어 둔 스타일을 쥔 일은 그때 이미 그만둔 일이다(새 일을 시작하면 앞 일을 그만두게 한다)
		if (slot.next !== null && slot.next.href !== href) {
			slot.next.link.remove();
			slot.next = null;
		}
		if (slot.held !== null && slot.held.sheet.href !== href) {
			slot.held.sheet.link.remove();
			slot.held = null;
		}
		if (unreadable.has(href)) return { settled: null };
		if (slot.shown?.href === href) return { settled: slot.shown };
		if (slot.held !== null) {
			slot.held.holders.add(signal);
			return { settled: slot.held.sheet };
		}
		if (slot.next !== null) {
			const { waiters } = slot.next;
			for (const waiter of waiters) if (waiter.aborted) waiters.delete(waiter);
			waiters.add(signal);
			return { slot, waiting: slot.next };
		}
		const link = o.doc.createElement('link');
		link.rel = 'stylesheet';
		if (withheld) link.media = HELD_MEDIA;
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
					const live = [...sheet.waiters].filter((waiter) => !waiter.aborted);
					sheet.waiters.clear();
					if (slot.next !== sheet) {
						link.remove();
						return null;
					}
					slot.next = null;
					if (live.length === 0) {
						link.remove();
						return null;
					}
					return adopt(sheet, live);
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
	 * 떼고 버린 뒤 timedOut 이 돌려준 것으로 끝나고, timedOut 이 던지면 그것으로 거절한다(apply 는 그 까닭을 던지고, prepare 는 읽지 못한
	 * 스타일처럼 null 을 돌려준다). 늦게
	 * 읽혀도 걸리지 않는다(그 이름이 기다리는 스타일이 아니게 됐다). 읽지 못한 주소로 기억하지는 않는다
	 */
	const untilRead = (
		files: ThemeFiles,
		slot: Slot,
		sheet: Sheet,
		signal: AbortSignal,
		timedOut: (error: Error) => Sheet | null
	): Promise<Sheet | null> => {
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
				try {
					resolve(timedOut(new Error(`테마 ${files.name.text} 의 스타일을 ${THEME_STYLE_TIMEOUT_MS / 1000}초 안에 읽지 못했다`)));
				} catch (error) {
					reject(error);
				}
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

	/** apply 가 읽힌 스타일을 두는 법: 바로 걸고 같은 이름의 앞 스타일을 뗀다 */
	const show =
		(slot: Slot) =>
		(sheet: Sheet): Sheet => {
			slot.shown?.link.remove();
			slot.shown = sheet;
			return sheet;
		};

	/** prepare 가 읽힌 스타일을 두는 법: 효력은 그대로 두고 읽어 둔다. 기다리던 일들이 그 스타일을 쥔다 */
	const hold =
		(slot: Slot) =>
		(sheet: Sheet, holders: AbortSignal[]): Sheet => {
			slot.held = { sheet, holders: new Set(holders) };
			return sheet;
		};

	/** 이 일(signal)이 쥔, 읽어 둔 스타일을 놓는다. 쥔 일이 그만두지 않은 다른 일이 없으면 문서에서 뗀다 */
	const letGo = (slot: Slot, sheet: Sheet, signal: AbortSignal): void => {
		const held = slot.held;
		if (held === null || held.sheet !== sheet) return;
		held.holders.delete(signal);
		for (const holder of held.holders) if (holder.aborted) held.holders.delete(holder);
		if (held.holders.size > 0) return;
		sheet.link.remove();
		slot.held = null;
	};

	/**
	 * 읽어 둔 스타일에 효력을 줄 채비를 본다(PreparedTheme.arm). 이미 걸린 스타일이면 할 일이 없다. 효력을 막아 건 링크(그 media 속성은 건 때
	 * 그대로다)에 읽은 시트가 없으면 던진다. 돌려준 함수가 효력을 주고 같은 이름의 앞 스타일을 뗀다. 효력은 링크의 media 속성을 지우지 않고
	 * 읽은 그 시트의 미디어를 바꿔 준다. WebKit 은 링크의 media 속성을 지우면 시트를 새로 만들고 CSS 를 다시 청한다. 그러면 한도에서 뗀
	 * @font-face 가 돌아오고(알린 것과 달리 그 글꼴이 늦게 들어와 글자 폭이 바뀐다), 다시 청한 CSS 를 읽지 못하면 테마 없이 그린다
	 */
	const reveal = (files: ThemeFiles, slot: Slot, sheet: Sheet): (() => void) => {
		if (slot.held === null || slot.held.sheet !== sheet) return () => {};
		const read = sheet.link.sheet;
		if (read === null && sheet.link.getAttribute('media') === HELD_MEDIA) {
			throw new Error(`테마 ${files.name.text} 의 읽어 둔 스타일을 문서에서 찾지 못했다: ${sheet.href}`);
		}
		return () => {
			if (read !== null && withheld(read)) read.media.mediaText = 'all';
			if (slot.shown !== null && slot.shown !== sheet) slot.shown.link.remove();
			slot.shown = sheet;
			slot.held = null;
		};
	};

	const nothing: PreparedTheme = { outcome: new ThemeOutcome(new NoTheme(), []), arm: () => () => {}, discard: () => {} };

	return {
		async apply(chosen, library, signal) {
			// 구운 파일은 덱의 테마가 이미 문서 안에 있다. 글꼴을 다 읽었는지는 화면의 준비됨에서 함께 본다.
			if (library instanceof ThemeName) return new ThemeOutcome(library, []);
			let applied: { files: ThemeFiles; sheet: Sheet } | null = null;
			for (const name of themeCandidates(chosen)) {
				const files = library.find(name);
				if (files === null) continue;
				const slot = slotOf(files);
				const attached = attach(files, slot, signal, false, show(slot));
				// 이미 정해진 스타일도 한 차례 뒤에 잇는다(걸기는 늘 부른 차례 뒤에 끝난다)
				const sheet =
					'waiting' in attached
						? await untilRead(files, attached.slot, attached.waiting, signal, (error) => {
								throw error;
							})
						: await Promise.resolve(attached.settled);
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
		},

		async prepare(chosen, library, signal) {
			let found: { files: ThemeFiles; slot: Slot; sheet: Sheet } | null = null;
			const drop = (): void => {
				if (found !== null) letGo(found.slot, found.sheet, signal);
			};
			try {
				for (const name of themeCandidates(chosen)) {
					const files = library.find(name);
					if (files === null) continue;
					const slot = slotOf(files);
					// 이 장치가 그 이름의 스타일을 걸어 두었으면(그리던 장면이 그 테마로 그려졌을 수 있다) 새 주소는 효력을 막아 읽는다. 걸어 둔 것이
					// 없으면 이 장치가 그린 화면에 그 이름을 단 테마 뿌리가 없어, 효력이 있어도 그리던 장면에 닿지 않는다
					const attached = attach(files, slot, signal, slot.shown !== null, hold(slot));
					// 이미 정해진 스타일도 한 차례 뒤에 잇는다(걸기는 늘 부른 차례 뒤에 끝난다)
					// 한도에 걸린 스타일은 읽지 못한 스타일처럼 다음 테마로 간다
					const sheet =
						'waiting' in attached
							? await untilRead(files, attached.slot, attached.waiting, signal, () => null)
							: await Promise.resolve(attached.settled);
					if (sheet !== null) found = { files, slot, sheet };
					if (signal.aborted) {
						// 읽힌 스타일을 이 일이 쥔 뒤, 그 결과를 받기 전에 그만두라는 신호가 기다림을 끝냈을 수 있다(sheet 가 null). 그것도 놓는다
						if ('waiting' in attached) letGo(attached.slot, attached.waiting, signal);
						drop();
						return nothing;
					}
					if (sheet !== null) break;
				}
				const notices: ThemeNotice[] = [];
				if (found === null || !found.files.name.is(chosen)) notices.push(new ThemeUnavailable(chosen));
				if (found === null) return { ...nothing, outcome: new ThemeOutcome(new NoTheme(), notices) };
				const { files, slot, sheet } = found;
				// 효력을 막아 읽어 둔 스타일의 글꼴도 지금 기다린다(fontLoaded 가 그 스타일의 글꼴을 문서 밖에서 받는다. themeFontLoaded)
				const missing = await waitFonts(sheet, files.fonts, signal);
				if (signal.aborted) {
					drop();
					return nothing;
				}
				if (missing.length > 0) notices.push(new FontsUnavailable(files.name, missing));
				return { outcome: new ThemeOutcome(files.name, notices), arm: () => reveal(files, slot, sheet), discard: drop };
			} catch (error) {
				drop();
				throw error;
			}
		},

		close() {
			for (const slot of slots.values()) {
				slot.shown?.link.remove();
				slot.next?.link.remove();
				slot.held?.sheet.link.remove();
				slot.shown = null;
				slot.next = null;
				slot.held = null;
			}
			slots.clear();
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
const probeOf = (rule: CSSFontFaceRule): FontFace => faceOf(rule, rule.style.getPropertyValue('src').trim());

/** @font-face 규칙과 같은 서술자로, 원천만 source 로 바꾼 FontFace. 문서에 더하지 않는다 */
const faceOf = (rule: CSSFontFaceRule, source: string): FontFace => {
	const get = (name: string): string => rule.style.getPropertyValue(name).trim();
	const descriptors: FontFaceDescriptors = {};
	if (get('font-style') !== '') descriptors.style = get('font-style');
	if (get('font-weight') !== '') descriptors.weight = get('font-weight');
	if (get('font-stretch') !== '') descriptors.stretch = get('font-stretch');
	if (get('unicode-range') !== '') descriptors.unicodeRange = get('unicode-range');
	return new FontFace(unquote(get('font-family')), source, descriptors);
};

/** 효력을 막아 읽어 둔 테마 CSS(link)마다, 문서 밖의 FontFace 로 다 받은 @font-face 의 서술자 열쇠 */
const heldReceived = new WeakMap<HTMLLinkElement, Set<string>>();

/**
 * 효력을 막아 읽어 둔 테마 CSS(link)의 글꼴 파일 url 을 받는다. 그 스타일의 @font-face 는 문서의 글꼴 목록에 없다(효력을 준 뒤에도
 * WebKit 은 다음 그리기 전까지 넣지 않는다). 그래서 src 에 url 이 있는 규칙마다 같은 서술자로 원천이 그 파일 하나인 FontFace 를 만들어,
 * 문서에 더하지 않고 받는다. 문서의 글꼴은 바뀌지 않는다(그리던 장면의 글꼴 그대로다). 효력을 준 뒤 그 스타일의 FontFace 는 같은 주소를
 * 다시 받는다. 이 판정(과 dropThemeFonts 가 쓰는 받은 열쇠)이 덱 길의 themeFontLoaded 와 같은 것은 @font-face 규칙 하나에 원천(src 의
 * url())이 하나이고, 서술자가 같은 규칙이 둘 이상 없을 때다. 기본 테마는 이 범위 안이다(굵기마다 규칙 하나, 규칙마다 파일 하나). 그 밖에서는
 * 다르다. 원천이 여럿인 규칙은 예비 원천의 파일도 따로 받아, 그것을 받지 못하면 받지 못한 글꼴로 알리거나 한도까지 기다린다(문서의 FontFace 는
 * 앞 원천을 받으면 끝난다). 서술자가 같은 규칙들은 한 규칙이 받은 열쇠를 함께 써서, 늦은 쪽 규칙도 받은 것으로 보고 떼지 않는다
 */
function heldFontLoaded(link: HTMLLinkElement, sheet: CSSStyleSheet, base: string, url: string): Promise<void> {
	const faces: { key: string; face: FontFace }[] = [];
	for (const rule of Array.from(sheet.cssRules)) {
		if (!(rule instanceof CSSFontFaceRule) || !sourcesOf(rule, base).includes(url)) continue;
		const face = faceOf(rule, `url(${JSON.stringify(url)})`);
		faces.push({ key: fontFaceKey(face), face });
	}
	if (faces.length === 0) return Promise.reject(new Error(`이 글꼴 파일을 싣는 @font-face 를 찾지 못했다: ${url}`));
	const received = heldReceived.get(link) ?? new Set<string>();
	heldReceived.set(link, received);
	return Promise.allSettled(faces.map(({ key, face }) => face.load().then(() => received.add(key)))).then((results) => {
		if (results.some((result) => result.status === 'rejected')) throw new Error(`이 글꼴 파일을 싣는 FontFace 를 받지 못했다: ${url}`);
	});
}

/** @font-face 규칙의 src 에 적힌 url 들(절대 주소) */
const sourcesOf = (rule: CSSFontFaceRule, base: string): string[] =>
	[...rule.style.getPropertyValue('src').matchAll(URL_IN_SRC)].map((m) => new URL(m[1] ?? m[2] ?? m[3] ?? '', base).href);

/**
 * 테마 CSS(link)가 싣는 글꼴 파일 url 을 받는다. 테마 CSS 의 @font-face 가운데 src 에 url 이 있는 규칙을 찾고, 문서의 글꼴 목록
 * (document.fonts)에서 서술자가 같은 FontFace 를 load() 한다. CSS 가 만든 FontFace 는 src 를 내보이지 않으므로 서술자로 짝짓는다.
 * 무대 글자가 쓰기 전에 받아 둔다. 판정은 딸린 FontFace 가 모두 끝난 뒤에 낸다. 하나가 먼저 실패해도 나머지를 기다려, 한도에 걸린
 * 받기가 「끝난 것」으로 빠지지 않게 한다(한도 안에 오지 않은 것은 dropThemeFonts 가 규칙째 떼므로 늦게 와도 stop 뒤에 글꼴이
 * 바뀌지 않는다). 그런 FontFace 가 없거나(뗀 글꼴 포함) 하나라도 받지 못하면 거절한다. 효력을 막아 읽어 둔 스타일(읽은 시트의 미디어로
 * 가른다. 효력을 준 뒤에도 링크의 media 속성은 막은 그대로다)은 heldFontLoaded 로 받는다.
 */
export function themeFontLoaded(link: HTMLLinkElement, url: string): Promise<void> {
	const sheet = link.sheet;
	if (sheet === null) return Promise.reject(new Error(`테마 스타일이 읽히지 않았다: ${link.href}`));
	const base = sheet.href ?? link.href;
	if (withheld(sheet)) return heldFontLoaded(link, sheet, base, url);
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
	// 서술자 열쇠마다 그 열쇠의 FontFace 를 모두 받았는지. 효력을 막아 읽어 둔 스타일은 문서 밖에서 받은 것으로 본다(문서의 같은 열쇠는
	// 그리던 장면의 스타일의 것이다)
	const received = new Map<string, boolean>();
	if (withheld(sheet)) {
		for (const key of heldReceived.get(link) ?? []) received.set(key, true);
	} else {
		link.ownerDocument.fonts.forEach((face) => {
			const key = fontFaceKey(face);
			received.set(key, (received.get(key) ?? true) && face.status === 'loaded');
		});
	}
	for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
		const rule = sheet.cssRules.item(i);
		if (!(rule instanceof CSSFontFaceRule) || !sourcesOf(rule, base).some((url) => urls.includes(url))) continue;
		if (received.get(fontFaceKey(probeOf(rule))) !== true) sheet.deleteRule(i);
	}
}

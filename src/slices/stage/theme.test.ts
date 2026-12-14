import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChunkUrl, FontTimeout, InvalidValue, ThemeName } from './canvas.values.ts';
import { FontsUnavailable, ThemeFiles, ThemeLibrary } from './deck.model.ts';
import { createThemeStyles, dropThemeFonts, fontFaceKey, themeFontLoaded } from './theme.client.ts';

// 테마 CSS 의 @font-face 와 문서의 FontFace 를 서술자로 짝짓는 열쇠. 엔진마다 서술자를 적는 꼴이 조금 다르다.
// 아래쪽은 한도에 걸린 글꼴을 테마 스타일에서 떼는 일이다. jsdom 에는 FontFace 와 @font-face 의 CSSOM 이 없어 대역을 쓴다.

const face = (o: Partial<Record<'family' | 'style' | 'weight' | 'stretch' | 'unicodeRange', string>> = {}) => ({
	family: 'default__pretendard',
	style: 'normal',
	weight: '400',
	stretch: 'normal',
	unicodeRange: 'U+0-10FFFF',
	...o
});

describe('fontFaceKey', () => {
	it('글자 범위의 16진수 대소문자는 가리지 않는다 — WebKit 은 만든 FontFace 의 범위를 소문자로, CSS 의 것은 대문자로 적는다', () => {
		expect(fontFaceKey(face({ unicodeRange: 'U+0-10ffff' }))).toBe(fontFaceKey(face()));
		expect(fontFaceKey(face({ unicodeRange: 'u+ac00-d7a3, U+0041' }))).toBe(fontFaceKey(face({ unicodeRange: 'U+AC00-D7A3, U+0041' })));
	});

	it('가족 이름의 따옴표는 떼고 본다', () => {
		expect(fontFaceKey(face({ family: '"default__pretendard"' }))).toBe(fontFaceKey(face()));
	});

	it('굵기·모양·폭·범위가 다르면 다른 열쇠다', () => {
		const base = fontFaceKey(face());
		expect(fontFaceKey(face({ weight: '700' }))).not.toBe(base);
		expect(fontFaceKey(face({ style: 'italic' }))).not.toBe(base);
		expect(fontFaceKey(face({ stretch: 'condensed' }))).not.toBe(base);
		expect(fontFaceKey(face({ unicodeRange: 'U+AC00-D7A3' }))).not.toBe(base);
		expect(fontFaceKey(face({ family: 'brand__pretendard' }))).not.toBe(base);
	});
});

// ---------- 글꼴 받기와 떼기의 대역 ----------

type Descriptors = { style?: string; weight?: string; stretch?: string; unicodeRange?: string };

/** @font-face 규칙의 대역. 서술자를 글로 들고 style.getPropertyValue 로 내준다 */
type FakeRule = { readonly style: { getPropertyValue(name: string): string } };

/** 전역 CSSFontFaceRule 자리에 두는 생성자. 대역 규칙은 이 프로토타입을 달아 instanceof 를 지난다 */
function FakeFontFaceRule(): void {}

const fontFaceRule = (declarations: Record<string, string>): FakeRule => {
	const rule: FakeRule = { style: { getPropertyValue: (name) => declarations[name] ?? '' } };
	Reflect.setPrototypeOf(rule, FakeFontFaceRule.prototype);
	return rule;
};

/** 규칙을 지울 수 있는 스타일시트의 대역. weights 는 남은 규칙의 굵기다 */
const fakeSheet = (rules: FakeRule[]) => ({
	href: null,
	get cssRules(): FakeRule[] & { item(index: number): FakeRule | null } {
		return Object.assign([...rules], { item: (index: number) => rules[index] ?? null });
	},
	deleteRule: (index: number): void => {
		rules.splice(index, 1);
	},
	weights: (): string[] => rules.map((rule) => rule.style.getPropertyValue('font-weight'))
});

/** 규칙의 서술자를 엔진이 FontFace 에 적는 꼴로 맞추는 데 쓰는 FontFace 의 대역(받지 않는다). new 로 불려도 이 객체를 돌려준다 */
function ProbeFontFace(family: string, _source: string, d: Descriptors = {}) {
	return {
		family,
		style: d.style ?? 'normal',
		weight: d.weight ?? 'normal',
		stretch: d.stretch ?? 'normal',
		unicodeRange: d.unicodeRange ?? 'U+0-10FFFF'
	};
}

/** 문서의 글꼴 목록에 든 FontFace 의 대역. 받기의 끝을 시험이 정한다 */
type DocFace = {
	family: string;
	style: string;
	weight: string;
	stretch: string;
	unicodeRange: string;
	status: string;
	load(): Promise<void>;
};
const docFace = (weight: string, outcome: 'loads' | 'fails' | 'never'): DocFace => {
	const face: DocFace = {
		family: 'brand__a',
		style: 'normal',
		weight,
		stretch: 'normal',
		unicodeRange: 'U+0-10FFFF',
		status: 'unloaded',
		load: () => {
			face.status = 'loading';
			if (outcome === 'never') return new Promise(() => {});
			face.status = outcome === 'loads' ? 'loaded' : 'error';
			return outcome === 'loads' ? Promise.resolve() : Promise.reject(new Error('404'));
		}
	};
	return face;
};

const parsed = <T>(value: T | InvalidValue): T => {
	if (value instanceof InvalidValue) throw new Error('시험의 값이 틀렸다');
	return value;
};

const settleFonts = async (): Promise<void> => {
	for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

/** 테마 스타일 하나(규칙들)와 문서의 글꼴 목록(faces)으로 createThemeStyles 를 실제 글꼴 받기·떼기와 함께 띄운다 */
function fontWorld(rules: FakeRule[], faces: DocFace[], fontNames: string[]) {
	vi.stubGlobal('CSSFontFaceRule', FakeFontFaceRule);
	vi.stubGlobal('FontFace', ProbeFontFace);
	Object.defineProperty(document, 'fonts', { configurable: true, value: { forEach: (f: (face: DocFace) => void) => faces.forEach((face) => f(face)) } });
	const base = new URL('/g/0123456789abcdef/player.html', location.href).href;
	const sheet = fakeSheet(rules);
	const timers: { done(): void; live: boolean }[] = [];
	const styles = createThemeStyles({
		doc: document,
		styleLoaded: (link) => {
			Object.defineProperty(link, 'sheet', { configurable: true, value: sheet });
			return Promise.resolve();
		},
		fontLoaded: themeFontLoaded,
		dropFonts: dropThemeFonts,
		after: (_ms, done) => {
			const timer = { done, live: true };
			timers.push(timer);
			return () => {
				timer.live = false;
			};
		},
		fontTimeout: parsed(FontTimeout.parse(250))
	});
	const brand = parsed(ThemeName.parse('brand'));
	const font = (name: string): ChunkUrl => parsed(ChunkUrl.parse(`/g/0123456789abcdef/themes/brand/fonts/${name}`, base));
	const library = new ThemeLibrary([
		new ThemeFiles(brand, parsed(ChunkUrl.parse('/g/0123456789abcdef/themes/brand/theme-11111111.css', base)), fontNames.map(font))
	]);
	return {
		sheet,
		/** 테마를 걸고, 걸린 한도 타이머를 모두 부른 뒤 받지 못한 글꼴의 파일 이름을 돌려준다 */
		apply: async (): Promise<string[]> => {
			const outcome = styles.apply(brand, library, new AbortController().signal);
			await settleFonts();
			for (const timer of timers.filter((t) => t.live)) {
				timer.live = false;
				timer.done();
			}
			const { notices } = await outcome;
			return notices.flatMap((n) => (n instanceof FontsUnavailable ? n.fonts.map((f) => f.href.split('/').at(-1) ?? '') : []));
		},
		liveTimers: () => timers.filter((t) => t.live).length
	};
}

const rule = (weight: string, sources: string[]): FakeRule =>
	fontFaceRule({ 'font-family': 'brand__a', 'font-weight': weight, src: sources.map((s) => `url(fonts/${s})`).join(', ') });

describe('한도에 걸린 글꼴 떼기', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		Reflect.deleteProperty(document, 'fonts');
		document.head.replaceChildren();
	});

	it('한도에서는 아직 받지 못한 FontFace 의 규칙만 뗀다. 같은 파일을 적었어도 다 받은 규칙은 남고, 다시 걸어도 알림이 같다', async () => {
		// 굵기 400 은 a 로 바로 받고, 굵기 700 은 b 만 적어 한도까지 오지 않는다
		const world = fontWorld([rule('400', ['a.woff2', 'b.woff2']), rule('700', ['b.woff2'])], [docFace('400', 'loads'), docFace('700', 'never')], [
			'a.woff2',
			'b.woff2'
		]);
		expect(await world.apply()).toEqual(['b.woff2']);
		expect(world.sheet.weights()).toEqual(['400']);
		// 같은 스타일을 다시 건다: 뗀 b 는 기다리지 않고 받지 못한 글꼴로, 남은 400 규칙의 a 는 받은 글꼴로 센다
		expect(await world.apply()).toEqual(['b.woff2']);
		expect(world.sheet.weights()).toEqual(['400']);
		expect(world.liveTimers()).toBe(0);
	});

	it('한 파일에 딸린 FontFace 가운데 하나가 먼저 실패해도 나머지가 끝날 때까지 판정하지 않고, 한도까지 오지 않은 규칙을 뗀다', async () => {
		const world = fontWorld([rule('400', ['c.woff2']), rule('700', ['c.woff2'])], [docFace('400', 'fails'), docFace('700', 'never')], ['c.woff2']);
		expect(await world.apply()).toEqual(['c.woff2']);
		// 700 은 받는 중이었다. 그 규칙을 떼어 늦게 와도 stop 뒤에 쓰이지 않는다
		expect(world.sheet.weights()).not.toContain('700');
	});
});

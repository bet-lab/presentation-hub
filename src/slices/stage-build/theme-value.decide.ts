// 테마 값이 부르는 자원(허브 화면 계획 4.2절): 글꼴 가족, @keyframes 이름, 파일.
// var() 는 그 이름의 모든 선언(조건부와 무대 안 요소의 것까지)으로 풀어 본다. 어느 선언이 이길지는 조건과 요소에 달렸기 때문이다.
import type { ThemeName } from './generation.values.ts';
import {
	ThemeAnimationValueUnresolved,
	ThemeFontSrcNotRelative,
	ThemeFontValueUnresolved,
	ThemeForeignAnimation,
	ThemeForeignFontFamily,
	ThemeSystemFont,
	ThemeUrlOutsideFontSrc,
	ThemeVarInFileFunction,
	TooManyAlternatives,
	type ThemeProblem
} from './theme-check.model.ts';
import type { CssDeclaration, FontFaceRule, ThemeSheet } from './theme-css.model.ts';
import {
	CssComma,
	CssFunction,
	CssSlash,
	CssString,
	CssText,
	CssUrl,
	CssVar,
	CssWord,
	FontFile,
	type CssToken,
	type PropertyName
} from './theme-css.values.ts';

/** var() 를 후보로 바꿔 펼친 값의 가짓수 상한. 넘으면 하나하나 보지 못하므로 걸린다 */
const MAX_ALTERNATIVES = 64;

/** 스타일 규칙과 @keyframes 의 선언. @font-face 의 서술자는 뺀다 */
export function styleDeclarations(sheet: ThemeSheet): CssDeclaration[] {
	return [...sheet.styleRules.flatMap((rule) => rule.declarations), ...sheet.keyframes.flatMap((rule) => rule.declarations)];
}

/** 값 전체가 전역 키워드 하나면 그 낱말 */
export function globalKeywordOf(tokens: readonly CssToken[]): CssWord | null {
	const [only] = tokens;
	return tokens.length === 1 && only instanceof CssWord && only.isGlobalKeyword() ? only : null;
}

/** 쉼표로 나눈 묶음 */
export function splitByComma(tokens: readonly CssToken[]): CssToken[][] {
	const out: CssToken[][] = [[]];
	for (const token of tokens) {
		if (token instanceof CssComma) out.push([]);
		else out[out.length - 1]?.push(token);
	}
	return out;
}

/** 값 안의 var() 모두(함수의 인자와 대체값 안까지) */
export function varsIn(tokens: readonly CssToken[]): CssVar[] {
	const out: CssVar[] = [];
	for (const token of tokens) {
		if (token instanceof CssVar) out.push(token, ...varsIn(token.fallback ?? []));
		else if (token instanceof CssFunction) out.push(...varsIn(token.args));
	}
	return out;
}

/** 값 안의 함수 모두(var() 의 대체값 안까지) */
export function functionsIn(tokens: readonly CssToken[]): CssFunction[] {
	const out: CssFunction[] = [];
	for (const token of tokens) {
		if (token instanceof CssFunction) out.push(token, ...functionsIn(token.args));
		else if (token instanceof CssVar) out.push(...functionsIn(token.fallback ?? []));
	}
	return out;
}

/** 값 안의 파일 자리 모두 */
const urlsIn = (tokens: readonly CssToken[]): CssUrl[] => {
	const out: CssUrl[] = [];
	for (const token of tokens) {
		if (token instanceof CssUrl) out.push(token);
		else if (token instanceof CssFunction) out.push(...urlsIn(token.args));
		else if (token instanceof CssVar) out.push(...urlsIn(token.fallback ?? []));
	}
	return out;
};

/** 가족 이름 하나: 따옴표 문자열 하나, 또는 빈칸으로 이은 낱말. 그 밖의 꼴(함수, 기호)은 null */
const familyOf = (segment: readonly CssToken[]): CssText | null => {
	const [only] = segment;
	if (segment.length === 1 && only instanceof CssString) return CssText.of(only.text);
	const words = segment.filter((token) => token instanceof CssWord);
	if (words.length === 0 || words.length !== segment.length) return null;
	return CssText.of(words.map((word) => word.text).join(' '));
};

/** @font-face 가 짓는 가족 이름 */
export function fontFaceFamilies(face: FontFaceRule): CssText[] {
	return face.declarations
		.filter((decl) => decl.property.text === 'font-family')
		.map((decl) => familyOf(decl.value.tokens) ?? CssText.of(decl.value.text));
}

/** unicode-range의 범위와 물음표를 코드 포인트 구간으로 바꾼다. 순서와 표기만 다른 같은 집합은 같은 열쇠다. */
const unicodeKey = (value: CssText): CssText => {
	const ranges: [number, number][] = [];
	for (const part of value.text.split(',')) {
		const match = /^u\+([a-f0-9]*\?+|[a-f0-9]{1,6})(?:-([a-f0-9]{1,6}))?$/.exec(part.trim());
		const start = match?.[1];
		if (!start || start.length > 6) return value;
		const low = Number.parseInt(start.replaceAll('?', '0'), 16);
		const high = Number.parseInt(match?.[2] ?? start.replaceAll('?', 'f'), 16);
		if (high < low || high > 0x10ffff) return value;
		ranges.push([low, high]);
	}
	const merged: [number, number][] = [];
	for (const [low, high] of ranges.sort(([a], [b]) => a - b)) {
		const last = merged.at(-1);
		if (last && low <= last[1] + 1) last[1] = Math.max(last[1], high);
		else merged.push([low, high]);
	}
	return CssText.of(JSON.stringify(merged));
};

/** 폭 이름에 해당하는 백분율. font-width와 font-stretch는 같은 서술자다. */
const STRETCH = new Map([
	['ultra-condensed', '50%'], ['extra-condensed', '62.5%'], ['condensed', '75%'], ['semi-condensed', '87.5%'],
	['normal', '100%'], ['semi-expanded', '112.5%'], ['expanded', '125%'], ['extra-expanded', '150%'], ['ultra-expanded', '200%']
]);

const FACE_NUMBER = /^([+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?)(%|deg|grad|rad|turn)?$/i;

/** 글꼴을 고르는 다섯 서술자만 센다. 나중 서술자가 앞것을 덮고, 생략한 값은 기본값과 같다. */
export function fontFaceKey(face: FontFaceRule, family: CssText): CssText {
	const descriptors = new Map<string, string>();
	for (const { property, value } of face.declarations) {
		const name = property.text === 'font-width' ? 'font-stretch' : property.text;
		if (!['font-weight', 'font-style', 'font-stretch', 'unicode-range'].includes(name)) continue;
		const words = value.tokens.map((token) => {
			if (token instanceof CssComma) return ',';
			if (!(token instanceof CssWord)) return value.text;
			const number = FACE_NUMBER.exec(token.numericText);
			return number ? String(Number(number[1])) + (number[2] ?? '').toLowerCase() : token.text;
		});
		// 굵기·폭·oblique 각도의 양끝이 같은 숫자 범위는 글꼴을 고를 때 단일 값과 같다.
		const range = name === 'font-style' ? value.tokens.slice(1) : value.tokens;
		if (name !== 'unicode-range' && range.length === 2 && words.at(-2) === words.at(-1) &&
			range.every((token) => token instanceof CssWord && FACE_NUMBER.test(token.numericText))) words.pop();
		descriptors.set(name, words.join(' ').toLowerCase());
	}
	const weight = descriptors.get('font-weight') ?? 'normal';
	const style = descriptors.get('font-style') ?? 'normal';
	const width = descriptors.get('font-stretch') ?? 'normal';
	const range = unicodeKey(CssText.of(descriptors.get('unicode-range') ?? 'u+0-10ffff'));
	return CssText.of(JSON.stringify([
		family.text.toLowerCase(), weight === 'normal' ? '400' : weight === 'bold' ? '700' : weight,
		style, STRETCH.get(width) ?? width, range.text
	]));
}

/**
 * var() 를 그 이름의 선언 값으로 바꿔 펼친 값들. 선언이 여럿이면 가짓수가 늘어난다.
 * 뿌리에서 조건 없이 선언하지 않은 이름은 대체값도 후보다. 돌아서 부르는 이름과 후보가 없는 이름은 빈 값이 된다.
 */
export function valueAlternatives(
	tokens: readonly CssToken[],
	sheet: ThemeSheet,
	rootDeclared: readonly PropertyName[],
	seen: readonly PropertyName[] = []
): CssToken[][] | TooManyAlternatives {
	let results: CssToken[][] = [[]];
	for (const token of tokens) {
		const options = token instanceof CssVar ? varAlternatives(token, sheet, rootDeclared, seen) : [[token]];
		if (options instanceof TooManyAlternatives) return options;
		const next: CssToken[][] = [];
		for (const head of results) for (const tail of options) next.push([...head, ...tail]);
		if (next.length > MAX_ALTERNATIVES) return new TooManyAlternatives();
		results = next;
	}
	return results;
}

const varAlternatives = (
	ref: CssVar,
	sheet: ThemeSheet,
	rootDeclared: readonly PropertyName[],
	seen: readonly PropertyName[]
): CssToken[][] | TooManyAlternatives => {
	const name = ref.name.text;
	if (seen.some((other) => other.text === name)) return [[]];
	const sources: (readonly CssToken[])[] = styleDeclarations(sheet)
		.filter((decl) => decl.property.text === name)
		.map((decl) => decl.value.tokens);
	if (ref.fallback !== null && !rootDeclared.some((other) => other.text === name)) sources.push(ref.fallback);
	if (sources.length === 0) return [[]];
	const out: CssToken[][] = [];
	for (const source of sources) {
		const expanded = valueAlternatives(source, sheet, rootDeclared, [...seen, ref.name]);
		if (expanded instanceof TooManyAlternatives) return expanded;
		out.push(...expanded);
		if (out.length > MAX_ALTERNATIVES) return new TooManyAlternatives();
	}
	return out;
};

// ---------- 글꼴 가족 ----------

const GENERIC_FAMILIES = [
	'serif',
	'sans-serif',
	'monospace',
	'cursive',
	'fantasy',
	'system-ui',
	'ui-serif',
	'ui-sans-serif',
	'ui-monospace',
	'ui-rounded',
	'emoji',
	'math',
	'fangsong'
];
/** font 줄임 속성의 값 전체가 이 낱말 하나면 운영체제의 글꼴을 쓴다 */
const SYSTEM_FONTS = ['caption', 'icon', 'menu', 'message-box', 'small-caption', 'status-bar'];
/** font 줄임 속성에서 크기 앞에 올 수 있는 낱말(모양, 변형, 굵기, 너비) */
const FONT_PREFIX_WORDS = [
	'normal',
	'italic',
	'oblique',
	'small-caps',
	'bold',
	'bolder',
	'lighter',
	'ultra-condensed',
	'extra-condensed',
	'condensed',
	'semi-condensed',
	'semi-expanded',
	'expanded',
	'extra-expanded',
	'ultra-expanded'
];
const FONT_SIZE_WORDS = ['xx-small', 'x-small', 'small', 'medium', 'large', 'x-large', 'xx-large', 'xxx-large', 'larger', 'smaller', 'math'];
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const ANGLE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:deg|grad|rad|turn)$/i;
const DIMENSION = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:[a-z]+|%)$/i;

/**
 * font-family 와 font 줄임 속성이 부르는 가족이 이 테마의 @font-face 나 일반 가족인지 본다.
 * fontVariableDeclarations 는 뿌리 규칙(조건부 포함)에 둔 계약의 글꼴 가족 변수 선언이다. 장면이 var() 로 부르므로
 * 테마가 스스로 쓰지 않아도 font-family 값과 같이 본다.
 */
export function fontFamilyProblems(
	sheet: ThemeSheet,
	theme: ThemeName,
	rootDeclared: readonly PropertyName[],
	fontVariableDeclarations: readonly CssDeclaration[]
): ThemeProblem[] {
	const declared = sheet.fontFaces.flatMap(fontFaceFamilies).map((family) => family.text.toLowerCase());
	const problems: ThemeProblem[] = [];
	/** font 줄임 속성에서 크기(와 / 줄 높이) 뒤가 가족 목록이다. 크기를 찾지 못하면 앞 낱말 뒤를 모두 가족으로 본다 */
	const shorthandFamilies = (tokens: readonly CssToken[]): readonly CssToken[] => {
		let at = 0;
		const isPrefix = (token: CssToken | undefined): boolean =>
			token instanceof CssWord &&
			(FONT_PREFIX_WORDS.includes(token.text.toLowerCase()) || NUMBER.test(token.numericText) || ANGLE.test(token.numericText));
		while (isPrefix(tokens[at])) at += 1;
		const size = tokens[at];
		const isSize =
			size instanceof CssFunction ||
			(size instanceof CssWord && (DIMENSION.test(size.numericText) || FONT_SIZE_WORDS.includes(size.text.toLowerCase())));
		if (!isSize) return tokens.slice(at);
		at += 1;
		if (tokens[at] instanceof CssSlash) at += 2;
		return tokens.slice(at);
	};
	/** 선언 하나의 값을 본다. 글꼴 가족 변수는 font-family 처럼 보고, 제 이름은 다시 펼치지 않는다 */
	const check = (decl: CssDeclaration, shorthand: boolean, seen: readonly PropertyName[]): void => {
		const alternatives = valueAlternatives(decl.value.tokens, sheet, rootDeclared, seen);
		if (alternatives instanceof TooManyAlternatives) {
			problems.push(new ThemeFontValueUnresolved(theme, decl.line, decl.property, CssText.of(decl.value.text)));
			return;
		}
		const reported = new Set<string>();
		const report = (key: string, problem: ThemeProblem): void => {
			if (reported.has(key)) return;
			reported.add(key);
			problems.push(problem);
		};
		for (const tokens of alternatives) {
			// 전역 키워드는 가족이 아니다. 사용자 정의 속성에 둔 키워드는 theme-keyword 가 싣는다
			if (globalKeywordOf(tokens) !== null) continue;
			const [only] = tokens;
			if (shorthand && tokens.length === 1 && only instanceof CssWord && SYSTEM_FONTS.includes(only.text.toLowerCase())) {
				report(`system:${only.text.toLowerCase()}`, new ThemeSystemFont(theme, decl.line, only));
				continue;
			}
			const families = shorthand ? shorthandFamilies(tokens) : tokens;
			for (const segment of splitByComma(families)) {
				if (segment.length === 0) continue;
				const family = familyOf(segment);
				const [word] = segment;
				if (family === null) {
					report('unresolved', new ThemeFontValueUnresolved(theme, decl.line, decl.property, CssText.of(decl.value.text)));
				} else if (segment.length === 1 && word instanceof CssWord && GENERIC_FAMILIES.includes(word.text.toLowerCase())) {
					// 일반 가족 이름. 따옴표를 치면 일반 가족이 아니라 그 이름의 가족이다
				} else if (!declared.includes(family.text.toLowerCase())) {
					report(`family:${family.text.toLowerCase()}`, new ThemeForeignFontFamily(theme, decl.line, decl.property, family));
				}
			}
		}
	};
	for (const decl of styleDeclarations(sheet)) {
		const property = decl.property.text;
		if (property === 'font-family' || property === 'font') check(decl, property === 'font', []);
	}
	for (const decl of fontVariableDeclarations) check(decl, false, [decl.property]);
	return problems;
}

// ---------- @keyframes 이름 ----------

const ANIMATION_NAME_PROPERTIES = ['animation-name', '-webkit-animation-name'];
const ANIMATION_SHORTHANDS = ['animation', '-webkit-animation'];
const TIME = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?m?s$/i;
/** animation 줄임 속성에서 이름이 아닌 낱말(횟수, 방향, 채움, 재생 상태, 이징, 길이 auto) */
const ANIMATION_KEYWORDS = [
	'infinite',
	'normal',
	'reverse',
	'alternate',
	'alternate-reverse',
	'none',
	'forwards',
	'backwards',
	'both',
	'running',
	'paused',
	'linear',
	'ease',
	'ease-in',
	'ease-out',
	'ease-in-out',
	'step-start',
	'step-end',
	'auto'
];

/** animation-name 과 animation 줄임 속성이 부르는 이름이 이 테마의 @keyframes 인지 본다. 키프레임 이름은 대소문자를 가린다 */
export function animationNameProblems(sheet: ThemeSheet, theme: ThemeName, rootDeclared: readonly PropertyName[]): ThemeProblem[] {
	const declared = sheet.keyframes.map((rule) => rule.name.text);
	const problems: ThemeProblem[] = [];
	for (const decl of styleDeclarations(sheet)) {
		const property = decl.property.text;
		const shorthand = ANIMATION_SHORTHANDS.includes(property);
		if (!shorthand && !ANIMATION_NAME_PROPERTIES.includes(property)) continue;
		const alternatives = valueAlternatives(decl.value.tokens, sheet, rootDeclared);
		if (alternatives instanceof TooManyAlternatives) {
			problems.push(new ThemeAnimationValueUnresolved(theme, decl.line, decl.property, CssText.of(decl.value.text)));
			continue;
		}
		const isName = (token: CssToken): boolean => {
			if (token instanceof CssString) return true;
			if (!(token instanceof CssWord)) return false;
			const lower = token.text.toLowerCase();
			if (!shorthand) return lower !== 'none';
			return !(ANIMATION_KEYWORDS.includes(lower) || TIME.test(token.numericText) || NUMBER.test(token.numericText));
		};
		const reported = new Set<string>();
		for (const tokens of alternatives) {
			if (globalKeywordOf(tokens) !== null) continue;
			for (const token of tokens.filter(isName)) {
				const name = token instanceof CssString || token instanceof CssWord ? token.text : '';
				if (declared.includes(name) || reported.has(name)) continue;
				reported.add(name);
				problems.push(new ThemeForeignAnimation(theme, decl.line, decl.property, CssText.of(name)));
			}
		}
	}
	return problems;
}

// ---------- 파일 ----------

/**
 * 글꼴 파일 경로에 둘 수 있는 꼴. 이스케이프를 푼 경로 전체가 영문자·숫자·`.`·`_`·`-` 로 된 조각을 `/` 로 이은 것이고,
 * 맨 앞에만 `./` 를 둘 수 있다. 빈칸·제어문자·`%`·`\`·`?`·`#`·`:`·한글 같은 글자는 URL 파서가 걷거나 지우거나 바꿔
 * 브라우저가 부르는 곳과 빌더가 찾는 파일을 어긋나게 할 수 있어 받지 않는다.
 */
const FONT_PATH = /^(?:\.\/)?[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

/** 테마 폴더 안의 파일이면 맨 앞의 ./ 를 뗀 경로. 꼴에 맞지 않거나 . 이나 .. 조각이 있으면 null */
const relativeFile = (url: CssUrl): FontFile | null => {
	if (!FONT_PATH.test(url.target)) return null;
	const segments = (url.target.startsWith('./') ? url.target.slice(2) : url.target).split('/');
	return segments.some((segment) => segment === '.' || segment === '..') ? null : FontFile.of(segments.join('/'));
};

/** @font-face 의 src 하나를 쉼표로 나눈 출처마다: 맨 앞이 url()·src() 이고 뒤에는 format()·tech() 만 있어야 한다 */
export const sourceFiles = (decl: CssDeclaration): (FontFile | null)[] =>
	splitByComma(decl.value.tokens).map((source) => {
		const [first, ...rest] = source;
		const hints = rest.every((token) => token instanceof CssFunction && (token.name === 'format' || token.name === 'tech'));
		return first instanceof CssUrl && hints ? relativeFile(first) : null;
	});

const fontSources = (sheet: ThemeSheet): CssDeclaration[] =>
	sheet.fontFaces.flatMap((face) => face.declarations.filter((decl) => decl.property.text === 'src'));

/**
 * url() 은 @font-face 의 src 에만, 그 src 는 테마 폴더 안의 상대 경로만 둔다. 세대는 테마의 CSS 와 글꼴만 옮겨 싣기 때문이다.
 * 문자열을 파일로 읽는 함수(image-set()·image()) 안의 var() 는 풀지 않고 건다. 선언 후보를 다시 낱말로 읽어 파일 자리를 가리는 것보다
 * 작고, 테마의 파일은 어차피 글꼴뿐이다.
 */
export function urlProblems(sheet: ThemeSheet, theme: ThemeName): ThemeProblem[] {
	const problems: ThemeProblem[] = [];
	const descriptors = sheet.fontFaces.flatMap((face) => face.declarations.filter((decl) => decl.property.text !== 'src'));
	for (const decl of [...styleDeclarations(sheet), ...descriptors]) {
		const targets = [...new Set(urlsIn(decl.value.tokens).map((url) => url.target))];
		for (const target of targets) problems.push(new ThemeUrlOutsideFontSrc(theme, decl.line, decl.property, CssText.of(target)));
		const readers = functionsIn(decl.value.tokens).filter((fn) => fn.readsStringsAsFiles() && fn.args.some((arg) => arg instanceof CssVar));
		for (const name of new Set(readers.map((fn) => fn.name))) {
			problems.push(new ThemeVarInFileFunction(theme, decl.line, decl.property, CssText.of(`${name}()`)));
		}
	}
	for (const decl of fontSources(sheet)) {
		if (sourceFiles(decl).some((file) => file === null)) {
			problems.push(new ThemeFontSrcNotRelative(theme, decl.line, CssText.of(decl.value.text)));
		}
	}
	return problems;
}

/** @font-face 의 src 가 가리키는 테마 폴더 안의 파일. 통과한 경로만, 맨 앞의 ./ 를 뗀 꼴로, 처음 나온 차례로, 겹치지 않게 */
export function themeFontFiles(sheet: ThemeSheet): FontFile[] {
	const out: FontFile[] = [];
	for (const decl of fontSources(sheet)) {
		for (const file of sourceFiles(decl)) {
			if (file !== null && !out.some((other) => other.path === file.path)) out.push(file);
		}
	}
	return out;
}

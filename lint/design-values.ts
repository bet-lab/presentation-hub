// 디자인 규칙 린트의 ESLint 규칙과 stylelint 규칙이 함께 쓰는 판별 함수(허브 화면 계획 10절).
// 글(CSS 값, 클래스 목록, 화면 글)만 받고 돌려준다. 어느 린트의 노드도 모른다.
import { hasNamedUtilityColor, namedColors, usesPalette } from './colors.ts';

/** 값에서 색으로 읽으면 안 되는 자리를 지운다: 주석, 따옴표 문자열, url(…) */
export const stripCssNoise = (value: string): string =>
	value
		.replace(/\/\*[\s\S]*?\*\//g, ' ')
		.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, ' ')
		.replace(/\burl\([^)]*\)/gi, ' ');

// 속성에 상관없이 색으로 읽는 hex 와 색 함수. 이름 있는 색은 속성과 함께 판별한다.
const HEX = /(?<![\w&-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi;
const COLOR_FUNCTION = /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi;

/** 값 안의 색 리터럴. 함수는 이름과 여는 괄호까지 돌려준다 */
export const colorLiterals = (value: string): string[] => {
	const text = stripCssNoise(value);
	return [...text.matchAll(HEX), ...text.matchAll(COLOR_FUNCTION)].map((m) => m[0]);
};

const PX = /(?<![\w.-])\d*\.?\d+px(?![\w-])/i;

/** font-size 나 font 줄임 속성의 값에 px 길이가 있는가 */
export const isPxFontSize = (property: string, value: string): boolean =>
	/^font(?:-size)?$/i.test(property.trim()) && PX.test(stripCssNoise(value));

/** 괄호 밖의 구분 글자로 나눈다. 쉼표로 그림자를, 공백으로 낱말을 나눌 때 rgb(0 0 0) 같은 함수 안은 자르지 않는다 */
export const splitTopLevel = (text: string, separator: RegExp): string[] => {
	const parts: string[] = [];
	let depth = 0;
	let current = '';
	for (const c of text) {
		if (c === '(' || c === '[') depth += 1;
		if (c === ')' || c === ']') depth -= 1;
		if (depth === 0 && separator.test(c)) {
			parts.push(current);
			current = '';
		} else {
			current += c;
		}
	}
	parts.push(current);
	return parts.map((p) => p.trim()).filter((p) => p.length > 0);
};

export type CssDeclaration = { property: string; value: string };

/** style 속성 같은 선언 목록 글을 선언으로 나눈다 */
export const declarations = (css: string): CssDeclaration[] =>
	splitTopLevel(css.replace(/\/\*[\s\S]*?\*\//g, ' '), /;/).flatMap((part) => {
		const colon = part.indexOf(':');
		return colon < 0 ? [] : [{ property: part.slice(0, colon).trim(), value: part.slice(colon + 1).trim() }];
	});

const LENGTH = /^-?\d*\.?\d+[a-z%]*$/i;
const isZeroLength = (token: string): boolean => /^-?0*\.?0+[a-z%]*$/i.test(token);

const RADIUS = /^border-(?:(?:top|bottom|start|end)-(?:left|right|start|end)-)?radius$/i;
const SIDE_LINE = /^border-(?:left|right|inline-start|inline-end)(?:-(?:width|color|style))?$/i;

/** 0 이 아닌 border-radius(긴 속성 포함) */
export const isRoundedDeclaration = ({ property, value }: CssDeclaration): boolean =>
	RADIUS.test(property) && !splitTopLevel(value.replace('/', ' '), /\s/).every(isZeroLength);

/** inset 그림자 가운데 가로 어긋남만 0 이 아닌 것(box-shadow: inset 3px 0 …)은 한쪽 선이다 */
export const isInsetSideShadow = (value: string): boolean =>
	splitTopLevel(value, /,/).some((shadow) => {
		const words = splitTopLevel(shadow, /\s/);
		const lengths = words.filter((w) => LENGTH.test(w));
		const [x, y] = lengths;
		return words.some((w) => w.toLowerCase() === 'inset') && x !== undefined && y !== undefined && !isZeroLength(x) && isZeroLength(y);
	});

/** 한쪽 강조선: border-left·right·inline-start·inline-end 와 그 -width·-color·-style, 한쪽 inset 그림자. 선을 지우는 값(none, hidden, 0, transparent)은 뺀다 */
export const isSideLineDeclaration = ({ property, value }: CssDeclaration): boolean => {
	if (/^box-shadow$/i.test(property)) return isInsetSideShadow(value);
	if (!SIDE_LINE.test(property)) return false;
	return !splitTopLevel(value, /\s/).some((w) => /^(?:none|hidden|transparent)$/i.test(w) || isZeroLength(w));
};

/** 클래스 목록 글을 클래스로 나눈다 */
export const classTokens = (text: string): string[] => text.split(/\s+/).filter((t) => t.length > 0);

/** 변형(hover:, md:, data-[state=open]:)과 중요 표시(!), 음수 표시(-)를 벗긴 유틸리티 이름 */
export const utility = (token: string): string => {
	let depth = 0;
	let start = 0;
	token.split('').forEach((c, i) => {
		if (c === '[' || c === '(') depth += 1;
		if (c === ']' || c === ')') depth -= 1;
		if (c === ':' && depth === 0) start = i + 1;
	});
	return token.slice(start).replace(/^!|!$/g, '').replace(/^-/, '');
};

// Tailwind 의 임의 값(bg-[#fff], text-[13px]/[20px])과 임의 속성([color:#fff]). 밑줄은 공백이다
const ARBITRARY_VALUE = /^([a-z][\w-]*?)-\[([^\]]+)\](?:\/.*)?$/i;
const ARBITRARY_PROPERTY = /^\[(-{0,2}[a-z][\w-]*):(.+)\]$/i;
const underscores = (value: string): string => value.replace(/(?<!\\)_/g, ' ');

/** 임의 값 유틸리티의 이름과 값. 임의 값이 아니면 null */
export const arbitraryValue = (token: string): { name: string; value: string } | null => {
	const m = ARBITRARY_VALUE.exec(utility(token));
	return m === null ? null : { name: m[1] ?? '', value: underscores(m[2] ?? '') };
};

/** 임의 속성 클래스의 속성과 값. 임의 속성이 아니면 null */
export const arbitraryProperty = (token: string): CssDeclaration | null => {
	const m = ARBITRARY_PROPERTY.exec(utility(token));
	return m === null ? null : { property: m[1] ?? '', value: underscores(m[2] ?? '') };
};

/** 클래스 하나가 토큰 대신 적은 값(색 리터럴, px 글자 크기). 없으면 빈 목록 */
export const tailwindRawValues = (token: string): string[] => {
	const value = arbitraryValue(token);
	if (value !== null) {
		const colors = colorLiterals(value.value);
		if (colors.length > 0) return [token];
		const typed = /^([a-z-]+):(.*)$/i.exec(value.value);
		const hint = typed === null ? '' : (typed[1] ?? '');
		const length = typed === null ? value.value : (typed[2] ?? '');
		return value.name === 'text' && (hint === '' || hint === 'length') && isPxFontSize('font-size', length) ? [token] : [];
	}
	const property = arbitraryProperty(token);
	if (property === null) return [];
	return colorLiterals(property.value).length > 0 || isPxFontSize(property.property, property.value) ? [token] : [];
};

/** 문맥 없이 읽는 임의 값과 달리 기본 팔레트와 색 이름은 클래스 자리에서만 본다. */
export const hasUtilityColor = (token: string): boolean => {
	if (usesPalette(utility(token))) return true;
	const value = arbitraryValue(token);
	if (value) return hasNamedUtilityColor(value.name, value.value);
	const decl = arbitraryProperty(token);
	return decl !== null && namedColors(decl.property, decl.value).length > 0;
};

/** rounded-*(rounded-none 과 0 반지름 제외) */
export const isRoundedToken = (token: string): boolean => {
	const decl = arbitraryProperty(token);
	if (decl) return isRoundedDeclaration(decl);
	const u = utility(token);
	return /^rounded(?:-|$)/.test(u) && !/-(?:none|0|\[0(?:px)?\])$/.test(u);
};

/** 한쪽 테두리 border-l·r·s·e(폭 0 제외)와 한쪽 inset 그림자의 임의 값 */
export const isSideLineToken = (token: string): boolean => {
	const decl = arbitraryProperty(token);
	if (decl) return isSideLineDeclaration(decl);
	const u = utility(token);
	if (/^border-[lrse](?:-|$)/.test(u)) return !/-(?:0|none|\[0(?:px)?\])$/.test(u);
	const value = arbitraryValue(token);
	return value !== null && value.name === 'shadow' && isInsetSideShadow(value.value);
};

// 화살표 글자: 가로·빗금 방향의 화살표와 겹낫표(→ ← ↗ ↖ ↘ ↙ ↔ ⇒ ⇐ ⇔ ⇢ ⇠ ⇨ ⇦ ⇾ ⇽ ⟵–⟿ ➔–➯ ➱–➾ ⬅ ⬈–⬋ ⮕ « » ‹ ›)와 ->, <-, =>.
// 위·아래 화살표(↑ ↓ ⇅)는 정렬 방향과 펼침 표시로 쓰여 넣지 않는다. ↵ ⇧ ⇥ 같은 키 기호, ↻ 같은 다시 읽기 기호, ▶ 같은 재생 기호도 넣지 않는다
const ARROWS =
	/[\u2190\u2192\u2194\u2196-\u2199\u21d0\u21d2\u21d4\u21e0\u21e2\u21e6\u21e8\u21fd\u21fe\u27f5-\u27ff\u2794-\u27af\u27b1-\u27be\u2b05\u2b08-\u2b0b\u2b95\u00ab\u00bb\u2039\u203a]|->|<-|=>/gu;

/** 글 안의 화살표 글자 */
export const arrows = (text: string): string[] => [...text.matchAll(ARROWS)].map((m) => m[0]);

/** 화살표를 빼고도 글자나 숫자가 있는가 */
export const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text.replace(ARROWS, ''));

/** CSS 문자열의 이스케이프(\2192)를 글자로 푼다 */
export const decodeCssEscapes = (text: string): string =>
	text.replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)));

/** content-[…] 임의 값에 화살표가 있는 클래스(after:content-['→']) */
export const isArrowContentToken = (token: string): boolean => {
	const value = arbitraryValue(token);
	const decl = arbitraryProperty(token);
	const content = value?.name === 'content' ? value.value : decl?.property === 'content' ? decl.value : '';
	return arrows(decodeCssEscapes(content)).length > 0;
};

// 화살표·셰브런 아이콘 부품(@lucide/svelte): 가로·빗금 방향만. ChevronDown·ArrowUpDown 같은 세로 방향은 펼침·정렬 표시라 뺀다
const ARROW_ICON = /^(?:Arrow|Chevrons?|Move|Circle(?:Arrow|Chevron)|Square(?:Arrow|Chevron))\w*?(?:Left|Right)/;

/** 부품 이름이 화살표·셰브런 아이콘인가 */
export const isArrowIcon = (name: string): boolean => ARROW_ICON.test(name);

// 글 없이 화살표만 있는 조작부의 까닭 주석: <!-- design-lint: arrow-only — <까닭> -->, // 나 /* */ 도 된다
const ARROW_ONLY_NOTE = /(?:<!--|\/\/|\/\*)\s*design-lint:\s*arrow-only\s+[—–-]\s+(.*?)\s*(?:-->|\*\/|$)/u;

/** 줄에 까닭이 빈칸이 아닌 arrow-only 주석이 있는가 */
export const hasArrowOnlyNote = (line: string): boolean => {
	const m = ARROW_ONLY_NOTE.exec(line);
	return m !== null && /[\p{L}\p{N}]/u.test(m[1] ?? '');
};

/** --scene-* 사용자 정의 속성 이름인가 */
export const isSceneVariable = (property: string): boolean => property.trim().startsWith('--scene-');

/** [--scene-x:1] 처럼 --scene-* 를 선언하는 임의 속성 클래스 */
export const isSceneVariableToken = (token: string): boolean => {
	const property = arbitraryProperty(token);
	return property !== null && isSceneVariable(property.property);
};

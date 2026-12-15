// 장면 CSS 검사(허브 화면 계획 10절 '장면 CSS'). 한 장면의 Svelte <style> 과 .css 파일을 읽은 꼴을 받아 문제를 모두 돌려준다.
// 빈 차례면 통과다. 장면은 테마 값을 계약 이름(THEME_CONTRACT)으로 부르고, 제 예외 값은 스스로 선언한 --scene-* 로 둔다.
// 글꼴은 테마가 싣는 가족(계약의 글꼴 변수)과 일반 가족만, 움직임 이름은 그 파일의 @keyframes 를 바로 적은 것만 쓴다.
// 선택자가 장면 밖에 닿는지는 Svelte 가 범위를 붙여 낸 CSS 로 본다(범위 규칙을 이 파일에서 다시 짓지 않는다).
// 테마 정적 검사의 읽기(theme-css.server.ts)와 값 도움 함수(theme-value.decide.ts)를 그대로 쓴다. 테마 검사의 판정은 바꾸지 않는다.
import type { SceneName, SourcePath } from './generation.values.ts';
import {
	SceneCssAtRule,
	SceneCssFontForeign,
	SceneCssFontUnresolved,
	SceneCssGlobalKeyframes,
	SceneCssGlobalOutside,
	SceneCssKeyframesForeign,
	SceneCssKeyframesIndirect,
	SceneCssMarkupStyle,
	SceneCssPropertyForeign,
	SceneCssSelectorOutside,
	SceneCssStyleInScript,
	SceneCssSystemFont,
	SceneCssUnreadable,
	SceneCssVarUnknown,
	SceneFontFace,
	SceneRelativeUnit,
	StyleInScript,
	SvelteStyleSheet,
	type SceneCssProblem,
	type SceneStyleSheet
} from './scene-css.model.ts';
import { CssDeclaration, ThemeCssUnreadable, type ThemeSheet } from './theme-css.model.ts';
import {
	ClassPart,
	CssFunction,
	CssString,
	CssText,
	CssVar,
	CssWord,
	FunctionalPseudoPart,
	PseudoPart,
	type ComplexSelector,
	type CssToken,
	type PropertyName
} from './theme-css.values.ts';
import { globalKeywordOf, splitByComma, styleDeclarations, varsIn } from './theme-value.decide.ts';

/** 장면이 스스로 선언하는 변수의 앞머리 */
const SCENE_VAR_PREFIX = '--scene-';
/** --scene-* 를 펼친 값의 가짓수 상한. 넘으면 하나하나 보지 못하므로 걸린다 */
const MAX_ALTERNATIVES = 64;

/** 무대 밖의 크기에 기대는 단위. 뿌리 글자 크기(rem 등)와 창 크기(vw 등)는 플레이어 문서가 정하고, em 은 쓰지 않기로 했다 */
// 창 단위는 작은(s), 큰(l), 움직이는(d) 창의 갈래까지 적는다
const RELATIVE_UNITS = [
	'em',
	'rem',
	'rex',
	'rch',
	'ric',
	'rcap',
	'rlh',
	...['vw', 'vh', 'vi', 'vb', 'vmin', 'vmax'],
	...['svw', 'svh', 'svi', 'svb', 'svmin', 'svmax'],
	...['lvw', 'lvh', 'lvi', 'lvb', 'lvmin', 'lvmax'],
	...['dvw', 'dvh', 'dvi', 'dvb', 'dvmin', 'dvmax']
];
const DIMENSION = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?([a-z]+)$/i;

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
/** font 줄임 속성에서 가족 앞에 오는 낱말(모양, 변형, 굵기, 너비, 크기 이름) */
const FONT_NON_FAMILY_WORDS = [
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
	'ultra-expanded',
	'xx-small',
	'x-small',
	'small',
	'medium',
	'large',
	'x-large',
	'xx-large',
	'xxx-large',
	'larger',
	'smaller',
	'math'
];
const NUMERIC = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:[a-z]+|%)?$/i;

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

/**
 * 테마 읽기가 따로 읽지 않는 at 규칙 가운데 장면이 써도 되는 것. @import 는 import 판정이 보고, @layer a, b; 는 층의 차례만 적는다.
 * @property 는 이름을 따로 본다. 그 밖의 at 규칙(@page, @counter-style 등)은 문서 전역에 닿으므로 쓰지 않는다
 */
const ALLOWED_AT_RULES = ['import', 'charset', 'namespace', 'layer', 'property'];

/** 원문의 :global 과, 문서 전역 @keyframes 의 앞머리 */
const GLOBAL_PSEUDO = ':global';
const GLOBAL_KEYFRAMES_PREFIX = '-global-';
/** CSS 모듈이 이름을 주고받는 규칙. 요소를 고르지 않고, 모듈이 아닌 파일에서는 브라우저가 버린다 */
const ICSS_PSEUDOS = [':import', ':export'];
/** 고르는 요소가 인자들이 고르는 요소인 의사 클래스. Svelte 는 이것만 둔 복합 선택자에는 범위를 붙이지 않고 인자에 붙인다 */
const WRAPPERS = [':is', ':where'];
/** 앞 요소 아래로 닿는 결합자(자손, 자식)와 형제로 닿는 결합자 */
const DOWNWARD_COMBINATORS = ['', '>'];
const SIBLING_COMBINATORS = ['+', '~'];

/**
 * 한 장면의 장면 CSS 문제를 모두 모은다. 첫 문제에서 멈추지 않는다.
 * contract 는 계약 이름(scene-kit 의 THEME_CONTRACT), fontVariables 는 그 가운데 글꼴 가족을 담는 이름(THEME_FONT_FAMILY_NAMES)이다.
 * 배선이 둘을 넘긴다. 장면이 선언한 --scene-* 는 그 장면의 모든 파일(선언과 Svelte 의 style: 지시자)에서 모은다.
 * @keyframes 이름은 파일마다 본다. Svelte 는 그 컴포넌트의 @keyframes 이름과 그 컴포넌트 안에서 부른 이름만 함께 바꾼다.
 */
export function sceneCssProblems(
	scene: SceneName,
	sheets: readonly SceneStyleSheet[],
	contract: readonly PropertyName[],
	fontVariables: readonly PropertyName[]
): SceneCssProblem[] {
	const readSheets = sheets.flatMap((sheet) => (sheet.read instanceof ThemeCssUnreadable ? [] : [sheet.read]));
	const registrations = sheets
		.flatMap((sheet) => sheet.properties)
		.filter((registration) => registration.name.text.startsWith(SCENE_VAR_PREFIX));
	// @property --scene-x { initial-value: … } 는 --scene-x: … 의 선언으로 센다
	const registeredValues = registrations.flatMap((registration) =>
		registration.initialValue === null
			? []
			: [new CssDeclaration(registration.name, registration.initialValue.value, registration.initialValue.priority, registration.initialValue.line)]
	);
	const sceneDeclarations = [
		...readSheets.flatMap((css) => styleDeclarations(css)).filter((decl) => decl.property.text.startsWith(SCENE_VAR_PREFIX)),
		...registeredValues
	];
	// style: 지시자의 값은 식이라 풀 수 없다. 이름만 선언된 것으로 센다
	const directiveVars = sheets
		.flatMap((sheet) => (sheet instanceof SvelteStyleSheet ? sheet.styleVars : []))
		.map((name) => name.text)
		.filter((name) => name.startsWith(SCENE_VAR_PREFIX));
	const declaredSceneVars = new Set([
		...sceneDeclarations.map((decl) => decl.property.text),
		...directiveVars,
		...registrations.map((registration) => registration.name.text)
	]);
	const contractNames = new Set(contract.map((name) => name.text));
	const fontNames = new Set(fontVariables.map((name) => name.text));

	/**
	 * --scene-* 를 그 장면의 선언 값으로 바꿔 펼친 값들. 다른 var() 는 그대로 둔다(계약의 값은 테마가 정한다).
	 * 선언이 여럿이면 가짓수가 는다. 대체값도 후보다(그 요소에 선언이 닿는지 알 수 없다). 지시자로만 선언한 이름은 그 var() 를 그대로 둔다.
	 * 돌아서 부르는 이름과 후보가 없는 이름은 빈 값이 된다. 가짓수가 상한을 넘으면 null 이다.
	 */
	const expand = (tokens: readonly CssToken[], seen: readonly string[]): CssToken[][] | null => {
		let results: CssToken[][] = [[]];
		for (const token of tokens) {
			const options = token instanceof CssVar ? expandVar(token, seen) : [[token]];
			if (options === null) return null;
			const next: CssToken[][] = [];
			for (const head of results) for (const tail of options) next.push([...head, ...tail]);
			if (next.length > MAX_ALTERNATIVES) return null;
			results = next;
		}
		return results;
	};
	const expandVar = (ref: CssVar, seen: readonly string[]): CssToken[][] | null => {
		const name = ref.name.text;
		if (!name.startsWith(SCENE_VAR_PREFIX)) return [[ref]];
		if (seen.includes(name)) return [[]];
		const sources: (readonly CssToken[])[] = sceneDeclarations.filter((decl) => decl.property.text === name).map((decl) => decl.value.tokens);
		if (ref.fallback !== null) sources.push(ref.fallback);
		const out: CssToken[][] = directiveVars.includes(name) ? [[ref]] : [];
		for (const source of sources) {
			const expanded = expand(source, [...seen, name]);
			if (expanded === null) return null;
			out.push(...expanded);
			if (out.length > MAX_ALTERNATIVES) return null;
		}
		return out.length === 0 ? [[]] : out;
	};

	const problems: SceneCssProblem[] = [];

	// ---------- 변수 ----------

	const varProblems = (file: SourcePath, decl: CssDeclaration): void => {
		const allowed = (name: string): boolean =>
			contractNames.has(name) || (name.startsWith(SCENE_VAR_PREFIX) && declaredSceneVars.has(name));
		const seen = new Set<string>();
		for (const ref of varsIn(decl.value.tokens)) {
			if (allowed(ref.name.text) || seen.has(ref.name.text)) continue;
			seen.add(ref.name.text);
			problems.push(new SceneCssVarUnknown(scene, file, decl.line, decl.property, ref.name));
		}
	};

	// ---------- 단위 ----------

	const unitProblems = (file: SourcePath, decl: CssDeclaration): void => {
		const words: CssWord[] = [];
		const collect = (tokens: readonly CssToken[]): void => {
			for (const token of tokens) {
				if (token instanceof CssWord) {
					const unit = DIMENSION.exec(token.text)?.[1]?.toLowerCase();
					if (unit !== undefined && RELATIVE_UNITS.includes(unit) && !words.some((word) => word.text === token.text)) words.push(token);
				} else if (token instanceof CssFunction) collect(token.args);
				else if (token instanceof CssVar) collect(token.fallback ?? []);
			}
		};
		collect(decl.value.tokens);
		for (const word of words) problems.push(new SceneRelativeUnit(scene, file, decl.line, decl.property, word));
	};

	// ---------- 글꼴 ----------

	/** 가족 이름 하나: 따옴표 문자열 하나, 또는 빈칸으로 이은 낱말. 그 밖의 꼴은 null */
	const familyOf = (segment: readonly CssToken[]): CssText | null => {
		const [only] = segment;
		if (segment.length === 1 && only instanceof CssString) return CssText.of(only.text);
		const words = segment.filter((token) => token instanceof CssWord);
		if (words.length === 0 || words.length !== segment.length) return null;
		return CssText.of(words.map((word) => word.text).join(' '));
	};
	/** font 줄임 속성의 가족 목록. 첫 묶음은 뒤에서부터 가족이 아닌 낱말(크기, 굵기, 수, /)을 만날 때까지다. 가족이 없으면 null */
	const shorthandFamilies = (tokens: readonly CssToken[]): CssToken[][] | null => {
		const [first = [], ...rest] = splitByComma(tokens);
		const family: CssToken[] = [];
		for (const token of first.toReversed()) {
			const isFamilyPart =
				token instanceof CssString ||
				(token instanceof CssVar && (fontNames.has(token.name.text) || token.name.text.startsWith(SCENE_VAR_PREFIX))) ||
				(token instanceof CssWord && !NUMERIC.test(token.text) && !FONT_NON_FAMILY_WORDS.includes(token.text.toLowerCase()));
			if (!isFamilyPart) break;
			family.unshift(token);
		}
		return family.length === 0 ? null : [family, ...rest];
	};
	const fontProblems = (file: SourcePath, decl: CssDeclaration): void => {
		const property = decl.property.text;
		if (property !== 'font-family' && property !== 'font') return;
		const shorthand = property === 'font';
		const unresolved = (): SceneCssFontUnresolved =>
			new SceneCssFontUnresolved(scene, file, decl.line, decl.property, CssText.of(decl.value.text));
		const alternatives = expand(decl.value.tokens, []);
		if (alternatives === null) {
			problems.push(unresolved());
			return;
		}
		const reported = new Set<string>();
		const report = (key: string, problem: SceneCssProblem): void => {
			if (reported.has(key)) return;
			reported.add(key);
			problems.push(problem);
		};
		for (const tokens of alternatives) {
			if (tokens.length === 0) {
				report('unresolved', unresolved());
				continue;
			}
			// 전역 키워드는 테마 뿌리의 글꼴을 물려받는다
			if (globalKeywordOf(tokens) !== null) continue;
			const [only] = tokens;
			if (shorthand && tokens.length === 1 && only instanceof CssWord && SYSTEM_FONTS.includes(only.text.toLowerCase())) {
				report(`system:${only.text.toLowerCase()}`, new SceneCssSystemFont(scene, file, decl.line, only));
				continue;
			}
			const families = shorthand ? shorthandFamilies(tokens) : splitByComma(tokens);
			if (families === null) {
				report('unresolved', unresolved());
				continue;
			}
			for (const segment of families) {
				if (segment.length === 0) continue;
				const [head] = segment;
				if (segment.length === 1 && head instanceof CssVar) {
					const name = head.name.text;
					if (fontNames.has(name)) continue;
					// 지시자로만 선언한 --scene-* 는 값을 알 수 없다
					if (name.startsWith(SCENE_VAR_PREFIX)) report('unresolved', unresolved());
					else report(`family:var(${name})`, new SceneCssFontForeign(scene, file, decl.line, decl.property, CssText.of(`var(${name})`)));
					continue;
				}
				if (segment.length === 1 && head instanceof CssWord && GENERIC_FAMILIES.includes(head.text.toLowerCase())) continue;
				const family = familyOf(segment);
				if (family === null) report('unresolved', unresolved());
				else report(`family:${family.text.toLowerCase()}`, new SceneCssFontForeign(scene, file, decl.line, decl.property, family));
			}
		}
	};

	// ---------- 움직임 이름 ----------

	const keyframesProblems = (file: SourcePath, css: ThemeSheet, decl: CssDeclaration): void => {
		const property = decl.property.text;
		const shorthand = ANIMATION_SHORTHANDS.includes(property);
		if (!shorthand && !ANIMATION_NAME_PROPERTIES.includes(property)) return;
		const tokens = decl.value.tokens;
		if (globalKeywordOf(tokens) !== null) return;
		const indirect = (): SceneCssKeyframesIndirect =>
			new SceneCssKeyframesIndirect(scene, file, decl.line, decl.property, CssText.of(decl.value.text));
		const isName = (token: CssToken): boolean => {
			if (token instanceof CssString) return true;
			if (!(token instanceof CssWord)) return false;
			const lower = token.text.toLowerCase();
			if (!shorthand) return lower !== 'none';
			return !(ANIMATION_KEYWORDS.includes(lower) || TIME.test(token.text) || NUMERIC.test(token.text));
		};
		const nameText = (token: CssToken): string => (token instanceof CssString || token instanceof CssWord ? token.text : '');
		const direct = tokens.filter(isName).map(nameText);
		// animation-name 의 값은 이름뿐이라 var() 가 있으면 이름을 넘긴 것이다
		if (!shorthand && tokens.some((token) => token instanceof CssVar)) {
			problems.push(indirect());
			return;
		}
		// animation 은 --scene-* 를 펼쳐, 바로 적지 않은 이름이 var() 를 거쳐 오는지 본다. 계약의 값(길이, 곡선)은 테마가 정한다
		const alternatives = expand(tokens, []);
		const throughVar =
			alternatives === null ||
			alternatives.some((alternative) =>
				alternative.some(
					(token) =>
						(token instanceof CssVar && token.name.text.startsWith(SCENE_VAR_PREFIX)) || (isName(token) && !direct.includes(nameText(token)))
				)
			);
		if (throughVar) problems.push(indirect());
		const declared = css.keyframes.map((rule) => rule.name.text);
		for (const name of [...new Set(direct)].filter((name) => !declared.includes(name))) {
			problems.push(new SceneCssKeyframesForeign(scene, file, decl.line, decl.property, CssText.of(name)));
		}
	};

	// ---------- 장면 밖 선택자, 전역 @keyframes, @font-face ----------

	/** 원문의 선택자 어딘가에 :global 이 있다 */
	const mentionsGlobal = (selector: ComplexSelector): boolean =>
		selector.compounds.some((compound) =>
			compound.parts.some(
				(part) =>
					((part instanceof PseudoPart || part instanceof FunctionalPseudoPart) && part.name === GLOBAL_PSEUDO) ||
					(part instanceof FunctionalPseudoPart && part.selectors.some(mentionsGlobal))
			)
		);
	/**
	 * Svelte 가 낸 CSS 에서 장면 밖에 닿을 수 있는 선택자를 찾는다. Svelte 가 범위를 붙이지 않은 요소는 장면 밖일 수 있다고 본다.
	 * 원문은 메시지를 가르는 데만 본다(:global 을 썼는지)
	 */
	const outsideProblems = (sheet: SvelteStyleSheet, css: ThemeSheet): void => {
		const file = sheet.file;
		if (sheet.compiled instanceof StyleInScript) {
			problems.push(new SceneCssStyleInScript(scene, file, sheet.compiled.line));
			return;
		}
		const compiled = sheet.compiled.read;
		// 원문을 읽지 못했으면 그 까닭을 이미 알렸다
		if (css.unreadable.length > 0) return;
		if (compiled instanceof ThemeCssUnreadable) {
			problems.push(new SceneCssUnreadable(scene, file, compiled.line, compiled.detail));
			return;
		}
		for (const part of compiled.unreadable) problems.push(new SceneCssUnreadable(scene, file, part.line, part.detail));
		const scope = sheet.compiled.scope.name;
		// 범위를 받지 않은 @keyframes 이름. 원문의 -global- 이름(맨 위와 at 규칙 안)은 아래에서 적힌 이름으로 알리므로 한 번만 센다
		const writtenGlobal = css.keyframes
			.map((rule) => rule.name.text)
			.filter((name) => name.startsWith(GLOBAL_KEYFRAMES_PREFIX))
			.map((name) => name.slice(GLOBAL_KEYFRAMES_PREFIX.length));
		for (const keyframes of sheet.compiled.keyframes.filter((rule) => !rule.name.text.startsWith(`${scope}-`))) {
			const written = writtenGlobal.indexOf(keyframes.name.text);
			if (written !== -1) {
				writtenGlobal.splice(written, 1);
				continue;
			}
			problems.push(new SceneCssGlobalKeyframes(scene, file, keyframes.line, keyframes.name));
		}
		/**
		 * 선택자의 복합 선택자마다 확실히 장면 안쪽인지. 장면 밖에 닿을 수 있는 자리가 있으면 null 이다. 왼쪽부터 매긴다.
		 * - 앞 요소가 장면 요소이고 자손·자식으로 닿거나, 확실히 안쪽인 요소에서 형제로 닿으면 확실히 안쪽이다.
		 * - 그 밖의 자리(맨 앞, 장면 맨 위 요소일 수 있는 요소의 형제)에는 범위가 붙어야 하고, 붙었으면 장면 맨 위 요소일 수 있다.
		 *   범위가 붙었다는 것은 범위 클래스가 그 복합 선택자에 바로 있거나(.s, :where(.s)), :is()·:where() 의 인자가 모두 장면 안이라는
		 *   것이다. 그 인자가 모두 확실히 안쪽이면 그 자리도 확실히 안쪽이다(:is(.root.s p, .root.s > q) + i).
		 * 의사 클래스의 인자 안에서 장면 밖 요소를 조건으로 부르는 것(.root.s:has(+ p))은 스타일이 장면 요소에만 닿으므로 보지 않는다.
		 */
		const depthsOf = (selector: ComplexSelector): boolean[] | null => {
			const depths: boolean[] = [];
			for (const [index, compound] of selector.compounds.entries()) {
				const before = depths.at(-1);
				const combinator = selector.combinators[index - 1]?.symbol.trim() ?? '';
				const reached =
					before !== undefined &&
					(DOWNWARD_COMBINATORS.includes(combinator) || (before && SIBLING_COMBINATORS.includes(combinator)));
				const wrapped = compound.parts.flatMap((part) =>
					part instanceof FunctionalPseudoPart && WRAPPERS.includes(part.name) && part.selectors.length > 0
						? [part.selectors.map(depthsOf)]
						: []
				);
				if (reached || wrapped.some((args) => args.every((inner) => inner?.at(-1) === true))) {
					depths.push(true);
					continue;
				}
				const scoped =
					compound.parts.some((part) => part instanceof ClassPart && part.name === scope) ||
					wrapped.some((args) => args.every((inner) => inner !== null));
				if (!scoped) return null;
				depths.push(false);
			}
			return depths;
		};
		const shown = (selector: ComplexSelector): CssText =>
			CssText.of(selector.text.replaceAll(`:where(.${scope})`, '').replaceAll(`.${scope}`, ''));
		const reported = new Set<string>();
		for (const rule of compiled.styleRules) {
			// 낸 CSS 는 원문을 제자리에서 고친 것이라 같은 줄의 원문 규칙이 그 규칙이다
			const written = css.styleRules.filter((source) => source.line.number === rule.line.number);
			const usesGlobal = written.some((source) => source.selectors.some(mentionsGlobal));
			for (const selector of rule.selectors.filter((selector) => depthsOf(selector) === null)) {
				const key = `${rule.line.number}\n${selector.text}`;
				if (reported.has(key)) continue;
				reported.add(key);
				problems.push(
					usesGlobal
						? new SceneCssGlobalOutside(scene, file, rule.line, shown(selector))
						: new SceneCssSelectorOutside(scene, file, rule.line, shown(selector))
				);
			}
		}
	};

	/**
	 * .css 파일에는 범위가 붙지 않는다. 선택자의 첫 복합 선택자에 클래스가 없으면(형·*·id·속성·의사 클래스만, :root, :host)
	 * 장면 밖의 요소를 고를 수 있다. 클래스 이름이 다른 장면과 겹치는 것은 가리지 못한다
	 */
	const plainSelectorProblems = (file: SourcePath, css: ThemeSheet): void => {
		const isIcssRule = (selector: ComplexSelector): boolean => {
			const [only, ...rest] = selector.compounds;
			const [part, ...others] = only?.parts ?? [];
			return rest.length === 0 && others.length === 0
				&& (part instanceof PseudoPart || part instanceof FunctionalPseudoPart) && ICSS_PSEUDOS.includes(part.name);
		};
		const reported = new Set<string>();
		for (const rule of css.styleRules) {
			for (const selector of rule.selectors) {
				if (selector.compounds[0]?.parts.some((part) => part instanceof ClassPart) === true) continue;
				if (isIcssRule(selector)) continue;
				const key = `${rule.line.number}\n${selector.text}`;
				if (reported.has(key)) continue;
				reported.add(key);
				problems.push(new SceneCssSelectorOutside(scene, file, rule.line, CssText.of(selector.text.trim())));
			}
		}
	};

	for (const sheet of sheets) {
		const file = sheet.file;
		if (sheet instanceof SvelteStyleSheet) for (const line of sheet.markupStyles) problems.push(new SceneCssMarkupStyle(scene, file, line));
		if (sheet.read instanceof ThemeCssUnreadable) {
			problems.push(new SceneCssUnreadable(scene, file, sheet.read.line, sheet.read.detail));
			continue;
		}
		const css = sheet.read;
		for (const part of css.unreadable) problems.push(new SceneCssUnreadable(scene, file, part.line, part.detail));
		if (sheet instanceof SvelteStyleSheet) outsideProblems(sheet, css);
		else plainSelectorProblems(file, css);
		// 전역 @keyframes 는 낸 CSS 에서 앞머리가 지워지므로 원문에서 본다
		for (const rule of css.keyframes.filter((rule) => rule.name.text.startsWith(GLOBAL_KEYFRAMES_PREFIX))) {
			problems.push(new SceneCssGlobalKeyframes(scene, file, rule.line, rule.name));
		}
		for (const face of css.fontFaces) problems.push(new SceneFontFace(scene, file, face.line));
		for (const nested of css.nestedResources.filter((rule) => rule.name.text === 'font-face')) {
			problems.push(new SceneFontFace(scene, file, nested.line));
		}
		for (const registration of sheet.properties) {
			if (!registration.name.text.startsWith(SCENE_VAR_PREFIX)) {
				problems.push(new SceneCssPropertyForeign(scene, file, registration.line, registration.name));
				continue;
			}
			const initial = registration.initialValue;
			if (initial === null) continue;
			const decl = new CssDeclaration(registration.name, initial.value, initial.priority, initial.line);
			varProblems(file, decl);
			unitProblems(file, decl);
		}
		for (const rule of css.otherAtRules.filter((rule) => !ALLOWED_AT_RULES.includes(rule.name.text))) {
			problems.push(new SceneCssAtRule(scene, file, rule.line, rule.name));
		}
		for (const decl of styleDeclarations(css)) {
			varProblems(file, decl);
			unitProblems(file, decl);
			fontProblems(file, decl);
			keyframesProblems(file, css, decl);
		}
		for (const decl of css.fontFaces.flatMap((face) => face.declarations)) {
			varProblems(file, decl);
			unitProblems(file, decl);
		}
	}
	return problems;
}

// 장면 CSS 검사(허브 화면 계획 10절 '장면 CSS'). 한 장면의 Svelte <style> 과 .css 파일을 읽은 꼴을 받아 문제를 모두 돌려준다.
// 빈 차례면 통과다. 장면은 테마 값을 계약 이름(THEME_CONTRACT)으로 부르고, 제 예외 값은 스스로 선언한 --scene-* 로 둔다.
// 글꼴은 테마가 싣는 가족(계약의 글꼴 변수)과 일반 가족만, 움직임 이름은 그 파일의 @keyframes 를 바로 적은 것만 쓴다.
// 테마 정적 검사의 읽기(theme-css.server.ts)와 값 도움 함수(theme-value.decide.ts)를 그대로 쓴다. 테마 검사의 판정은 바꾸지 않는다.
import type { SceneName, SourcePath } from './generation.values.ts';
import {
	SceneCssFontForeign,
	SceneCssFontUnresolved,
	SceneCssGlobalKeyframes,
	SceneCssGlobalOutside,
	SceneCssKeyframesForeign,
	SceneCssKeyframesIndirect,
	SceneCssSystemFont,
	SceneCssUnreadable,
	SceneCssVarUnknown,
	SceneFontFace,
	SceneRelativeUnit,
	SvelteStyleSheet,
	type SceneCssProblem,
	type SceneStyleSheet
} from './scene-css.model.ts';
import { ThemeCssUnreadable, type CssDeclaration, type ThemeSheet } from './theme-css.model.ts';
import {
	AttributePart,
	ClassPart,
	CssFunction,
	CssString,
	CssText,
	CssVar,
	CssWord,
	FunctionalPseudoPart,
	IdPart,
	PseudoPart,
	TypePart,
	type ComplexSelector,
	type CompoundSelector,
	type CssToken,
	type PropertyName,
	type SimplePart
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

/** Svelte 가 범위를 붙이지 않는 선택자 조각과, 문서 전역 @keyframes 의 앞머리 */
const GLOBAL_PSEUDO = ':global';
const GLOBAL_KEYFRAMES_PREFIX = '-global-';
/** Svelte 가 범위를 붙이지 않는 의사 클래스. 문서의 뿌리와 그림자 뿌리의 주인을 고른다 */
const DOCUMENT_PSEUDOS = [':root', ':host', ':host-context'];
const SIBLING_COMBINATORS = ['+', '~'];
const PARENT_WRAPPERS = [':is', ':where'];
const HAS_PSEUDO = ':has';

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
	const sceneDeclarations = readSheets
		.flatMap((css) => styleDeclarations(css))
		.filter((decl) => decl.property.text.startsWith(SCENE_VAR_PREFIX));
	// style: 지시자의 값은 식이라 풀 수 없다. 이름만 선언된 것으로 센다
	const directiveVars = sheets
		.flatMap((sheet) => (sheet instanceof SvelteStyleSheet ? sheet.styleVars : []))
		.map((name) => name.text)
		.filter((name) => name.startsWith(SCENE_VAR_PREFIX));
	const declaredSceneVars = new Set([...sceneDeclarations.map((decl) => decl.property.text), ...directiveVars]);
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

	// ---------- :global, @font-face ----------

	const isGlobalPart = (part: SimplePart): boolean =>
		(part instanceof PseudoPart || part instanceof FunctionalPseudoPart) && part.name === GLOBAL_PSEUDO;
	/** :global 이거나, 인자의 선택자 어딘가에 :global 을 둔 함수형 의사 클래스(:where(:global(*))) */
	const reachesGlobal = (part: SimplePart): boolean =>
		isGlobalPart(part) ||
		(part instanceof FunctionalPseudoPart && part.selectors.some((inner) => inner.compounds.some((c) => c.parts.some(reachesGlobal))));
	/** 요소를 고르는 조각(클래스, id, 형, 속성). 이것이 있는 복합 선택자에는 Svelte 가 범위를 붙인다(div:global(.on)) */
	const isScopingPart = (part: SimplePart): boolean =>
		part instanceof ClassPart || part instanceof IdPart || part instanceof TypePart || part instanceof AttributePart;
	/** Svelte 가 범위를 붙이지 않는 조각. 이것이 있는 복합 선택자는 문서의 것을 고른다(:root *, :host p) */
	const isDocumentPart = (part: SimplePart): boolean =>
		(part instanceof PseudoPart || part instanceof FunctionalPseudoPart) && DOCUMENT_PSEUDOS.includes(part.name);
	/**
	 * Svelte 가 범위를 붙이지 않는 복합 선택자. :global 이 닿고 요소를 고르는 조각이 없거나(:global(body):hover),
	 * :root·:host 가 있다. 그 밖의 복합 선택자에는 의사 클래스뿐이어도 범위가 붙는다(:hover 는 .svelte-…:hover)
	 */
	const isUnscoped = (compound: CompoundSelector): boolean =>
		compound.parts.some(isDocumentPart) || (compound.parts.some(reachesGlobal) && !compound.parts.some(isScopingPart));
	const isBareGlobal = (part: SimplePart): boolean => part instanceof PseudoPart && part.name === GLOBAL_PSEUDO;
	/** 인자의 선택자 어딘가에 괄호 없는 :global 을 둔 함수형 의사 클래스. 중첩을 펼친 :is(.root :global) 이 이것이다 */
	const holdsBareGlobal = (part: SimplePart): part is FunctionalPseudoPart =>
		part instanceof FunctionalPseudoPart &&
		part.name !== GLOBAL_PSEUDO &&
		part.selectors.some((inner) => inner.compounds.some((c) => c.parts.some((p) => isBareGlobal(p) || holdsBareGlobal(p))));
	/**
	 * 괄호 없는 :global 블록의 바깥 선택자(&)를 인자에 둔 :is()·:where()(:is(.root :global), :is(:is(.root :global) p)). 이것이
	 * 고르는 요소는 인자들이 고르는 요소이므로 인자마다 같은 자리 매김을 한다. :not(&) 은 & 아닌 요소를 고르므로 여기에 들지 않는다
	 */
	const isParentWrapper = (part: SimplePart): part is FunctionalPseudoPart =>
		part instanceof FunctionalPseudoPart && PARENT_WRAPPERS.includes(part.name) && holdsBareGlobal(part);
	/** 두 결합자 가운데 장면 밖으로 더 넓게 닿는 쪽. 형제(+, ~)가 있으면 그것이고, 맨 앞(null)이면 맨 앞이다 */
	const wider = (first: string | null, second: string | null): string | null => {
		if (first === null || second === null) return null;
		return SIBLING_COMBINATORS.includes(first) ? first : second;
	};
	/**
	 * Svelte 가 내는 꼴의 차례. element 는 범위가 붙어 장면 요소를 고르는 복합 선택자이고, 범위 없이 문서의 요소를 고를 수 있는
	 * 자리는 null 이다. combinator 는 앞과 잇는 결합자이고,
	 * 맨 앞은 null 이다. Svelte 는 :global 을 이렇게 편다.
	 * - :global(.x + div) 안의 결합자는 바깥 선택자로 펴진다(.root.x + div). 한 복합 선택자의 :global() 이 여럿이면 모두 펴진다
	 *   (.root:global(.a):global(.x + div) 는 .root.a.x + div). 안의 둘째부터의 복합 선택자를 범위 없는 것으로 그 자리에 잇는다.
	 * - :global(+ p) 처럼 인자 첫머리에 결합자가 있으면 그것이 바깥 결합자를 대신한다(.root :global(+ p) 는 .root + p).
	 *   둘 가운데 넓은 쪽으로 본다.
	 * - 맨 :global(블록 꼴, :global.x)은 앞의 결합자와 함께 지워지고, 뒤의 복합 선택자는 모두 범위가 없다
	 *   (.root :global ~ p 는 .root ~ p). 지운 결합자와 뒤의 결합자 가운데 넓은 쪽으로 잇는다. 맨 앞이면 그 자신이 범위 없는 자리다
	 * - 괄호 없는 :global 블록 안의 규칙은 & 밖의 요소가 모두 범위가 없다(.root :global { body & + p } 는 body .root + p).
	 *   & 가 맨 앞이 아니면 펼친 선택자에서 바깥 선택자가 :is() 안으로 들어가므로(body :is(.root :global) + p), 그 블록 안의
	 *   선택자(inherited 가 global 이거나 그런 :is() 를 둔 것)는 그런 :is()·:where() 가 든 복합 선택자만 element 로 두고
	 *   나머지를 모두 범위 없는 자리로 본다. 괄호 없는 :global 을 바로 둔 선택자는 블록의 바깥 선택자이므로 여느 규칙으로 본다
	 */
	/**
	 * Svelte 가 내는 꼴의 한 자리. source 와 blockSource 는 그 자리의 원래 복합 선택자다(펼친 :global() 의 꼬리는 둘 다 null).
	 * 범위 안이면 source 에, 괄호 없는 :global 블록 안이면 blockSource 에 둔다
	 */
	type SelectorStep = {
		element: CompoundSelector | null;
		source: CompoundSelector | null;
		blockSource: CompoundSelector | null;
		combinator: string | null;
	};
	const stepsOf = (
		selector: ComplexSelector,
		inherited: 'global' | null
	): SelectorStep[] => {
		const steps: SelectorStep[] = [];
		let carried: { combinator: string | null } | null = null;
		const outerOfBlock = selector.compounds.some((compound) => compound.parts.some(isBareGlobal));
		const inBlock = inherited !== null || selector.compounds.some((compound) => compound.parts.some(holdsBareGlobal));
		let rest: 'global' | null = inBlock && !outerOfBlock ? 'global' : null;
		const sceneAt = (compound: CompoundSelector): boolean =>
			compound.parts.some(holdsBareGlobal)
				? compound.parts.some(isParentWrapper) && !compound.parts.some(isDocumentPart)
				: rest === null && !isUnscoped(compound);
		selector.compounds.forEach((compound, index) => {
			const own = index === 0 ? null : (selector.combinators[index - 1]?.symbol.trim() ?? '');
			let combinator = carried === null ? own : wider(carried.combinator, own);
			carried = null;
			if (compound.parts.some(isBareGlobal) && steps.length > 0) {
				carried = { combinator };
				rest = 'global';
				return;
			}
			if (compound.parts.some(isBareGlobal)) rest = 'global';
			const inners = compound.parts.flatMap((part) =>
				part instanceof FunctionalPseudoPart && part.name === GLOBAL_PSEUDO ? part.selectors.slice(0, 1) : []
			);
			for (const inner of inners) {
				const [head] = inner.compounds;
				const lead = inner.combinators[0]?.symbol.trim();
				if (head !== undefined && head.parts.length === 0 && lead !== undefined) combinator = wider(combinator, lead);
			}
			steps.push({
				element: sceneAt(compound) ? compound : null,
				source: rest === null ? compound : null,
				blockSource: rest === null ? null : compound,
				combinator
			});
			for (const inner of inners) {
				inner.compounds.slice(1).forEach((_, at) => {
					steps.push({ element: null, source: null, blockSource: null, combinator: inner.combinators[at]?.symbol.trim() ?? '' });
				});
			}
		});
		return steps;
	};
	/**
	 * 장면 밖에 닿는 선택자. 왼쪽부터 Svelte 가 내는 복합 선택자마다 자리를 매긴다.
	 * - 범위가 붙은 것은 장면의 요소다. 앞 요소가 장면 안이고 자손(빈칸)·자식(>)으로 닿거나, 확실히 안쪽인 요소에서 형제(+, ~)로 닿으면
	 *   확실히 안쪽(deep)이다. 그 밖에는 장면 맨 위 요소일 수 있다(top).
	 * - 범위가 붙지 않은 것은 장면 요소에서 자손·자식으로 닿거나 확실히 안쪽인 요소에서 형제로 닿을 때만 장면 안(deep)이다.
	 *   맨 앞이거나, 맨 위일 수 있는 요소의 형제이거나, 장면 밖 요소에서 닿으면 장면 밖이다.
	 * 장면 밖인 자리가 하나라도 있으면 걸린다. 장면 밖 요소 아래의 장면 요소를 고르는 것(:global(.ph-theme) .w)도 장면 뿌리 밖의
	 * :global 이므로 걸린다.
	 * & 를 인자에 둔 :is()·:where() 가 든 복합 선택자의 자리는 인자마다 매긴 자리다(:is(& p) 는 확실히 안쪽, :is(&) 는 맨 위일 수 있음).
	 * 인자 하나라도 장면 밖에 닿으면(:is(& + p), :is(& p, q)) 걸리고, 하나라도 맨 위일 수 있으면 맨 위일 수 있다. 다만 앞 요소에서
	 * 확실히 안쪽으로 닿는 자리는 무엇을 고르든 장면 안이므로 그 자리 자신은 확실히 안쪽이다(:is(&) :is(&) + p, :is(&) :is(& p, q)).
	 * 어느 자리든 의사 클래스(:global() 밖의 :is(), :where(), :not() 들)의 인자 안에서 마지막 복합 선택자 앞에 적은
	 * 요소(조상·형제)는 따로 매겨, 장면 밖이면 걸린다(:is(&) :is(body &), :is(&) :not(:is(body &)), .root :is(:global(body) p)).
	 * 인자의 마지막 복합 선택자는 그 자리 자신이라 앞 요소가 묶으므로 자리를 보지 않지만, 그 안의 의사 클래스는 거듭 본다.
	 * :has() 의 인자는 그 자리(앵커)에서 닿는 상대 선택자라, 앵커의 자리에서 이어 인자 전체를 매긴다. 첫머리 결합자가 없으면
	 * 자손이다(.root:has(:global(p) span), .root:has(> :global(p)) 는 통과, .root:has(+ :global(p)) 는 맨 위일 수 있는 앵커의
	 * 형제라 걸린다).
	 * 인자는 그 자리와 같은 범위로 읽는다. 범위 안이면 Svelte 가 인자에도 범위를 붙이고(.root :is(.a p) 는 통과),
	 * 괄호 없는 :global 블록 안이거나 & 를 둔 인자면 범위가 없다(:is(&) :is(body p) 는 걸린다)
	 */
	const outsideWithin = (
		compound: CompoundSelector | null,
		inherited: 'global' | null,
		anchor: 'top' | 'deep'
	): boolean =>
		(compound?.parts ?? []).some(
			(part) =>
				part instanceof FunctionalPseudoPart &&
				part.name !== GLOBAL_PSEUDO &&
				part.selectors.some((argument) => {
					const steps = stepsOf(argument, inherited ?? (holdsBareGlobal(part) ? 'global' : null));
					if (part.name === HAS_PSEUDO) {
						const [head] = argument.compounds;
						const relative =
							head !== undefined && head.parts.length === 0
								? steps.slice(1)
								: steps.map((step, index) => (index === 0 ? { ...step, combinator: '' } : step));
						return placeOfSteps(relative, anchor) === 'outside';
					}
					const last = steps.at(-1);
					return (
						placeOfSteps(steps.slice(0, -1), null) === 'outside' ||
						outsideWithin(last?.source ?? null, null, anchor) ||
						outsideWithin(last?.blockSource ?? null, 'global', anchor)
					);
				})
		);
	const placeOfSteps = (steps: readonly SelectorStep[], seed: 'top' | 'deep' | null): 'top' | 'deep' | 'outside' => {
		let place: 'top' | 'deep' | null = seed;
		for (const step of steps) {
			const downward = step.combinator === '' || step.combinator === '>';
			const inside: boolean = place === 'top' || place === 'deep';
			const deep: boolean = (inside && downward) || place === 'deep';
			let here: 'top' | 'deep' = 'deep';
			if (!deep) {
				if (step.element === null) return 'outside';
				const wrapped = step.element.parts
					.filter(isParentWrapper)
					.flatMap((part) => part.selectors.map((argument) => placeOfSteps(stepsOf(argument, 'global'), null)));
				if (wrapped.includes('outside')) return 'outside';
				here = wrapped.length > 0 && !wrapped.includes('top') ? 'deep' : 'top';
			}
			if (outsideWithin(step.source, null, here) || outsideWithin(step.blockSource, 'global', here)) return 'outside';
			place = here;
		}
		return place ?? 'top';
	};
	const escapesRoot = (selector: ComplexSelector): boolean => placeOfSteps(stepsOf(selector, null), null) === 'outside';
	const globalProblems = (file: SourcePath, css: ThemeSheet): void => {
		const reported = new Set<string>();
		for (const rule of css.styleRules) {
			for (const selector of rule.selectors.filter(escapesRoot)) {
				const key = `${rule.line.number}\n${selector.text}`;
				if (reported.has(key)) continue;
				reported.add(key);
				problems.push(new SceneCssGlobalOutside(scene, file, rule.line, CssText.of(selector.text)));
			}
		}
		for (const rule of css.keyframes.filter((rule) => rule.name.text.startsWith(GLOBAL_KEYFRAMES_PREFIX))) {
			problems.push(new SceneCssGlobalKeyframes(scene, file, rule.line, rule.name));
		}
	};

	for (const sheet of sheets) {
		const file = sheet.file;
		if (sheet.read instanceof ThemeCssUnreadable) {
			problems.push(new SceneCssUnreadable(scene, file, sheet.read.line, sheet.read.detail));
			continue;
		}
		const css = sheet.read;
		for (const part of css.unreadable) problems.push(new SceneCssUnreadable(scene, file, part.line, part.detail));
		// .css 파일은 범위가 붙지 않으므로 :global 을 따로 보지 않는다
		if (sheet instanceof SvelteStyleSheet) globalProblems(file, css);
		for (const face of css.fontFaces) problems.push(new SceneFontFace(scene, file, face.line));
		for (const nested of css.nestedResources.filter((rule) => rule.name.text === 'font-face')) {
			problems.push(new SceneFontFace(scene, file, nested.line));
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

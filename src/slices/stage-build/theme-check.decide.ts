// 테마 정적 검사(허브 화면 계획 4.2절). 읽은 테마 CSS 한 벌을 받아 「이 테마를 무대에 걸어도 되는가」의 문제를 모두 돌려준다.
// 빈 차례면 걸어도 된다. 선택자는 theme-selector.decide.ts, 값이 부르는 자원은 theme-value.decide.ts 가 본다.
import type { ThemeName } from './generation.values.ts';
import {
	ThemeAtRuleConditional,
	ThemeAtRuleForbidden,
	ThemeAtRuleNested,
	ThemeContractMissing,
	ThemeFontFaceDuplicate,
	ThemeFontFaceName,
	ThemeGlobalKeyword,
	ThemeKeyframesName,
	ThemeOuterValueFunction,
	ThemeRootAll,
	ThemeRootTypeEmpty,
	ThemeRootTypeInherited,
	ThemeRootTypeMissing,
	ThemeRootTypeUnresolved,
	ThemeSceneVar,
	ThemeSelectorEscapes,
	ThemeUnreadable,
	ThemeVarCycle,
	ThemeVarOutsideRoot,
	ThemeVarUndeclared,
	TooManyAlternatives,
	type ThemeProblem
} from './theme-check.model.ts';
import { ThemeCssUnreadable, type CssDeclaration, type StyleRule, type ThemeCssRead, type ThemeSheet } from './theme-css.model.ts';
import { AtRuleName, type CssLine, CssText, CssWord, Important, PropertyName, type CssToken } from './theme-css.values.ts';
import { selectorFaults } from './theme-selector.decide.ts';
import {
	animationNameProblems,
	fontFaceFamilies,
	fontFaceKey,
	fontFamilyProblems,
	functionsIn,
	globalKeywordOf,
	styleDeclarations,
	urlProblems,
	valueAlternatives,
	varsIn
} from './theme-value.decide.ts';

/** 테마가 선언하지 않는 장면 변수의 앞머리 */
const SCENE_VAR_PREFIX = '--scene-';
/** 부모의 값을 읽는 함수(inherit()), 요소의 사용자 정의 속성을 묻는 함수(if() 의 style()) */
const OUTER_VALUE_FUNCTIONS = ['inherit', 'style'];

/** 테마 뿌리 선택자 그 자체인 선택자가 있는 규칙 */
const rootRules = (sheet: ThemeSheet, theme: ThemeName): StyleRule[] =>
	sheet.styleRules.filter((rule) => rule.selectors.some((selector) => selector.isThemeRoot(theme)));

/** 조건 없이 뿌리에 걸리는 규칙 */
const unconditionalRootRules = (sheet: ThemeSheet, theme: ThemeName): StyleRule[] =>
	rootRules(sheet, theme).filter((rule) => rule.conditions.length === 0);

/** 모든 선언(@font-face 서술자 포함) */
const allDeclarations = (sheet: ThemeSheet): CssDeclaration[] => [
	...styleDeclarations(sheet),
	...sheet.fontFaces.flatMap((face) => face.declarations)
];

/** 뿌리에서 조건 없이 선언한 사용자 정의 속성의 이름 */
export const rootDeclaredNames = (sheet: ThemeSheet, theme: ThemeName): PropertyName[] => {
	const names = unconditionalRootRules(sheet, theme)
		.flatMap((rule) => rule.declarations)
		.map((decl) => decl.property.text)
		.filter((name) => name.startsWith('--'));
	return [...new Set(names)].map((name) => PropertyName.of(name));
};

// ---------- 선택자, at 규칙, 선언 자리 ----------

const selectorProblems = (sheet: ThemeSheet, theme: ThemeName): ThemeProblem[] => {
	const problems: ThemeProblem[] = [];
	// 중첩 규칙 사이에 끼인 선언은 같은 선택자로 규칙이 갈리므로, 같은 줄의 같은 선택자는 한 번만 싣는다
	const reported = new Set<string>();
	for (const rule of sheet.styleRules) {
		for (const selector of rule.selectors) {
			const key = `${rule.line.number}\n${selector.text}`;
			if (reported.has(key)) continue;
			reported.add(key);
			const faults = selectorFaults(selector, theme);
			if (faults.length > 0) problems.push(new ThemeSelectorEscapes(theme, rule.line, CssText.of(selector.text), faults));
		}
	}
	return problems;
};

/**
 * 둘 수 있는 at 규칙은 @font-face·@keyframes·@media·@supports 다. @font-face·@keyframes 는 맨 위에만 둔다. 조건 블록 안에는 선택자
 * 규칙만 둔다(허브 화면 계획 4.2절). 플레이어는 테마 CSS 의 맨 위에 있는 @font-face 만 읽어 그 글꼴을 기다린다.
 */
const atRuleProblems = (sheet: ThemeSheet, theme: ThemeName): ThemeProblem[] => [
	...sheet.otherAtRules.map((rule) => new ThemeAtRuleForbidden(theme, rule.line, rule.name)),
	...sheet.nestedResources.map((rule) => new ThemeAtRuleNested(theme, rule.line, rule.name)),
	...sheet.fontFaces
		.filter((face) => face.conditions.length > 0)
		.map((face) => new ThemeAtRuleConditional(theme, face.line, AtRuleName.of('font-face'))),
	...sheet.keyframes
		.filter((rule) => rule.conditions.length > 0)
		.map((rule) => new ThemeAtRuleConditional(theme, rule.line, AtRuleName.of('keyframes')))
];

/** 사용자 정의 속성은 뿌리 선택자 그 자체인 규칙에서만 선언한다(@media·@supports 안의 뿌리 규칙은 된다) */
const varPlaceProblems = (sheet: ThemeSheet, theme: ThemeName): ThemeProblem[] => {
	const outside = [
		...sheet.styleRules
			.filter((rule) => rule.selectors.some((selector) => !selector.isThemeRoot(theme)))
			.flatMap((rule) => rule.declarations),
		...sheet.keyframes.flatMap((rule) => rule.declarations),
		...sheet.fontFaces.flatMap((face) => face.declarations)
	];
	return outside
		.filter((decl) => decl.property.text.startsWith('--'))
		.map((decl) => new ThemeVarOutsideRoot(theme, decl.line, decl.property));
};

// ---------- 변수 ----------

/** var() 가 부르는 이름은 뿌리에서 조건 없이 선언한 것이어야 하고, 사용자 정의 속성끼리 돌아서 부르지 않는다 */
const varProblems = (sheet: ThemeSheet, theme: ThemeName, rootDeclared: readonly PropertyName[]): ThemeProblem[] => {
	const problems: ThemeProblem[] = [];
	const declared = new Set(rootDeclared.map((name) => name.text));
	for (const decl of allDeclarations(sheet)) {
		const called = [...new Set(varsIn(decl.value.tokens).map((ref) => ref.name.text))];
		for (const name of called.filter((name) => !declared.has(name))) {
			problems.push(new ThemeVarUndeclared(theme, decl.line, decl.property, PropertyName.of(name)));
		}
		const outer = [...new Set(functionsIn(decl.value.tokens).map((fn) => fn.name))].filter((name) => OUTER_VALUE_FUNCTIONS.includes(name));
		for (const name of outer) problems.push(new ThemeOuterValueFunction(theme, decl.line, decl.property, CssText.of(`${name}()`)));
	}
	return [...problems, ...cycleProblems(sheet, theme)];
};

/**
 * 뿌리 규칙(조건부 포함)의 사용자 정의 속성끼리 부르는 그래프에서 돌아오는 묶음을 찾는다(Tarjan).
 * 두 개 이상이 돌거나 제 자신을 부르면 순환이다. 순환한 속성은 값이 없어져 밖에서 물려받는다.
 */
const cycleProblems = (sheet: ThemeSheet, theme: ThemeName): ThemeProblem[] => {
	const edges = new Map<string, Set<string>>();
	const firstLine = new Map<string, CssDeclaration>();
	for (const decl of rootRules(sheet, theme).flatMap((rule) => rule.declarations)) {
		const name = decl.property.text;
		if (!name.startsWith('--')) continue;
		if (!firstLine.has(name)) firstLine.set(name, decl);
		const targets = edges.get(name) ?? new Set<string>();
		for (const ref of varsIn(decl.value.tokens)) targets.add(ref.name.text);
		edges.set(name, targets);
	}
	const index = new Map<string, number>();
	const low = new Map<string, number>();
	const stack: string[] = [];
	const cycles: string[][] = [];
	const visit = (name: string): void => {
		index.set(name, index.size);
		low.set(name, index.get(name) ?? 0);
		stack.push(name);
		for (const target of edges.get(name) ?? []) {
			if (!edges.has(target)) continue;
			if (!index.has(target)) {
				visit(target);
				low.set(name, Math.min(low.get(name) ?? 0, low.get(target) ?? 0));
			} else if (stack.includes(target)) low.set(name, Math.min(low.get(name) ?? 0, index.get(target) ?? 0));
		}
		if (low.get(name) !== index.get(name)) return;
		const group: string[] = [];
		for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
			group.push(member);
			if (member === name) break;
		}
		if (group.length > 1 || (edges.get(name)?.has(name) ?? false)) cycles.push(group);
	};
	for (const name of edges.keys()) if (!index.has(name)) visit(name);
	return cycles.flatMap((group) => {
		// 이름은 처음 선언한 차례로 적고, 줄은 그 가운데 가장 앞의 선언이다
		const members = [...edges.keys()].filter((name) => group.includes(name));
		const [first] = members.flatMap((name) => firstLine.get(name) ?? []).toSorted((a, b) => a.line.number - b.line.number);
		return first === undefined ? [] : [new ThemeVarCycle(theme, first.line, members.map((name) => PropertyName.of(name)))];
	});
};

/** 사용자 정의 속성의 값 전체나 그 안 var() 의 대체값 전체가 전역 키워드면 밖에서 물려받는다 */
const keywordProblems = (sheet: ThemeSheet, theme: ThemeName): ThemeProblem[] => {
	const problems: ThemeProblem[] = [];
	for (const decl of allDeclarations(sheet).filter((decl) => decl.property.text.startsWith('--'))) {
		const keywords = [
			globalKeywordOf(decl.value.tokens),
			...varsIn(decl.value.tokens).map((ref) => (ref.fallback === null ? null : globalKeywordOf(ref.fallback)))
		].filter((keyword) => keyword !== null);
		const distinct = [...new Set(keywords.map((keyword) => keyword.text))];
		for (const keyword of distinct) problems.push(new ThemeGlobalKeyword(theme, decl.line, decl.property, CssWord.of(keyword)));
	}
	return problems;
};

const sceneVarProblems = (sheet: ThemeSheet, theme: ThemeName): ThemeProblem[] =>
	allDeclarations(sheet)
		.filter((decl) => decl.property.text.startsWith(SCENE_VAR_PREFIX))
		.map((decl) => new ThemeSceneVar(theme, decl.line, decl.property));

// ---------- 자원 이름, 뿌리의 글자, 계약 ----------

/**
 * @font-face 가족 이름(대소문자 무시)과 @keyframes 이름(대소문자 가림)은 <테마 id>__ 로 시작한다. 두 이름은 문서 전역이라
 * 한 문서에 함께 실린 다른 테마의 이름과 겹치지 않아야 한다
 */
const resourceNameProblems = (sheet: ThemeSheet, theme: ThemeName): ThemeProblem[] => {
	const prefix = `${theme.text}__`;
	const problems: ThemeProblem[] = [];
	const faces = new Map<string, CssLine>();
	for (const face of sheet.fontFaces) {
		const families = fontFaceFamilies(face);
		if (families.length === 0) problems.push(new ThemeFontFaceName(theme, face.line, CssText.of('')));
		for (const family of families) {
			if (!family.text.toLowerCase().startsWith(prefix)) problems.push(new ThemeFontFaceName(theme, face.line, family));
		}
		const family = families.at(-1);
		if (family === undefined || face.conditions.length > 0) continue;
		const key = fontFaceKey(face, family).text;
		const first = faces.get(key);
		if (first === undefined) faces.set(key, face.line);
		else problems.push(new ThemeFontFaceDuplicate(theme, face.line, first, family));
	}
	for (const rule of sheet.keyframes) {
		if (!rule.name.text.startsWith(prefix)) problems.push(new ThemeKeyframesName(theme, rule.line, rule.name));
	}
	return problems;
};

/** 뿌리가 정해야 하는 글자 속성과, 그 값을 정하는 속성(font 줄임 속성은 가족과 크기를 함께 정한다) */
const ROOT_TYPE = [
	['font-family', ['font-family', 'font']],
	['font-size', ['font-size', 'font']],
	['color', ['color']]
] as const;

/**
 * 뿌리에 font-family·font-size·color 가 조건 없이 있어야 한다. 같은 속성은 뒤의 선언이, !important 는 앞이어도 이긴다.
 * 이긴 값을 var() 를 풀어 본 후보 가운데 하나라도 전역 키워드(color 는 currentColor 도)거나 비어 있으면 밖에서 물려받으므로 없는 것과
 * 같다. 후보가 너무 많아 볼 수 없어도 걸린다. 조건부 선언도 그 조건에서 이기므로 같이 본다. 뿌리 규칙의 all 은 조건과 차례에
 * 관계없이 건다(세 속성까지 밖의 값으로 되돌린다).
 */
const rootTypeProblems = (sheet: ThemeSheet, theme: ThemeName, rootDeclared: readonly PropertyName[]): ThemeProblem[] => {
	/** 이 선언의 값이 밖에서 물려받는 값이 될 수 있으면 그 문제 */
	const inheritedProblem = (decl: CssDeclaration): ThemeProblem | null => {
		const alternatives = valueAlternatives(decl.value.tokens, sheet, rootDeclared);
		const value = CssText.of(decl.value.text);
		if (alternatives instanceof TooManyAlternatives) return new ThemeRootTypeUnresolved(theme, decl.line, decl.property, value);
		for (const tokens of alternatives) {
			const keyword = globalKeywordOf(tokens) ?? (decl.property.text === 'color' ? currentColorOf(tokens) : null);
			if (keyword !== null) return new ThemeRootTypeInherited(theme, decl.line, decl.property, keyword);
		}
		return alternatives.some((tokens) => tokens.length === 0) ? new ThemeRootTypeEmpty(theme, decl.line, decl.property, value) : null;
	};
	const setters = new Set<string>(ROOT_TYPE.flatMap(([, own]) => own));
	const checked: CssDeclaration[] = [];
	const missing: PropertyName[] = [];
	const unconditional = unconditionalRootRules(sheet, theme).flatMap((rule) => rule.declarations);
	for (const [longhand, own] of ROOT_TYPE) {
		const owners = new Set<string>(own);
		const candidates = unconditional.filter((decl) => owners.has(decl.property.text));
		const important = candidates.filter((decl) => decl.priority instanceof Important);
		const winner = (important.length > 0 ? important : candidates).at(-1);
		// font 하나가 가족과 크기를 함께 정하면 한 번만 본다
		if (winner === undefined) missing.push(PropertyName.of(longhand));
		else if (!checked.includes(winner)) checked.push(winner);
	}
	const rootDeclarations = rootRules(sheet, theme).flatMap((rule) => rule.declarations);
	const conditional = rootRules(sheet, theme)
		.filter((rule) => rule.conditions.length > 0)
		.flatMap((rule) => rule.declarations)
		.filter((decl) => setters.has(decl.property.text));
	for (const decl of conditional) if (!checked.includes(decl)) checked.push(decl);
	return [
		...rootDeclarations
			.filter((decl) => decl.property.text === 'all')
			.map((decl) => new ThemeRootAll(theme, decl.line, CssText.of(decl.value.text))),
		...checked.flatMap((decl) => inheritedProblem(decl) ?? []),
		...missing.map((property) => new ThemeRootTypeMissing(theme, property))
	];
};

/** 값 전체가 currentColor 낱말 하나면 그 낱말(대소문자 무시) */
const currentColorOf = (tokens: readonly CssToken[]): CssWord | null => {
	const [only] = tokens;
	return tokens.length === 1 && only instanceof CssWord && only.text.toLowerCase() === 'currentcolor' ? only : null;
};

/** 계약 이름은 모두 뿌리에서 조건 없이 선언한다. 목록에 없는 이름을 더 선언하는 것은 된다 */
const contractProblems = (theme: ThemeName, contract: readonly PropertyName[], rootDeclared: readonly PropertyName[]): ThemeProblem[] => {
	const declared = new Set(rootDeclared.map((name) => name.text));
	const missing = contract.filter((name) => !declared.has(name.text));
	return missing.length === 0 ? [] : [new ThemeContractMissing(theme, missing)];
};

// ---------- 한 벌 ----------

/**
 * 테마 하나의 문제를 모두 모은다. 첫 문제에서 멈추지 않는다.
 * contract 는 장면이 읽는 계약 이름 목록(scene-kit 의 THEME_CONTRACT)을 배선이 넘긴 것이다.
 * fontVariables 는 그 가운데 글꼴 가족을 담는 변수의 이름이다. 뿌리 규칙(조건부 포함)에 둔 그 선언의 값을 font-family 값처럼 본다.
 * 선언하지 않은 이름은 다루지 않는다(계약에 있으면 theme-contract 가 싣는다). 비면 이 판정을 건너뛴다.
 */
export function themeProblems(
	read: ThemeCssRead,
	theme: ThemeName,
	contract: readonly PropertyName[],
	fontVariables: readonly PropertyName[]
): ThemeProblem[] {
	if (read instanceof ThemeCssUnreadable) return [new ThemeUnreadable(theme, read.line, read.detail)];
	const sheet = read;
	const rootDeclared = rootDeclaredNames(sheet, theme);
	const fontVariableDeclarations = rootRules(sheet, theme)
		.flatMap((rule) => rule.declarations)
		.filter((decl) => fontVariables.some((name) => name.text === decl.property.text));
	return [
		...sheet.unreadable.map((part) => new ThemeUnreadable(theme, part.line, part.detail)),
		...selectorProblems(sheet, theme),
		...atRuleProblems(sheet, theme),
		...varPlaceProblems(sheet, theme),
		...varProblems(sheet, theme, rootDeclared),
		...keywordProblems(sheet, theme),
		...sceneVarProblems(sheet, theme),
		...resourceNameProblems(sheet, theme),
		...fontFamilyProblems(sheet, theme, rootDeclared, fontVariableDeclarations),
		...animationNameProblems(sheet, theme, rootDeclared),
		...rootTypeProblems(sheet, theme, rootDeclared),
		...contractProblems(theme, contract, rootDeclared),
		...urlProblems(sheet, theme)
	];
}

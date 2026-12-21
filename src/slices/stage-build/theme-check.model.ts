// 테마 정적 검사가 찾는 문제(허브 화면 계획 4.2절). 경우마다 클래스이고, JSON 의 rule 이름은 theme-check.wire.ts 가 붙인다.
import type { ThemeName } from './generation.values.ts';
import type { AtRuleName, CssLine, CssText, CssWord, FontFile, KeyframesName, PropertyName } from './theme-css.values.ts';

// ---------- 선택자가 테마 뿌리 밖을 고를 수 있는 까닭 ----------

/** 맨 앞 복합 선택자가 이 테마의 뿌리 선택자 그 자체가 아니다(조상, 다른 테마 id, 덧붙은 조각) */
export class NotFromThemeRoot {
	declare private readonly nominal: void;
	constructor(readonly head: CssText) {}
}

/** 뿌리 바로 뒤의 결합자가 자손·자식이 아니다 */
export class SiblingOfThemeRoot {
	declare private readonly nominal: void;
	constructor(readonly combinator: CssText) {}
}

/** 알지 못하는 결합자(>>> 등) */
export class UnknownCombinator {
	declare private readonly nominal: void;
	constructor(readonly combinator: CssText) {}
}

/** :is()·:where()·:not()·:nth-child(… of S) 의 인자에 결합자가 있다 */
export class CombinatorInArgument {
	declare private readonly nominal: void;
	constructor(readonly pseudo: CssText) {}
}

/** :has()·:host·:host-context()·:root·:scope */
export class ForbiddenPseudo {
	declare private readonly nominal: void;
	constructor(readonly pseudo: CssText) {}
}

/** 선택자를 받을 수 있는데 허용 목록에 없는 함수형 의사 클래스·의사 요소 */
export class UnknownSelectorFunction {
	declare private readonly nominal: void;
	constructor(readonly pseudo: CssText) {}
}

/** 중첩을 편 뒤에도 & 가 남았다 */
export class LeftoverNesting {
	declare private readonly nominal: void;
}

export type SelectorFault =
	| NotFromThemeRoot
	| SiblingOfThemeRoot
	| UnknownCombinator
	| CombinatorInArgument
	| ForbiddenPseudo
	| UnknownSelectorFunction
	| LeftoverNesting;

// ---------- var() 풀이 ----------

/** var() 를 후보로 바꿔 펼친 값의 가짓수가 너무 많다. 하나하나 볼 수 없으므로 걸린다 */
export class TooManyAlternatives {
	declare private readonly nominal: void;
}

// ---------- 문제 ----------

/** theme-syntax. CSS 로 읽지 못했다 */
export class ThemeUnreadable {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly detail: CssText
	) {}
}

/** theme-selector. 펼친 선택자 하나와 그 까닭(하나 이상) */
export class ThemeSelectorEscapes {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly selector: CssText,
		readonly faults: readonly SelectorFault[]
	) {}
}

/** theme-at-rule. 둘 수 없는 at 규칙 */
export class ThemeAtRuleForbidden {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly name: AtRuleName
	) {}
}

/** theme-at-rule. 스타일 규칙 안에 둔 @font-face·@keyframes */
export class ThemeAtRuleNested {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly name: AtRuleName
	) {}
}

/** theme-at-rule. @media·@supports 안에 둔 @font-face·@keyframes. 조건 블록 안에는 선택자 규칙만 둔다 */
export class ThemeAtRuleConditional {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly name: AtRuleName
	) {}
}

/** theme-var-place. 테마 뿌리 선택자 그 자체가 아닌 규칙에서 사용자 정의 속성을 선언한다 */
export class ThemeVarOutsideRoot {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName
	) {}
}

/** theme-var. 뿌리에서 조건 없이 선언하지 않은 이름을 부른다 */
export class ThemeVarUndeclared {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly name: PropertyName
	) {}
}

/** theme-var. 사용자 정의 속성끼리 돌아서 부른다(제 자신 포함) */
export class ThemeVarCycle {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly names: readonly PropertyName[]
	) {}
}

/** theme-var. 부모의 값을 읽는 함수(inherit()), 사용자 정의 속성을 묻는 style() */
export class ThemeOuterValueFunction {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly fn: CssText
	) {}
}

/** theme-keyword. 사용자 정의 속성의 값이나 그 안 var() 의 대체값이 전역 키워드다 */
export class ThemeGlobalKeyword {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly keyword: CssWord
	) {}
}

/** theme-scene-var. --scene-* 를 선언한다 */
export class ThemeSceneVar {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName
	) {}
}

/** theme-resource-name. @font-face 가족 이름에 <테마 id>__ 가 없다 */
export class ThemeFontFaceName {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly family: CssText
	) {}
}

/** theme-font-face-duplicate. 먼저 선언한 규칙과 글꼴 선택 서술자가 같다 */
export class ThemeFontFaceDuplicate {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly first: CssLine,
		readonly family: CssText
	) {}
}

/** theme-resource-name. @keyframes 이름에 <테마 id>__ 가 없다 */
export class ThemeKeyframesName {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly name: KeyframesName
	) {}
}

/** theme-font-family. 이 테마의 @font-face 도 일반 가족도 아닌 가족을 부른다 */
export class ThemeForeignFontFamily {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly family: CssText
	) {}
}

/** theme-font-family. font 줄임 속성에 시스템 글꼴 키워드를 쓴다 */
export class ThemeSystemFont {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly keyword: CssWord
	) {}
}

/** theme-font-family. 값을 풀어 가족을 가려낼 수 없다(var() 후보가 너무 많다, 가족 자리에 함수가 있다) */
export class ThemeFontValueUnresolved {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly value: CssText
	) {}
}

/** theme-animation-name. 이 테마가 선언한 @keyframes 가 아닌 이름을 부른다 */
export class ThemeForeignAnimation {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly name: CssText
	) {}
}

/** theme-animation-name. 값을 풀어 이름을 가려낼 수 없다(var() 후보가 너무 많다) */
export class ThemeAnimationValueUnresolved {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly value: CssText
	) {}
}

/** theme-root-type. 뿌리에 조건 없는 font-family·font-size·color 가운데 하나가 없다 */
export class ThemeRootTypeMissing {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly property: PropertyName
	) {}
}

/** theme-root-type. 뿌리의 font-family·font-size·color(또는 font) 값이나 그 var() 를 푼 후보가 밖에서 물려받는 값이다 */
export class ThemeRootTypeInherited {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly keyword: CssWord
	) {}
}

/** theme-root-type. 뿌리의 글자 속성 값의 var() 를 풀면 빈 값이 되는 후보가 있다. 빈 값은 그 선언을 무효로 만들어 밖에서 물려받는다 */
export class ThemeRootTypeEmpty {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly value: CssText
	) {}
}

/** theme-root-type. 뿌리의 글자 속성 값의 var() 를 푼 후보가 너무 많아 하나하나 볼 수 없다 */
export class ThemeRootTypeUnresolved {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly value: CssText
	) {}
}

/** theme-root-type. 뿌리 규칙에 all 을 두었다. all 은 글자 속성까지 밖의 값으로 되돌린다 */
export class ThemeRootAll {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly value: CssText
	) {}
}

/** theme-contract. 계약 이름 가운데 뿌리에서 조건 없이 선언하지 않은 것 */
export class ThemeContractMissing {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly names: readonly PropertyName[]
	) {}
}

/** theme-url. @font-face 의 src 밖에서 파일을 부른다 */
export class ThemeUrlOutsideFontSrc {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly url: CssText
	) {}
}

/** theme-url. 문자열 인자를 파일로 읽는 함수(image-set()·image()) 안에 var() 를 두었다. 풀린 문자열이 테마가 싣지 않는 파일을 부를 수 있다 */
export class ThemeVarInFileFunction {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly fn: CssText
	) {}
}

/** theme-url. @font-face 의 src 가 테마 폴더 안의 상대 경로가 아니다 */
export class ThemeFontSrcNotRelative {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly line: CssLine,
		readonly source: CssText
	) {}
}

/**
 * theme-font-file. @font-face 의 src 가 부르는 글꼴 파일이 빌드가 찍어 둔 테마 폴더에 없다. CSS 만 보는 검사가 아니라
 * 세대 빌드가 테마 폴더의 파일과 맞춰 볼 때 찾는다
 */
export class ThemeFontFileMissing {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly file: FontFile
	) {}
}

export type ThemeProblem =
	| ThemeUnreadable
	| ThemeSelectorEscapes
	| ThemeAtRuleForbidden
	| ThemeAtRuleNested
	| ThemeAtRuleConditional
	| ThemeVarOutsideRoot
	| ThemeVarUndeclared
	| ThemeVarCycle
	| ThemeOuterValueFunction
	| ThemeGlobalKeyword
	| ThemeSceneVar
	| ThemeFontFaceDuplicate
	| ThemeFontFaceName
	| ThemeKeyframesName
	| ThemeForeignFontFamily
	| ThemeSystemFont
	| ThemeFontValueUnresolved
	| ThemeForeignAnimation
	| ThemeAnimationValueUnresolved
	| ThemeRootTypeMissing
	| ThemeRootTypeInherited
	| ThemeRootTypeEmpty
	| ThemeRootTypeUnresolved
	| ThemeRootAll
	| ThemeContractMissing
	| ThemeUrlOutsideFontSrc
	| ThemeVarInFileFunction
	| ThemeFontSrcNotRelative
	| ThemeFontFileMissing;

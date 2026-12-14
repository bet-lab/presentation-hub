// 테마 CSS 한 벌을 읽은 꼴. 중첩은 펴서, 규칙마다 그 규칙에 걸리는 선택자와 감싼 조건을 함께 담는다.
import type {
	AtRuleName,
	ComplexSelector,
	CssCondition,
	CssLine,
	CssText,
	CssValue,
	KeyframesName,
	Priority,
	PropertyName
} from './theme-css.values.ts';

export class CssDeclaration {
	declare private readonly nominal: void;
	constructor(
		readonly property: PropertyName,
		readonly value: CssValue,
		readonly priority: Priority,
		readonly line: CssLine
	) {}
}

/**
 * 스타일 규칙 하나. 선택자는 중첩을 편 것이다. conditions 가 비었으면 조건 없이 걸린다.
 * 중첩 규칙 사이에 끼인 선언은 따로 규칙이 된다(문서 차례가 곧 이 목록의 차례다).
 * 선택자를 읽지 못했으면 selectors 는 비어 있고, 그 까닭은 ThemeSheet.unreadable 에 있다.
 */
export class StyleRule {
	declare private readonly nominal: void;
	constructor(
		readonly selectors: readonly ComplexSelector[],
		readonly declarations: readonly CssDeclaration[],
		readonly conditions: readonly CssCondition[],
		readonly line: CssLine
	) {}
}

export class FontFaceRule {
	declare private readonly nominal: void;
	constructor(
		readonly declarations: readonly CssDeclaration[],
		readonly conditions: readonly CssCondition[],
		readonly line: CssLine
	) {}
}

/** @keyframes. declarations 는 모든 키프레임 블록(from, 50% 등)의 선언이다 */
export class KeyframesRule {
	declare private readonly nominal: void;
	constructor(
		readonly name: KeyframesName,
		readonly declarations: readonly CssDeclaration[],
		readonly conditions: readonly CssCondition[],
		readonly line: CssLine
	) {}
}

/** @font-face·@keyframes·@media·@supports 밖의 at 규칙. 블록이 있으면 그 안의 규칙은 조건부 규칙으로 읽는다 */
export class OtherAtRule {
	declare private readonly nominal: void;
	constructor(
		readonly name: AtRuleName,
		readonly line: CssLine
	) {}
}

/** 스타일 규칙 안에 둔 @font-face·@keyframes. 브라우저가 버리므로 그 안은 읽지 않는다 */
export class NestedResourceRule {
	declare private readonly nominal: void;
	constructor(
		readonly name: AtRuleName,
		readonly line: CssLine
	) {}
}

/** 읽지 못한 조각(선택자, 규칙 밖의 선언). 나머지는 그대로 읽는다 */
export class UnreadablePart {
	declare private readonly nominal: void;
	constructor(
		readonly detail: CssText,
		readonly line: CssLine
	) {}
}

export class ThemeSheet {
	declare private readonly nominal: void;
	constructor(
		readonly styleRules: readonly StyleRule[],
		readonly fontFaces: readonly FontFaceRule[],
		readonly keyframes: readonly KeyframesRule[],
		readonly otherAtRules: readonly OtherAtRule[],
		readonly nestedResources: readonly NestedResourceRule[],
		readonly unreadable: readonly UnreadablePart[]
	) {}
}

/** CSS 로 읽지 못했다(닫히지 않은 블록 등) */
export class ThemeCssUnreadable {
	declare private readonly nominal: void;
	constructor(
		readonly detail: CssText,
		readonly line: CssLine
	) {}
}

export type ThemeCssRead = ThemeSheet | ThemeCssUnreadable;

// 장면 CSS 검사(허브 화면 계획 10절 '장면 CSS')의 입력과 문제. 장면 폴더의 Svelte <style> 과 .css 파일을 읽은 꼴을 받아
// scene-css.decide.ts 가 문제를 돌려준다. 문제는 세대 빌드의 거절이 된다(규칙 이름은 generation.wire.ts 가 붙인다).
import type { SceneName, SourcePath } from './generation.values.ts';
import type { CssDeclaration, ThemeCssRead } from './theme-css.model.ts';
import type { AtRuleName, ClassPart, CssLine, CssText, CssWord, KeyframesName, PropertyName } from './theme-css.values.ts';

/** @property 하나. initialValues 는 그 안의 initial-value 선언 모두다(적힌 차례, 저마다 제 줄) */
export class PropertyRegistration {
	declare private readonly nominal: void;
	constructor(
		readonly name: PropertyName,
		readonly initialValues: readonly CssDeclaration[],
		readonly line: CssLine
	) {}
}

/** 글에 있는 @keyframes 하나. 규칙이나 at 규칙 안에 둔 것도 센다 */
export class KeyframesAt {
	declare private readonly nominal: void;
	constructor(
		readonly name: KeyframesName,
		readonly line: CssLine
	) {}
}

/**
 * Svelte 가 그 컴포넌트를 컴파일해 낸 CSS. 빌드와 같은 옵션으로 컴파일하고 범위 클래스만 scope 로 정해 둔다.
 * Svelte 는 범위를 받는 @keyframes 이름 앞에 「scope-」 를 붙인다. keyframes 는 낸 글의 @keyframes 모두다.
 * 줄 번호는 그 파일의 줄이다. 컴파일하지 못했으면 read 가 그 까닭이다
 */
export class CompiledStyle {
	declare private readonly nominal: void;
	constructor(
		readonly read: ThemeCssRead,
		readonly scope: ClassPart,
		readonly keyframes: readonly KeyframesAt[]
	) {}
}

/**
 * Svelte 가 그 컴포넌트의 CSS 를 따로 내지 않고 스크립트에 실었다(<svelte:options> 의 css="injected" 나 customElement).
 * 스크립트가 그 CSS 를 문서에 붙이므로 낸 CSS 로 범위를 검사할 수 없다. line 은 <svelte:options> 의 줄이고, 알 수 없으면 <style> 의 줄이다
 */
export class StyleInScript {
	declare private readonly nominal: void;
	constructor(readonly line: CssLine) {}
}

/**
 * Svelte 컴포넌트의 <style> 하나. 줄 번호는 그 파일의 줄이다. Svelte 가 선택자에 범위를 붙이고 @keyframes 이름을 그 컴포넌트의
 * 것으로 바꾼다. read 는 적힌 글이고 compiled 는 Svelte 가 낸 글이다(스크립트에 실었으면 그 자리).
 * styleVars 는 그 파일의 style: 지시자로 선언한 사용자 정의 속성의 이름이다(style:--scene-pan={pan}).
 * markupStyles 는 마크업 안(요소·블록·<svelte:head> 안)에 둔 <style> 요소의 줄이다. properties 는 그 글의 @property 다
 */
export class SvelteStyleSheet {
	declare private readonly nominal: void;
	constructor(
		readonly file: SourcePath,
		readonly read: ThemeCssRead,
		readonly styleVars: readonly PropertyName[],
		readonly compiled: CompiledStyle | StyleInScript,
		readonly markupStyles: readonly CssLine[],
		readonly properties: readonly PropertyRegistration[]
	) {}
}

/** 장면 폴더의 .css 파일 하나. 범위가 붙지 않고 이름도 바뀌지 않는다. properties 는 그 글의 @property 다 */
export class PlainCssSheet {
	declare private readonly nominal: void;
	constructor(
		readonly file: SourcePath,
		readonly read: ThemeCssRead,
		readonly properties: readonly PropertyRegistration[]
	) {}
}

export type SceneStyleSheet = SvelteStyleSheet | PlainCssSheet;

// ---------- 문제. 경우마다 클래스다 ----------

/** CSS 로 읽지 못했다 */
export class SceneCssUnreadable {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly detail: CssText
	) {}
}

/** var() 가 계약 이름도 그 장면이 선언한 --scene-* 도 아닌 이름을 부른다 */
export class SceneCssVarUnknown {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly name: PropertyName
	) {}
}

/** 글꼴 가족이 테마의 글꼴 변수도 일반 가족도 아니다 */
export class SceneCssFontForeign {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly family: CssText
	) {}
}

/** font 에 운영체제의 글꼴 키워드(caption 등)를 썼다 */
export class SceneCssSystemFont {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly keyword: CssWord
	) {}
}

/** 값을 풀어 글꼴 가족을 가려낼 수 없다(풀 수 없는 --scene-*, 너무 많은 후보, 빈 값, 가족이 없는 font) */
export class SceneCssFontUnresolved {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly value: CssText
	) {}
}

/** animation-name·animation 이 그 파일에서 선언하지 않은 @keyframes 이름을 부른다 */
export class SceneCssKeyframesForeign {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly name: CssText
	) {}
}

/** 움직임 이름을 var() 를 거쳐 넘긴다. Svelte 는 사용자 정의 속성의 값에 든 이름을 바꾸지 않는다 */
export class SceneCssKeyframesIndirect {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly value: CssText
	) {}
}

/**
 * :global 을 쓴 선택자가 Svelte 가 범위를 붙인 뒤에도 장면 밖의 요소를 고를 수 있다(범위가 붙지 않은 요소가 맨 앞이거나,
 * 장면 맨 위 요소의 형제다). selector 는 Svelte 가 낸 선택자에서 범위 클래스를 뺀 것이다
 */
export class SceneCssGlobalOutside {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly selector: CssText
	) {}
}

/**
 * :global 없이도 장면 밖의 요소를 고를 수 있는 선택자. Svelte 파일에서는 Svelte 가 범위를 붙이지 않는 선택자(:root, :host,
 * ::view-transition-*)이고, selector 는 Svelte 가 낸 선택자에서 범위 클래스를 뺀 것이다. 장면 폴더의 .css 파일에서는
 * 첫 복합 선택자에 클래스가 없는 선택자(body, h1, *, :root)이고, selector 는 적힌 그대로다
 */
export class SceneCssSelectorOutside {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly selector: CssText
	) {}
}

/** @property 가 --scene-* 가 아닌 이름을 등록한다. 등록은 문서 전역이라 계약 이름의 상속과 초깃값을 바꾼다 */
export class SceneCssPropertyForeign {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly name: PropertyName
	) {}
}

/** 장면 CSS 가 쓰지 않는 at 규칙(@page, @counter-style 등). 문서 전역에 닿는다 */
export class SceneCssAtRule {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly name: AtRuleName
	) {}
}

/**
 * 마크업 안(요소·블록·<svelte:head> 안)에 스타일 요소를 두었다. <style>(대소문자 무시), this 가 정적으로 style 인 <svelte:element>,
 * 스타일 여는 태그를 담은 문자열·템플릿 리터럴의 {@html} 이다. Svelte 는 범위를 붙이지 않고 그대로 문서에 넣는다
 */
export class SceneCssMarkupStyle {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine
	) {}
}

/** <svelte:options> 로 스타일을 스크립트에 실었다. 스크립트가 범위 검사 없이 문서에 붙인다 */
export class SceneCssStyleInScript {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine
	) {}
}

/**
 * 문서 전역 @keyframes. 원문의 -global- 이름이거나, Svelte 가 범위를 붙이지 않은 이름(:global { … } 블록 안)이다.
 * name 은 원문의 -global- 이름이면 적힌 이름, 그 밖에는 Svelte 가 낸 이름이다
 */
export class SceneCssGlobalKeyframes {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly name: KeyframesName
	) {}
}

/** @font-face 를 썼다. 글꼴은 테마가 싣는다 */
export class SceneFontFace {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine
	) {}
}

/** 무대 밖의 크기에 기대는 단위(vw·vh·rem·em 등)를 썼다 */
export class SceneRelativeUnit {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly line: CssLine,
		readonly property: PropertyName,
		readonly value: CssWord
	) {}
}

export type SceneCssProblem =
	| SceneCssUnreadable
	| SceneCssVarUnknown
	| SceneCssFontForeign
	| SceneCssSystemFont
	| SceneCssFontUnresolved
	| SceneCssKeyframesForeign
	| SceneCssKeyframesIndirect
	| SceneCssGlobalOutside
	| SceneCssSelectorOutside
	| SceneCssMarkupStyle
	| SceneCssStyleInScript
	| SceneCssPropertyForeign
	| SceneCssAtRule
	| SceneCssGlobalKeyframes
	| SceneFontFace
	| SceneRelativeUnit;

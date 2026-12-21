// 테마 CSS 를 읽어 얻은 값(허브 화면 계획 4.2절). 읽기(theme-css.server.ts)가 이스케이프를 풀고 대소문자를 맞춘 뒤 of 로 만든다.
// 판정은 theme-check.decide.ts 가 한다. 여기 값은 읽은 것을 담고, 그 값이 무엇인지 묻는 물음(뿌리 선택자인가, 전역 키워드인가)만 답한다.
import type { ThemeName } from './generation.values.ts';

/** CSS 전역 키워드. 사용자 정의 속성의 값으로 두면 밖에서 물려받거나 처음 값으로 돌아간다 */
const GLOBAL_KEYWORDS = ['inherit', 'initial', 'unset', 'revert', 'revert-layer'];
/** 테마 뿌리 선택자 .ph-theme[data-theme="<테마 id>"] 의 두 조각 */
const THEME_ROOT_CLASS = 'ph-theme';
const THEME_ROOT_ATTRIBUTE = 'data-theme';
/** 문자열 인자를 url() 과 같이 파일로 읽는 함수 */
const STRING_FILE_FUNCTIONS = ['image-set', '-webkit-image-set', 'image'];

/** 테마 CSS 의 줄 번호(1부터) */
export class CssLine {
	declare private readonly nominal: void;
	private constructor(readonly number: number) {}

	static of(raw: number): CssLine {
		return new CssLine(raw);
	}
}

/** 메시지에 그대로 옮기는 글(선택자, 값, 이름) */
export class CssText {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): CssText {
		return new CssText(raw);
	}
}

/** 속성 이름. 사용자 정의 속성(--*)은 적힌 대로, 나머지는 소문자다 */
export class PropertyName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): PropertyName {
		return new PropertyName(raw.startsWith('--') ? raw : raw.toLowerCase());
	}
}

/** @font-face 의 src 가 가리키는 테마 폴더 안의 상대 경로 */
export class FontFile {
	declare private readonly nominal: void;
	private constructor(readonly path: string) {}

	static of(raw: string): FontFile {
		return new FontFile(raw);
	}
}

// ---------- 값의 낱말 ----------

/** 이름·수·치수 같은 낱말. 이스케이프를 푼 글이다 */
export class CssWord {
	declare private readonly nominal: void;
	private constructor(readonly text: string, private readonly spelling: string) {}

	static of(text: string, spelling = text): CssWord {
		return new CssWord(text, spelling);
	}

	/** CSS에서 부호 뒤의 숫자 또는 소수점과 숫자가 그대로 적혀야 수가 시작된다. \31 s는 이름이고 1\73 은 시간이다. */
	get numericText(): string {
		return /^[+-]?(?:\d|\.\d)/.test(this.spelling) ? this.text : '';
	}

	/** inherit·initial·unset·revert·revert-layer(대소문자 무시) */
	isGlobalKeyword(): boolean {
		return GLOBAL_KEYWORDS.includes(this.text.toLowerCase());
	}
}

/** 따옴표 문자열. 따옴표를 벗기고 이스케이프를 푼 글이다 */
export class CssString {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): CssString {
		return new CssString(raw);
	}
}

export class CssComma {
	declare private readonly nominal: void;
}

export class CssSlash {
	declare private readonly nominal: void;
}

/** var()·url() 밖의 함수. 이름은 소문자이고, 인자는 쉼표를 포함한 낱말의 차례다 */
export class CssFunction {
	declare private readonly nominal: void;
	private constructor(
		readonly name: string,
		readonly args: readonly CssToken[]
	) {}

	static of(name: string, args: readonly CssToken[]): CssFunction {
		return new CssFunction(name, args);
	}

	/** 이 이름(소문자)의 함수가 문자열 인자를 url() 처럼 파일로 읽는가(image-set()·image()) */
	static readsStringsAsFiles(name: string): boolean {
		return STRING_FILE_FUNCTIONS.includes(name);
	}

	/** 문자열 인자를 파일로 읽는 함수인가. 그 인자 자리의 문자열은 읽기가 CssUrl 로 낸다 */
	readsStringsAsFiles(): boolean {
		return CssFunction.readsStringsAsFiles(this.name);
	}
}

/** var(). 대체값이 없으면 fallback 은 null, var(--a,) 처럼 빈 대체값은 빈 차례다 */
export class CssVar {
	declare private readonly nominal: void;
	private constructor(
		readonly name: PropertyName,
		readonly fallback: readonly CssToken[] | null
	) {}

	static of(name: PropertyName, fallback: readonly CssToken[] | null): CssVar {
		return new CssVar(name, fallback);
	}
}

/** 파일을 부르는 자리: url(), src(), image-set()·image() 안의 문자열 */
export class CssUrl {
	declare private readonly nominal: void;
	private constructor(readonly target: string) {}

	static of(raw: string): CssUrl {
		return new CssUrl(raw);
	}
}

export type CssToken = CssWord | CssString | CssComma | CssSlash | CssFunction | CssVar | CssUrl;

/** 선언의 값. text 는 메시지에 옮기는 글, tokens 는 주석과 빈칸을 뺀 낱말이다 */
export class CssValue {
	declare private readonly nominal: void;
	private constructor(
		readonly text: string,
		readonly tokens: readonly CssToken[]
	) {}

	static of(text: string, tokens: readonly CssToken[]): CssValue {
		return new CssValue(text, tokens);
	}
}

export class Important {
	declare private readonly nominal: void;
}

export class NotImportant {
	declare private readonly nominal: void;
}

export type Priority = Important | NotImportant;

// ---------- 선택자 ----------

/** .이름. 이스케이프를 푼 글이다 */
export class ClassPart {
	declare private readonly nominal: void;
	private constructor(readonly name: string) {}

	static of(raw: string): ClassPart {
		return new ClassPart(raw);
	}
}

export class IdPart {
	declare private readonly nominal: void;
	private constructor(readonly name: string) {}

	static of(raw: string): IdPart {
		return new IdPart(raw);
	}
}

/** 요소 이름이나 * */
export class TypePart {
	declare private readonly nominal: void;
	private constructor(readonly name: string) {}

	static of(raw: string): TypePart {
		return new TypePart(raw);
	}
}

/**
 * [이름 연산자 값 표시]. 이름은 소문자, 값은 따옴표를 벗기고 이스케이프를 푼 글이다.
 * 이름공간을 적지 않았으면 namespace 는 null, 대소문자 표시 i 가 없으면 flag 는 null 이다.
 */
export class AttributePart {
	declare private readonly nominal: void;
	private constructor(
		readonly name: string,
		readonly namespace: string | null,
		readonly operator: string | null,
		readonly value: string | null,
		readonly flag: string | null
	) {}

	static of(
		name: string,
		namespace: string | null,
		operator: string | null,
		value: string | null,
		flag: string | null
	): AttributePart {
		return new AttributePart(name, namespace, operator, value, flag);
	}

	/** [data-theme="<테마 id>"] 그 자체다. 이름공간, 다른 연산자, 대소문자 표시 i 는 받지 않는다 */
	isThemeId(theme: ThemeName): boolean {
		return (
			this.name === THEME_ROOT_ATTRIBUTE &&
			this.namespace === null &&
			this.operator === '=' &&
			this.value === theme.text &&
			this.flag === null
		);
	}
}

/** 괄호 없는 의사 클래스·의사 요소. 이름은 콜론을 붙인 소문자다(:hover, ::before) */
export class PseudoPart {
	declare private readonly nominal: void;
	private constructor(readonly name: string) {}

	static of(raw: string): PseudoPart {
		return new PseudoPart(raw);
	}
}

/**
 * 괄호 있는 의사 클래스·의사 요소. selectors 는 인자를 선택자로 읽은 것이다.
 * :nth-child()·:nth-last-child() 는 of 뒤만 선택자로 읽고, of 가 없으면 빈 차례다.
 * 선택자를 받지 않는 것(:lang(en))도 인자를 선택자로 읽어 두지만 판정이 보지 않는다.
 */
export class FunctionalPseudoPart {
	declare private readonly nominal: void;
	private constructor(
		readonly name: string,
		readonly text: string,
		readonly selectors: readonly ComplexSelector[]
	) {}

	static of(name: string, text: string, selectors: readonly ComplexSelector[]): FunctionalPseudoPart {
		return new FunctionalPseudoPart(name, text, selectors);
	}
}

/** 중첩을 편 뒤에도 남은 & (맨 위 규칙의 & 등) */
export class NestingPart {
	declare private readonly nominal: void;
}

/** 선택자 안에 놓인 문자열 같은, 위에 없는 조각 */
export class OtherPart {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): OtherPart {
		return new OtherPart(raw);
	}
}

export type SimplePart =
	| ClassPart
	| IdPart
	| TypePart
	| AttributePart
	| PseudoPart
	| FunctionalPseudoPart
	| NestingPart
	| OtherPart;

/** 결합자 없이 붙은 조각의 묶음. 결합자로 시작하는 선택자의 맨 앞은 빈 묶음이다 */
export class CompoundSelector {
	declare private readonly nominal: void;
	private constructor(
		readonly text: string,
		readonly parts: readonly SimplePart[]
	) {}

	static of(text: string, parts: readonly SimplePart[]): CompoundSelector {
		return new CompoundSelector(text, parts);
	}

	/** 클래스 ph-theme 하나와 [data-theme="<테마 id>"] 하나만으로 되었다(차례는 가리지 않는다) */
	isThemeRoot(theme: ThemeName): boolean {
		const isClass = (part: SimplePart): boolean => part instanceof ClassPart && part.name === THEME_ROOT_CLASS;
		const isAttribute = (part: SimplePart): boolean => part instanceof AttributePart && part.isThemeId(theme);
		return this.parts.length === 2 && this.parts.some(isClass) && this.parts.some(isAttribute);
	}
}

/** 결합자. 자손은 ' ' 이고 나머지는 적힌 기호(>, +, ~, ||)다 */
export class Combinator {
	declare private readonly nominal: void;
	private constructor(readonly symbol: string) {}

	static of(raw: string): Combinator {
		return new Combinator(raw);
	}
}

/** 쉼표로 나눈 선택자 하나. combinators[i] 는 compounds[i] 와 compounds[i + 1] 사이에 있다 */
export class ComplexSelector {
	declare private readonly nominal: void;
	private constructor(
		readonly text: string,
		readonly compounds: readonly CompoundSelector[],
		readonly combinators: readonly Combinator[]
	) {}

	static of(text: string, compounds: readonly CompoundSelector[], combinators: readonly Combinator[]): ComplexSelector {
		return new ComplexSelector(text, compounds, combinators);
	}

	/** 테마 뿌리 선택자 그 자체다(결합자 없이 뿌리 복합 선택자 하나) */
	isThemeRoot(theme: ThemeName): boolean {
		const [only] = this.compounds;
		return this.compounds.length === 1 && only !== undefined && only.isThemeRoot(theme);
	}
}

/** 규칙을 감싼 @media·@supports(또는 허용하지 않는 블록 at 규칙). 메시지에 옮기는 글이다 */
export class CssCondition {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): CssCondition {
		return new CssCondition(raw);
	}
}

/** at 규칙의 이름. @ 없이 소문자다 */
export class AtRuleName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): AtRuleName {
		return new AtRuleName(raw);
	}
}

/** @keyframes 의 이름. 따옴표를 벗기고 이스케이프를 푼 글이다 */
export class KeyframesName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): KeyframesName {
		return new KeyframesName(raw);
	}
}

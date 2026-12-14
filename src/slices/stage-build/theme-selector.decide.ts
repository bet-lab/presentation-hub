// 테마 선택자 규칙(허브 화면 계획 4.2절). 펼친 선택자 하나가 테마 뿌리 밖을 고를 수 있는 까닭을 모두 찾는다.
import type { ThemeName } from './generation.values.ts';
import {
	CombinatorInArgument,
	ForbiddenPseudo,
	LeftoverNesting,
	NotFromThemeRoot,
	SiblingOfThemeRoot,
	UnknownCombinator,
	UnknownSelectorFunction,
	type SelectorFault
} from './theme-check.model.ts';
import {
	AttributePart,
	ClassPart,
	CssText,
	FunctionalPseudoPart,
	IdPart,
	NestingPart,
	OtherPart,
	PseudoPart,
	TypePart,
	type ComplexSelector,
	type SimplePart
} from './theme-css.values.ts';

/** 알고 있는 결합자. 자손(' '), 자식, 두 형제, 열 */
const KNOWN_COMBINATORS = [' ', '>', '+', '~', '||'];
/** 뿌리 바로 뒤에 둘 수 있는 결합자 */
const FROM_ROOT_COMBINATORS = [' ', '>'];
/** 어디에 있든 걸리는 의사 클래스. 괄호가 있든 없든 같다 */
const FORBIDDEN_PSEUDOS = [':has', ':host', ':host-context', ':root', ':scope'];
/** 인자가 결합자 없는 복합 선택자 묶음이어야 하는 것. 안쪽까지 거듭 본다 */
const COMPOUND_ARGUMENT_PSEUDOS = [':is', ':where', ':not', ':nth-child', ':nth-last-child'];
/** 선택자를 인자로 받지 않는 함수형 의사 클래스·의사 요소. 그 밖의 함수형은 선택자를 받을 수 있다고 보고 막는다 */
const NO_SELECTOR_PSEUDOS = [
	':nth-of-type',
	':nth-last-of-type',
	':nth-col',
	':nth-last-col',
	':lang',
	':dir',
	':state',
	':heading',
	':active-view-transition-type',
	'::part',
	'::highlight',
	'::picker'
];

/** 조각의 묶음을 훑는다. 함수형 의사 클래스의 인자 안으로 거듭 들어간다 */
const partFaults = (parts: readonly SimplePart[], faults: SelectorFault[]): void => {
	for (const part of parts) {
		if (part instanceof NestingPart) faults.push(new LeftoverNesting());
		else if (part instanceof PseudoPart) {
			if (FORBIDDEN_PSEUDOS.includes(part.name)) faults.push(new ForbiddenPseudo(CssText.of(part.name)));
		} else if (part instanceof FunctionalPseudoPart) functionFaults(part, faults);
		else if (part instanceof ClassPart || part instanceof IdPart || part instanceof TypePart || part instanceof AttributePart) {
			// 무대 안에서 고르는 조각이다
		} else if (part instanceof OtherPart) {
			// 브라우저가 버리는 선택자의 조각이다(문자열 등). 그 규칙은 걸리지 않는다
		} else {
			const unreachable: never = part;
			return unreachable;
		}
	}
};

const functionFaults = (part: FunctionalPseudoPart, faults: SelectorFault[]): void => {
	if (FORBIDDEN_PSEUDOS.includes(part.name)) {
		faults.push(new ForbiddenPseudo(CssText.of(`${part.name}()`)));
		return;
	}
	if (COMPOUND_ARGUMENT_PSEUDOS.includes(part.name)) {
		for (const argument of part.selectors) {
			if (argument.combinators.length > 0) faults.push(new CombinatorInArgument(CssText.of(part.text)));
			for (const compound of argument.compounds) partFaults(compound.parts, faults);
		}
		return;
	}
	if (NO_SELECTOR_PSEUDOS.includes(part.name)) return;
	faults.push(new UnknownSelectorFunction(CssText.of(`${part.name}()`)));
};

/**
 * 펼친 선택자 하나의 문제. 빈 차례면 통과다.
 * ① 맨 앞 복합 선택자가 테마 뿌리 선택자 그 자체 ② 뿌리 바로 뒤는 자손·자식 결합자 ③ :is() 등의 인자는 결합자 없는 복합 선택자
 * ④ :has()·:host·:host-context()·:root·:scope·남은 & 는 어디서든 걸린다 ⑤ 선택자를 받을 수 있는 다른 함수형 의사 클래스는 걸린다
 */
export function selectorFaults(selector: ComplexSelector, theme: ThemeName): SelectorFault[] {
	const faults: SelectorFault[] = [];
	const [head] = selector.compounds;
	if (head === undefined || !head.isThemeRoot(theme)) faults.push(new NotFromThemeRoot(CssText.of(head?.text ?? '')));
	else {
		const [next] = selector.combinators;
		if (next !== undefined && !FROM_ROOT_COMBINATORS.includes(next.symbol)) {
			faults.push(new SiblingOfThemeRoot(CssText.of(next.symbol)));
		}
	}
	for (const combinator of selector.combinators) {
		if (!KNOWN_COMBINATORS.includes(combinator.symbol)) faults.push(new UnknownCombinator(CssText.of(combinator.symbol)));
	}
	for (const compound of selector.compounds) partFaults(compound.parts, faults);
	return faults;
}

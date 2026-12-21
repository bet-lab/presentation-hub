// 경계. 테마 검사의 문제를 세대 빌드 결과의 themeErrors 한 줄({ theme, rule, message })로 바꾼다.
// rule 은 JSON 의 이름이고, message 는 걸린 줄 번호와 걸린 글(선택자, 이름, 값)을 담은 한국어다.
import {
	CombinatorInArgument,
	ForbiddenPseudo,
	LeftoverNesting,
	NotFromThemeRoot,
	SiblingOfThemeRoot,
	ThemeAnimationValueUnresolved,
	ThemeAtRuleConditional,
	ThemeAtRuleForbidden,
	ThemeAtRuleNested,
	ThemeContractMissing,
	ThemeFontFaceDuplicate,
	ThemeFontFaceName,
	ThemeFontFileMissing,
	ThemeFontSrcNotRelative,
	ThemeFontValueUnresolved,
	ThemeForeignAnimation,
	ThemeForeignFontFamily,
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
	ThemeSystemFont,
	ThemeUnreadable,
	ThemeUrlOutsideFontSrc,
	ThemeVarCycle,
	ThemeVarInFileFunction,
	ThemeVarOutsideRoot,
	ThemeVarUndeclared,
	UnknownCombinator,
	UnknownSelectorFunction,
	type SelectorFault,
	type ThemeProblem
} from './theme-check.model.ts';
import type { ThemeErrorJson } from './generation.values.ts';
import type { CssLine } from './theme-css.values.ts';

export type { ThemeErrorJson } from './generation.values.ts';

/** 빠진 계약 이름을 메시지에 적는 수. 넘으면 앞의 이만큼과 나머지 개수를 적는다 */
const CONTRACT_SHOWN = 10;

const at = (line: CssLine): string => `${line.number}번째 줄`;

const faultText = (fault: SelectorFault): string => {
	if (fault instanceof NotFromThemeRoot) {
		return `맨 앞이 이 테마의 뿌리 선택자 그 자체가 아니다(${fault.head.text === '' ? '빈 자리' : fault.head.text})`;
	}
	if (fault instanceof SiblingOfThemeRoot) return `뿌리 바로 뒤에 형제 결합자 ${fault.combinator.text} 를 둔다`;
	if (fault instanceof UnknownCombinator) return `알지 못하는 결합자 ${fault.combinator.text} 를 쓴다`;
	if (fault instanceof CombinatorInArgument) return `${fault.pseudo.text} 의 인자에 결합자가 있다`;
	if (fault instanceof ForbiddenPseudo) return `${fault.pseudo.text} 를 쓴다`;
	if (fault instanceof UnknownSelectorFunction) return `선택자를 받을 수 있는 ${fault.pseudo.text} 를 쓴다`;
	if (fault instanceof LeftoverNesting) return '중첩을 편 뒤에도 & 가 남는다';
	const unreachable: never = fault;
	return unreachable;
};

const errorJson = (problem: ThemeProblem): { rule: string; message: string } => {
	if (problem instanceof ThemeUnreadable) {
		return { rule: 'theme-syntax', message: `CSS 로 읽지 못했다(${at(problem.line)}): ${problem.detail.text}` };
	}
	if (problem instanceof ThemeSelectorEscapes) {
		const faults = [...new Set(problem.faults.map(faultText))].join('; ');
		return {
			rule: 'theme-selector',
			message: `테마 뿌리 밖을 고를 수 있는 선택자다(${at(problem.line)}): ${problem.selector.text}. ${faults}. 선택자는 .ph-theme[data-theme="${problem.theme.text}"] 로 시작하고 그 뒤는 자손·자식 결합자로 무대 안을 고른다`
		};
	}
	if (problem instanceof ThemeAtRuleForbidden) {
		return {
			rule: 'theme-at-rule',
			message: `테마 CSS 에 둘 수 없는 at 규칙이다(${at(problem.line)}): @${problem.name.text}. @font-face, @keyframes, @media, @supports 만 둔다`
		};
	}
	if (problem instanceof ThemeAtRuleNested) {
		return {
			rule: 'theme-at-rule',
			message: `@${problem.name.text} 를 스타일 규칙 안에 두었다(${at(problem.line)}). 맨 위에 둔다`
		};
	}
	if (problem instanceof ThemeAtRuleConditional) {
		return {
			rule: 'theme-at-rule',
			message: `@${problem.name.text} 를 @media·@supports 안에 두었다(${at(problem.line)}). 조건 블록 안에는 선택자 규칙만 두고, @${problem.name.text} 는 맨 위에 둔다`
		};
	}
	if (problem instanceof ThemeVarOutsideRoot) {
		return {
			rule: 'theme-var-place',
			message: `사용자 정의 속성을 테마 뿌리 선택자 그 자체가 아닌 자리에서 선언한다(${at(problem.line)}): ${problem.property.text}`
		};
	}
	if (problem instanceof ThemeVarUndeclared) {
		return {
			rule: 'theme-var',
			message: `테마 뿌리에서 조건 없이 선언하지 않은 이름을 부른다(${at(problem.line)}, ${problem.property.text}): var(${problem.name.text})`
		};
	}
	if (problem instanceof ThemeVarCycle) {
		const names = problem.names.map((name) => name.text);
		return {
			rule: 'theme-var',
			message: `사용자 정의 속성이 돌아서 부른다(${at(problem.line)}): ${[...names, names[0] ?? ''].join(' → ')}. 순환한 속성은 값이 없어져 밖에서 물려받는다`
		};
	}
	if (problem instanceof ThemeOuterValueFunction) {
		return {
			rule: 'theme-var',
			message: `테마 뿌리 밖의 값을 읽을 수 있는 함수를 쓴다(${at(problem.line)}, ${problem.property.text}): ${problem.fn.text}`
		};
	}
	if (problem instanceof ThemeGlobalKeyword) {
		return {
			rule: 'theme-keyword',
			message: `사용자 정의 속성의 값에 전역 키워드를 쓴다(${at(problem.line)}): ${problem.property.text} 의 ${problem.keyword.text}. 밖의 값을 물려받는다`
		};
	}
	if (problem instanceof ThemeSceneVar) {
		return { rule: 'theme-scene-var', message: `--scene-* 는 장면만 선언한다(${at(problem.line)}): ${problem.property.text}` };
	}
	if (problem instanceof ThemeFontFaceDuplicate) {
		return {
			rule: 'theme-font-face-duplicate',
			message: `${at(problem.first)}과 ${at(problem.line)}의 @font-face가 같은 가족·굵기·기울기·폭·글자 범위를 지정한다(${problem.family.text})`
		};
	}
	if (problem instanceof ThemeFontFaceName) {
		const family = problem.family.text === '' ? '가족 이름 없음' : problem.family.text;
		return {
			rule: 'theme-resource-name',
			message: `@font-face 의 가족 이름이 ${problem.theme.text}__ 로 시작하지 않는다(${at(problem.line)}): ${family}`
		};
	}
	if (problem instanceof ThemeKeyframesName) {
		return {
			rule: 'theme-resource-name',
			message: `@keyframes 이름이 ${problem.theme.text}__ 로 시작하지 않는다(${at(problem.line)}): ${problem.name.text}`
		};
	}
	if (problem instanceof ThemeForeignFontFamily) {
		return {
			rule: 'theme-font-family',
			message: `이 테마의 @font-face 도 일반 가족 이름도 아닌 글꼴 가족을 부른다(${at(problem.line)}, ${problem.property.text}): ${problem.family.text}`
		};
	}
	if (problem instanceof ThemeSystemFont) {
		return { rule: 'theme-font-family', message: `font 에 시스템 글꼴 키워드를 쓴다(${at(problem.line)}): ${problem.keyword.text}` };
	}
	if (problem instanceof ThemeFontValueUnresolved) {
		return {
			rule: 'theme-font-family',
			message: `글꼴 가족을 가려낼 수 없는 값이다(${at(problem.line)}, ${problem.property.text}): ${problem.value.text}`
		};
	}
	if (problem instanceof ThemeForeignAnimation) {
		return {
			rule: 'theme-animation-name',
			message: `이 테마가 선언하지 않은 @keyframes 를 부른다(${at(problem.line)}, ${problem.property.text}): ${problem.name.text}`
		};
	}
	if (problem instanceof ThemeAnimationValueUnresolved) {
		return {
			rule: 'theme-animation-name',
			message: `움직임 이름을 가려낼 수 없는 값이다(${at(problem.line)}, ${problem.property.text}): ${problem.value.text}`
		};
	}
	if (problem instanceof ThemeRootTypeMissing) {
		return {
			rule: 'theme-root-type',
			message: `테마 뿌리 선택자 그 자체인 규칙에 조건 없는 ${problem.property.text} 가 없다`
		};
	}
	if (problem instanceof ThemeRootTypeInherited) {
		return {
			rule: 'theme-root-type',
			message: `테마 뿌리의 ${problem.property.text} 가 밖에서 물려받는 값이다(${at(problem.line)}): ${problem.keyword.text}`
		};
	}
	if (problem instanceof ThemeRootTypeEmpty) {
		return {
			rule: 'theme-root-type',
			message: `테마 뿌리의 ${problem.property.text} 의 var() 를 풀면 빈 값이 된다(${at(problem.line)}): ${problem.value.text}. 빈 값은 선언을 무효로 만들어 밖에서 물려받는다`
		};
	}
	if (problem instanceof ThemeRootTypeUnresolved) {
		return {
			rule: 'theme-root-type',
			message: `테마 뿌리의 ${problem.property.text} 의 var() 를 풀어 볼 수 없다(${at(problem.line)}): ${problem.value.text}. 풀린 값의 가짓수가 너무 많다`
		};
	}
	if (problem instanceof ThemeRootAll) {
		return {
			rule: 'theme-root-type',
			message: `테마 뿌리 규칙에 all 을 두었다(${at(problem.line)}): all: ${problem.value.text}. all 은 font-family·font-size·color 까지 밖의 값으로 되돌린다`
		};
	}
	if (problem instanceof ThemeContractMissing) {
		const names = problem.names.map((name) => name.text);
		const shown = names.slice(0, CONTRACT_SHOWN).join(', ');
		const rest = names.length > CONTRACT_SHOWN ? ` 외 ${names.length - CONTRACT_SHOWN}개` : '';
		return {
			rule: 'theme-contract',
			message: `계약 이름 ${names.length}개를 테마 뿌리에서 조건 없이 선언하지 않았다: ${shown}${rest}`
		};
	}
	if (problem instanceof ThemeUrlOutsideFontSrc) {
		return {
			rule: 'theme-url',
			message: `@font-face 의 src 밖에서 파일을 부른다(${at(problem.line)}, ${problem.property.text}): ${problem.url.text}. 테마가 싣는 파일은 글꼴뿐이다`
		};
	}
	if (problem instanceof ThemeVarInFileFunction) {
		return {
			rule: 'theme-url',
			message: `문자열을 파일로 읽는 ${problem.fn.text} 안에 var() 를 썼다(${at(problem.line)}, ${problem.property.text}). 풀린 문자열이 테마가 싣지 않는 파일을 부를 수 있어 받지 않는다. 테마가 싣는 파일은 글꼴뿐이다`
		};
	}
	if (problem instanceof ThemeFontSrcNotRelative) {
		return {
			rule: 'theme-url',
			message: `@font-face 의 src 가 테마 폴더 안의 글꼴 파일을 가리키지 않는다(${at(problem.line)}): ${problem.source.text}. 출처마다 url() 하나와 format()·tech() 만 두고, 글꼴 파일 경로는 영문자·숫자·\`.\`·\`_\`·\`-\` 와 \`/\` 만 쓰는 상대 경로다(\`.\`·\`..\` 조각 없이)`
		};
	}
	if (problem instanceof ThemeFontFileMissing) {
		return {
			rule: 'theme-font-file',
			message: `@font-face 의 src 가 부르는 글꼴 파일이 테마 폴더에 없다: ${problem.file.path}. 테마 폴더 안의 파일을 가리킨다(폴더, . 으로 시작하는 폴더 안의 파일, node_modules 안의 파일은 세대에 들지 않는다)`
		};
	}
	const unreachable: never = problem;
	return unreachable;
};

export function themeErrorsJson(problems: readonly ThemeProblem[]): ThemeErrorJson[] {
	return problems.map((problem) => ({ theme: problem.theme.text, ...errorJson(problem) }));
}

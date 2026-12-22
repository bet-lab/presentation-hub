// 규칙 1(허브 화면 계획 10절): 토큰 파일 밖에서 색 값과 px 글자 크기를 쓰지 않는다. CSS 쪽.
//
// 본다: CSS 파일, .svelte 의 <style> 과 정적 style 속성의 모든 선언(사용자 정의 속성 값 포함).
// - 색 값: hex(#rgb·#rgba·#rrggbb·#rrggbbaa)와 rgb()·rgba()·hsl()·hsla()·hwb()·lab()·lch()·oklab()·oklch()·color().
//   색을 받는 속성에서는 이름 있는 색과 var() 의 대체 색도 본다. 주석, 따옴표 문자열, url(…) 안은 보지 않는다.
// - px 글자 크기: font-size 와 font 줄임 속성 값의 px(calc() 안 포함).
// - @apply 의 Tailwind 임의 값과 기본 팔레트.
// 못 본다: var() 대체값 밖에서 다른 파일이 주는 값, px 가 아닌 글자 크기 단위(rem 등)의 날값.
// 템플릿의 클래스, style: 지시자, style 속성 식 안의 문자열은 ESLint 의 같은 이름 규칙이 본다.
// 토큰 두 파일과 예외 파일은 stylelint.config.js 가 이 규칙을 끈다.
import { namedColors } from '../colors.ts';
import { colorLiterals, hasUtilityColor, isPxFontSize, tailwindRawValues } from '../design-values.ts';
import { appliedTokens, designRule } from './design-rule.ts';

export default designRule('design/no-raw-design-value', '허브 화면은 토큰 파일 밖에서 색 값과 px 글자 크기를 쓰지 않는다', (root, report) => {
	root.walkDecls((decl) => {
		for (const color of [...colorLiterals(decl.value), ...namedColors(decl.prop, decl.value)]) {
			report(decl, `색 값 "${color}" 은 허브 토큰 파일(tokens.css, theme.css)에만 둔다. 토큰을 쓴다`, color);
		}
		if (isPxFontSize(decl.prop, decl.value)) {
			report(decl, `px 글자 크기 "${decl.value}" 대신 글자 크기 토큰(--text-* 등)을 쓴다`);
		}
	});
	root.walkAtRules('apply', (atRule) => {
		for (const token of appliedTokens(atRule).filter((t) => hasUtilityColor(t) || tailwindRawValues(t).length > 0)) {
			report(atRule, `"${token}" 은 토큰 대신 값을 적은 클래스다. 허브 토큰에서 나온 유틸리티를 쓴다`, token);
		}
	});
});

import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS, THEME_FONT_FAMILY_NAMES } from '../../src/scene-kit/core.ts';
import type { ThemeContractJson } from '../../src/slices/stage-build/index.server.ts';

// 테마 정적 검사를 지나는 테마를 짓는 도움 함수. 세대 목록에 테마가 실려야 뜻이 서는 시험이 쓴다.

/** buildGeneration 에 넘기는 테마 계약. 배선(src/apps/builder/main.ts, src/apps/cli/content-check.ts)과 같은 값이다 */
export const HUB_THEME_CONTRACT: ThemeContractJson = { names: THEME_CONTRACT, defaults: THEME_CONTRACT_DEFAULTS, fontFamilies: THEME_FONT_FAMILY_NAMES };

/** 테마 뿌리 선택자 */
export const themeRoot = (id: string): string => `.ph-theme[data-theme="${id}"]`;

/** 뿌리가 정하는 글꼴·글자 크기·글자 색(허브 화면 계획 4.2절) */
const ROOT_TYPE: readonly (readonly [string, string])[] = [
	['font-family', 'sans-serif'],
	['font-size', '32px'],
	['color', '#1d1d1f']
];

/** 계약 이름마다 그 갈래에 맞는 값. 검사는 글꼴 가족 변수의 값만 본다(일반 가족) */
const contractValue = (name: string): string => {
	if (name === '--font-mono') return 'monospace';
	if (THEME_FONT_FAMILY_NAMES.some((family) => family === name)) return 'sans-serif';
	if (name.startsWith('--color-') || name.endsWith('-color') || name.startsWith('--chart-series-')) return '#1d1d1f';
	if (name.endsWith('-align')) return 'left';
	if (name === '--layout-columns') return '12';
	if (name === '--chart-font-variant-numeric') return 'tabular-nums';
	if (name.startsWith('--transition-')) return '200ms ease';
	if (name.startsWith('--font-weight-')) return '400';
	if (name.startsWith('--leading-') || name === '--list-line-height') return '1.4';
	return '16px';
};

/**
 * 테마 정적 검사를 지나는 테마 CSS. 뿌리 규칙 하나에 뿌리 글자(font-family·font-size·color)와 THEME_CONTRACT 의 이름을 모두 둔다.
 * extra 는 그 뿌리 규칙 뒤에 붙이는 CSS(규칙, at 규칙)다. 뿌리에 선언을 더하거나 바꾸려면 뿌리 선택자 규칙을 하나 더 적는다
 * (뒤의 선언이 이긴다). omit 에 적은 속성(뿌리 글자나 계약 이름)은 뿌리 규칙에서 뺀다.
 */
export function themeCss(id: string, extra = '', omit: readonly string[] = []): string {
	const declarations = [...ROOT_TYPE, ...THEME_CONTRACT.map((name) => [name, contractValue(name)] as const)]
		.filter(([property]) => !omit.includes(property))
		.map(([property, value]) => `\t${property}: ${value};`);
	return `${themeRoot(id)} {\n${declarations.join('\n')}\n}\n${extra}`;
}

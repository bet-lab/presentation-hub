// 테마 정적 검사(허브 화면 계획 4.2절). CSS 글 → 읽기 → 판정 → JSON 을 함께 본다.
import { describe, expect, it } from 'vitest';
import { ThemeName } from './generation.values.ts';
import { themeProblems } from './theme-check.decide.ts';
import { ThemeFontFileMissing } from './theme-check.model.ts';
import { themeErrorsJson, type ThemeErrorJson } from './theme-check.wire.ts';
import { ThemeSheet } from './theme-css.model.ts';
import { readThemeCss } from './theme-css.server.ts';
import { FontFile, PropertyName } from './theme-css.values.ts';
import { themeFontFiles } from './theme-value.decide.ts';

const ID = 'plain';
const ROOT = `.ph-theme[data-theme="${ID}"]`;
// 시험이 지은 짧은 계약 목록
const CONTRACT = ['--font-sans', '--font-size-base', '--color-text-primary', '--color-slide-bg', '--spacing-4'];
const CONTRACT_DECLS = `--font-sans: "${ID}__sans", sans-serif;
	--font-size-base: 20px;
	--color-text-primary: #111;
	--color-slide-bg: #fff;
	--spacing-4: 16px;`;
const ROOT_TYPE = `font-family: var(--font-sans);
	font-size: var(--font-size-base);
	color: var(--color-text-primary);`;

type Parts = { extra?: string; body?: string; rootType?: string; contract?: string };

/** 계약 이름을 모두 정의하고 뿌리에 글꼴·크기·색을 둔 최소 테마. body 는 뿌리 규칙 끝에, extra 는 맨 뒤에 붙는다 */
const themeCss = ({ extra = '', body = '', rootType = ROOT_TYPE, contract = CONTRACT_DECLS }: Parts = {}): string => `@font-face {
	font-family: "${ID}__sans";
	src: url(fonts/sans.woff2) format("woff2");
}
@keyframes ${ID}__fade { from { opacity: 0; } to { opacity: 1; } }
${ROOT} {
	${contract}
	${rootType}
	${body}
}
${extra}
`;

const names = (list: readonly string[]): PropertyName[] => list.map((name) => PropertyName.of(name));
const errors = (css: string, contract: readonly string[] = CONTRACT, fontVariables: readonly string[] = []): ThemeErrorJson[] =>
	themeErrorsJson(themeProblems(readThemeCss(css), ThemeName.of(ID), names(contract), names(fontVariables)));
const rules = (css: string): string[] => errors(css).map((error) => error.rule);

describe('통과하는 테마', () => {
	it('최소 테마는 문제가 없다', () => {
		expect(errors(themeCss())).toEqual([]);
	});

	it.each([
		`${ROOT} .caption { color: var(--color-text-primary); }`,
		`${ROOT} > h1 { font-size: 40px; }`,
		`${ROOT} .a + .b { margin: 0; }`,
		`${ROOT} .a ~ .b, ${ROOT} > .c .d { margin: 0; }`,
		`${ROOT} :is(.a, .b) { color: red; }`,
		`${ROOT} :where(.a.b, :not(.c)) { color: red; }`,
		`${ROOT} :not(.x):nth-child(2n+1) { color: red; }`,
		`${ROOT} :nth-child(-n + 3 of .a) { color: red; }`,
		`${ROOT} :nth-of-type(2n+1):lang(en):dir(rtl) { color: red; }`,
		`${ROOT} p::before { content: ":root"; }`,
		`${ROOT} .a { content: "var(--foreground) url(x.png) inherit"; }`,
		`${ROOT} .a { color: inherit; }`,
		`${ROOT} .a { color: red !important; }`,
		`${ROOT} .a { color: var(--color-text-primary, var(--color-slide-bg)); }`,
		`${ROOT} .a { color: var(--color-text-primary, inherit); }`,
		`${ROOT} .a\\3a hover { color: red; }`,
		`${ROOT} .a { padding: calc(VAR( --spacing-4 ) * 2); }`,
		`@media (min-width: 100px) { ${ROOT} .a { color: red; } ${ROOT} { --spacing-4: 20px; } }`,
		`@supports (display: grid) { @MEDIA screen { ${ROOT} > .a { display: grid; } } }`,
		`.ph-theme[data-theme='plain'] .a {} .ph-theme[data-theme=plain] .b {} [data-theme="plain"].ph-theme .c {}`,
		`.ph-theme[DATA-THEME="plain"] .a {} .ph\\-theme[data-theme="pl\\61 in"] .b {}`,
		`/* :root { } .dark */ ${ROOT} /* x */ .a { color: /* var(--foreground) */ red; }`,
		`${ROOT} .a { font-family: "${ID}__sans", SANS-SERIF; font: italic 700 20px/1.2 var(--font-sans); }`,
		`${ROOT} .a { font-family: Plain__Sans, system-ui; }`,
		`${ROOT} .a { animation: ${ID}__fade 1s ease-in-out infinite; animation-name: ${ID}__fade, none; }`,
		`${ROOT} .a { animation: 300ms cubic-bezier(.2, 0, 0, 1) 2 alternate both ${ID}__fade, steps(4, end) 1s "${ID}__fade"; }`,
		`@media (prefers-reduced-motion: reduce) { ${ROOT} .a { animation: none; } }`,
		`@keyframes ${ID}__k { to { color: var(--color-text-primary); } } ${ROOT} .a { animation: 1s ${ID}__k; }`,
		`@keyframes "${ID}__q" { to { opacity: 1; } } ${ROOT} .a { animation-name: "${ID}__q"; }`,
		`@font-face { font-family: ${ID}__mono Code; src: url("fonts/mono.woff2") format("woff2"), url(./fonts/mono.woff) format("woff"); }
		${ROOT} code { font-family: "${ID}__mono code", monospace; }`
	])('무대 안 규칙: %s', (extra) => {
		expect(errors(themeCss({ extra }))).toEqual([]);
	});

	it.each([
		`.a { color: red; } & > .b { color: blue; } @media (min-width: 1px) { --spacing-4: 24px; }`,
		`.a { .b { color: red; } &:hover { color: blue; } > .c { color: green; } }`,
		`:is(.a, .b) { color: red; }`,
		`@supports (display: grid) { .grid { display: grid; } }`,
		`--extra-name: 1px;`,
		`--alias: var(--spacing-4);`
	])('뿌리 규칙 안(중첩): %s', (body) => {
		expect(errors(themeCss({ body }))).toEqual([]);
	});

	it('font 줄임 속성으로 뿌리의 글꼴과 크기를 정해도 된다', () => {
		expect(errors(themeCss({ rootType: 'font: 20px/1.4 var(--font-sans); color: #000;' }))).toEqual([]);
	});

	it('뿌리의 같은 속성은 뒤의 선언이 이긴다. !important 는 앞이어도 이긴다', () => {
		expect(errors(themeCss({ body: 'color: inherit; color: #222;' }))).toEqual([]);
		expect(errors(themeCss({ body: 'color: #222 !important; color: inherit;' }))).toEqual([]);
	});
});

describe('theme-selector', () => {
	it.each([
		['조상으로 감쌈', `.dark ${ROOT} .a {}`],
		['뿌리 없이 시작', `.caption {}`],
		[':root', `:root {}`],
		['*', `* {}`],
		['다른 테마 id', `.ph-theme[data-theme="other"] .a {}`],
		['테마 id 없는 뿌리', `.ph-theme .a {}`],
		['클래스 없는 뿌리', `[data-theme="plain"] .a {}`],
		['뿌리에 덧붙은 클래스', `${ROOT}.x .a {}`],
		['뿌리에 덧붙은 의사 클래스', `${ROOT}:hover {}`],
		['뿌리에 덧붙은 의사 요소', `${ROOT}::before {}`],
		['다른 연산자', `.ph-theme[data-theme^="plain"] .a {}`],
		['대소문자 표시 i', `.ph-theme[data-theme="plain" i] .a {}`],
		['감싼 뿌리', `:is(${ROOT}) .a {}`],
		['일반 형제로 벗어남', `${ROOT} ~ .x {}`],
		['인접 형제로 벗어남', `${ROOT} + .x {}`],
		['열 결합자', `${ROOT} || .x {}`],
		['알지 못하는 결합자', `${ROOT} .a >>> .b {}`],
		[':is 안의 조상', `${ROOT} :is(.dark .x) {}`],
		[':where 안의 자식 결합자', `${ROOT} :where(.a > .b) {}`],
		[':not 안의 결합자', `${ROOT} :not(.a .b) {}`],
		[':nth-child(of) 안의 결합자', `${ROOT} :nth-child(2 of .a .b) {}`],
		[':nth-last-child(of) 안의 결합자', `${ROOT} :NTH-LAST-CHILD(odd OF .a ~ .b) {}`],
		['거듭 싼 결합자', `${ROOT} :is(:not(.a .b)) {}`],
		['대문자 :IS', `${ROOT} :IS(.dark .x) {}`],
		['이스케이프한 :is', `${ROOT} :\\69s(.dark .x) {}`],
		[':has', `${ROOT} :has(.a) {}`],
		[':host', `${ROOT} :host {}`],
		[':host-context', `${ROOT} :host-context(.dark) {}`],
		[':scope', `${ROOT} :scope {}`],
		[':root 를 안쪽에', `${ROOT} :not(:root) {}`],
		[':matches', `${ROOT} :matches(.a) {}`],
		[':-webkit-any', `${ROOT} :-webkit-any(.a) {}`],
		[':-moz-any', `${ROOT} :-moz-any(.a) {}`],
		['::slotted', `${ROOT} ::slotted(.a) {}`],
		['맨 위의 &', `& .a {}`]
	])('%s', (_name, extra) => {
		expect(rules(themeCss({ extra }))).toEqual(['theme-selector']);
	});

	it.each([
		['중첩의 .dark &', `.dark & { color: red; }`],
		['중첩의 & + 형제', `& + .x { color: red; }`],
		['중첩의 + 형제(앞의 & 생략)', `+ .x { color: red; }`],
		['중첩의 :is(&) 를 조상 뒤에', `.a :is(&) { color: red; }`],
		['한 겹 더 들어간 조상', `.a { .dark & { color: red; } }`],
		['결합자가 든 부모를 :not(&) 로 부름', `.a { :not(&) { color: red; } }`]
	])('%s', (_name, body) => {
		expect(rules(themeCss({ body }))).toEqual(['theme-selector']);
	});

	it('쉼표로 묶인 선택자 가운데 어긴 것만 걸린다', () => {
		const found = errors(themeCss({ extra: `${ROOT} .a, .b, ${ROOT} .c {}` }));
		expect(found.map((error) => error.rule)).toEqual(['theme-selector']);
		expect(found[0]?.message).toContain('.b');
		expect(found[0]?.message).not.toContain('.c');
	});

	it('@media·@supports 안의 규칙도 같은 규칙을 받는다', () => {
		expect(rules(themeCss({ extra: `@media (min-width: 1px) { @supports (color: red) { .dark ${ROOT} .a {} } }` }))).toEqual([
			'theme-selector'
		]);
	});

	it('펼친 선택자를 메시지에 적는다', () => {
		const [error] = errors(themeCss({ body: '.dark & { color: red; }' }));
		expect(error?.message).toContain(`.dark ${ROOT}`);
	});
});

describe('theme-at-rule', () => {
	it.each([
		`@import url(x.css);`,
		`@IMPORT "x.css";`,
		`@layer base;`,
		`@layer base { ${ROOT} .a { color: red; } }`,
		`@property --x { syntax: "*"; inherits: true; }`,
		`@container (min-width: 1px) { ${ROOT} .a { color: red; } }`,
		`@scope (.a) { .b { color: red; } }`,
		`@charset "utf-8";`,
		`@namespace svg url(http://www.w3.org/2000/svg);`,
		`@page { margin: 0; }`,
		`@counter-style x { system: cyclic; }`,
		`@starting-style { ${ROOT} .a { opacity: 0; } }`,
		`@-webkit-keyframes ${ID}__x { to { opacity: 1; } }`
	])('%s', (extra) => {
		expect(rules(themeCss({ extra }))).toEqual(['theme-at-rule']);
	});

	it('스타일 규칙 안에 둔 @keyframes·@font-face 도 걸린다', () => {
		expect(rules(themeCss({ body: `@keyframes ${ID}__y { to { opacity: 1; } }` }))).toEqual(['theme-at-rule']);
		expect(rules(themeCss({ extra: `${ROOT} .a { @font-face { font-family: ${ID}__z; src: url(z.woff2); } }` }))).toEqual([
			'theme-at-rule'
		]);
	});

	// 플레이어는 테마 CSS 의 맨 위에 있는 @font-face 만 읽어 글꼴을 기다린다. 조건 블록 안에는 선택자 규칙만 둔다
	it.each([
		['@media 안의 @font-face', `@media screen { @font-face { font-family: ${ID}__m; src: url(fonts/m.woff2) format("woff2"); } }`],
		['@supports 안의 @font-face', `@supports (display: grid) { @font-face { font-family: ${ID}__s; src: url(fonts/s.woff2); } }`],
		['겹친 조건 안의 @font-face', `@supports (color: red) { @MEDIA print { @FONT-FACE { font-family: ${ID}__p; src: url(fonts/p.woff2); } } }`],
		['@media 안의 @keyframes', `@media (prefers-reduced-motion: no-preference) { @keyframes ${ID}__in { to { opacity: 1; } } }`],
		['@supports 안의 @keyframes', `@supports (display: grid) { @keyframes ${ID}__up { to { opacity: 1; } } }`]
	])('조건 블록 안에 둔 것: %s', (_name, extra) => {
		const found = errors(themeCss({ extra }));
		expect(found.map((error) => error.rule)).toEqual(['theme-at-rule']);
		expect(found[0]?.message).toContain('@media·@supports 안');
		expect(found[0]?.message).toContain('맨 위에 둔다');
	});
});

describe('theme-var-place', () => {
	it.each([
		`${ROOT} .a { --x: 1px; }`,
		`${ROOT}, ${ROOT} .a { --x: 1px; }`,
		`@media (min-width: 1px) { ${ROOT} > .a { --x: 1px; } }`,
		`@keyframes ${ID}__k { to { --spacing-4: 1px; } }`
	])('%s', (extra) => {
		expect(rules(themeCss({ extra }))).toEqual(['theme-var-place']);
	});

	it('중첩으로 무대 안 요소에 선언해도 걸린다', () => {
		expect(rules(themeCss({ body: '.a { --x: 1px; }' }))).toEqual(['theme-var-place']);
	});

	it('이스케이프로 적은 사용자 정의 속성도 같다', () => {
		expect(rules(themeCss({ extra: `${ROOT} .a { -\\-x: 1px; }` }))).toEqual(['theme-var-place']);
	});
});

describe('theme-var', () => {
	it.each([
		['허브 토큰을 바로 부름', `${ROOT} .a { color: var(--foreground); }`],
		['대체값이 있어도', `${ROOT} .a { color: var(--foreground, red); }`],
		['대체값 안에서', `${ROOT} .a { color: var(--color-text-primary, var(--foreground)); }`],
		['@media 안에서만 선언한 이름', `@media (min-width: 1px) { ${ROOT} { --only-media: 1px; } } ${ROOT} .a { margin: var(--only-media); }`],
		['@keyframes 안에서', `@keyframes ${ID}__k { to { color: var(--foreground); } }`],
		['@font-face 안에서', `@font-face { font-family: ${ID}__x; src: url(x.woff2); font-display: var(--foreground); }`],
		['대문자 VAR 와 빈칸', `${ROOT} .a { color: VAR( --foreground ); }`],
		['주석이 낀 이름', `${ROOT} .a { color: var(/* x */ --foreground /* y */); }`],
		['이스케이프한 이름', `${ROOT} .a { color: var(--fore\\67 round); }`],
		['대소문자가 다른 이름', `${ROOT} .a { color: var(--Color-Text-Primary); }`],
		['!important', `${ROOT} .a { color: var(--foreground) !important; }`],
		['inherit() 로 부모의 값을 읽음', `${ROOT} .a { color: inherit(--color-text-primary); }`],
		['style() 로 사용자 정의 속성을 물음', `${ROOT} .a { color: if(style(--foreground: red): red; else: blue); }`]
	])('%s', (_name, extra) => {
		expect(rules(themeCss({ extra }))).toEqual(['theme-var']);
	});

	it('뿌리에서 허브 토큰을 부르면 걸린다', () => {
		expect(rules(themeCss({ body: 'background: var(--background);' }))).toEqual(['theme-var']);
	});

	it('두 속성의 순환은 순환 하나로 걸린다', () => {
		const found = errors(themeCss({ body: '--a: var(--b); --b: var(--a);' }));
		expect(found.map((error) => error.rule)).toEqual(['theme-var']);
		expect(found[0]?.message).toContain('--a');
		expect(found[0]?.message).toContain('--b');
	});

	it('제 자신을 부르는 속성은 걸린다', () => {
		expect(rules(themeCss({ body: '--a: calc(var(--a) + 1px);' }))).toEqual(['theme-var']);
	});

	it('조건부 선언이 만드는 순환도 걸린다', () => {
		expect(rules(themeCss({ body: '--a: 1px; --b: var(--a);', extra: `@media print { ${ROOT} { --a: var(--b); } }` }))).toEqual([
			'theme-var'
		]);
	});

	it('한 선언이 같은 이름을 두 번 불러도 한 번만 싣는다', () => {
		expect(rules(themeCss({ extra: `${ROOT} .a { margin: var(--x) var(--x); }` }))).toEqual(['theme-var']);
	});
});

describe('theme-keyword', () => {
	it.each([
		'--foreground: inherit;',
		'--x: INITIAL;',
		'--x: var(--spacing-4, unset);',
		'--x: var(--spacing-4, var(--color-slide-bg, revert));',
		'--x: inherit !important;',
		'--x: /* c */ revert-layer ;',
		'--x: \\69nherit;'
	])('%s', (body) => {
		expect(rules(themeCss({ body }))).toEqual(['theme-keyword']);
	});

	it('inherit 별칭을 거친 허브 토큰은 별칭에서 걸린다', () => {
		expect(rules(themeCss({ body: '--foreground: inherit;', extra: `${ROOT} .a { color: var(--foreground); }` }))).toEqual([
			'theme-keyword'
		]);
	});

	it('값의 일부로 든 낱말과 평범한 속성의 inherit 은 걸리지 않는다', () => {
		expect(errors(themeCss({ body: '--x: "inherit"; --y: inherit inherit; --z: initial-letter;' }))).toEqual([]);
	});
});

describe('theme-scene-var', () => {
	it('뿌리에서 --scene-* 를 선언하면 걸린다', () => {
		expect(rules(themeCss({ body: '--scene-gap: 4px;' }))).toEqual(['theme-scene-var']);
	});

	it('이스케이프한 이름도 같다', () => {
		expect(rules(themeCss({ body: '--\\73 cene-gap: 4px;' }))).toEqual(['theme-scene-var']);
	});
});

describe('theme-resource-name', () => {
	it.each([
		`@font-face { font-family: sans; src: url(a.woff2); }`,
		`@font-face { font-family: "Sans"; src: url(a.woff2); }`,
		`@font-face { font-family: "other__sans"; src: url(a.woff2); }`,
		`@font-face { font-family: ${ID}-sans; src: url(a.woff2); }`,
		`@font-face { src: url(a.woff2); }`,
		`@keyframes fade { to { opacity: 1; } }`,
		`@keyframes "fade" { to { opacity: 1; } }`,
		`@keyframes other__fade { to { opacity: 1; } }`,
		`@keyframes ${ID}-fade { to { opacity: 1; } }`
	])('%s', (extra) => {
		expect(rules(themeCss({ extra }))).toEqual(['theme-resource-name']);
	});
});

describe('theme-font-face-duplicate', () => {
	/** 글꼴 파일이 달라도 브라우저가 고르는 서술자가 같으면 구별할 수 없다. */
	const face = (descriptors: string, file: string): string =>
		'@font-face { font-family: plain__Split; src: url(' + file + '.woff2); ' + descriptors + ' }';

	it.each([
		['', 'font-weight: normal; font-style: NORMAL; font-stretch: normal; unicode-range: U+0-10ffff;'],
		['font-weight: 400;', 'font-weight: normal; font-stretch: 100%;'],
		['font-weight: 400;', 'font-weight: 400 400;'],
		['font-weight: 4e2 /* 경계 */ 400.0;', 'font-weight: normal;'],
		['font-weight: bold;', 'font-weight: 700 700;'],
		['font-weight: bold;', 'font-weight: 300; font-weight: 700;'],
		['font-width: condensed;', 'font-stretch: 75.0%;'],
		['font-width: condensed;', 'font-stretch: 75% 75.0%;'],
		['font-style: oblique 15deg;', 'font-style: OBLIQUE 15deg 15.0DEG;'],
		['font-weight: 100 900; font-style: italic;', 'font-style: ITALIC; font-weight: 100  /* 폭 */ 900;'],
		['unicode-range: U+00??, U+AC00-D7AF;', 'unicode-range: u+ac00-d7af,U+0-7f,U+0080-00ff;']
	])('같은 선택 서술자의 두 줄을 알린다: %s / %s', (first, second) => {
		const extra = face(first, 'a') + '\n' + face(second, 'b').replace('plain__Split', '"plain__spl\\69 t"');
		const css = themeCss({ extra });
		const found = errors(css);
		expect(found.map((error) => error.rule)).toEqual(['theme-font-face-duplicate']);
		const lines = css.split('\n');
		for (const line of extra.split('\n')) expect(found[0]?.message).toContain((lines.indexOf(line) + 1) + '번째 줄');
	});

	it.each([
		['font-weight: 400;', 'font-weight: 400 450;'],
		['font-stretch: normal;', 'font-stretch: 100% 112.5%;'],
		['font-style: oblique 15deg;', 'font-style: oblique 15deg 20deg;']
	])('한쪽 끝만 같은 범위는 구별한다: %s / %s', (first, second) => {
		expect(errors(themeCss({ extra: face(first, 'a') + face(second, 'b') }))).toEqual([]);
	});

	it('가족·굵기·기울기·폭이 다르거나 글자 범위를 나누면 받는다', () => {
		const extra = [
			'', 'font-weight: 700;', 'font-style: italic;', 'font-stretch: 75%;',
			'unicode-range: U+00??;', 'unicode-range: U+AC00-D7AF;'
		].map((value, i) => face(value, String(i))).join('\n');
		expect(errors(themeCss({ extra }))).toEqual([]);
	});
});

describe('theme-font-family', () => {
	it.each([
		['바로 적은 남의 가족', `${ROOT} .a { font-family: Pretendard, sans-serif; }`],
		['따옴표 가족', `${ROOT} .a { font-family: "Pretendard Variable"; }`],
		['따옴표 친 일반 이름은 가족 이름이다', `${ROOT} .a { font-family: "serif"; }`],
		['대문자 속성 이름', `${ROOT} .a { FONT-FAMILY: Pretendard; }`],
		['이스케이프한 속성 이름', `${ROOT} .a { f\\ont-family: Pretendard; }`],
		['font 줄임 속성 안', `${ROOT} .a { font: 700 20px/1.2 Pretendard, sans-serif; }`],
		['시스템 글꼴 키워드', `${ROOT} .a { font: caption; }`],
		['조건부 선언의 후보 하나만 어김', `@media (min-width: 1px) { ${ROOT} { --font-sans: Pretendard; } }`]
	])('%s', (_name, extra) => {
		expect(rules(themeCss({ extra }))).toEqual(['theme-font-family']);
	});

	it('var() 를 한 번·두 번 거친 남의 가족', () => {
		expect(rules(themeCss({ body: '--font-x: Pretendard;', extra: `${ROOT} .a { font-family: var(--font-x); }` }))).toEqual([
			'theme-font-family'
		]);
		expect(
			rules(themeCss({ body: '--font-x: var(--font-y); --font-y: Pretendard;', extra: `${ROOT} .a { font: 20px var(--font-x); }` }))
		).toEqual(['theme-font-family']);
	});

	it('선언하지 않은 이름의 대체값도 후보로 푼다', () => {
		expect(rules(themeCss({ extra: `${ROOT} .a { font-family: var(--nope, Pretendard); }` }))).toEqual([
			'theme-var',
			'theme-font-family'
		]);
	});
});

describe('theme-animation-name', () => {
	it.each([
		['\\31 s', '1s'], ['\\31s', '1s'], ['\\000031s', '1s'], ['\\32', '2'],
		['-\\31 ms', '-1ms'], ['\\2d 2s', '-2s'], ['\\+2s', '+2s'], ['\\.5s', '.5s']
	])('시간·횟수처럼 풀리는 이름 %s도 var()를 거쳐 선언을 확인한다', (escaped, name) => {
		const found = errors(themeCss({ body: '--motion: ' + escaped + '; animation: 1s var(--motion);' }));
		expect(found.map((error) => error.rule)).toEqual(['theme-animation-name']);
		expect(found[0]?.message).toContain(name);
	});

	it('수로 시작하고 단위만 이스케이프한 시간은 이름이 아니다', () => {
		expect(errors(themeCss({ body: 'animation: 1\\73  -2m\\73  3 plain__fade;' }))).toEqual([]);
	});

	it.each([
		['바로 적은 남의 이름', `${ROOT} .a { animation-name: spin; }`],
		['줄임 속성에서 이징·시간과 섞임', `${ROOT} .a { animation: 1s ease-in-out 2 alternate both spin; }`],
		['목록 가운데 하나', `${ROOT} .a { animation: ${ID}__fade 1s, spin 2s; }`],
		['-webkit- 붙은 줄임 속성', `${ROOT} .a { -webkit-animation: spin 1s; }`],
		['키프레임 이름은 대소문자를 가린다', `${ROOT} .a { animation-name: PLAIN__fade; }`]
	])('%s', (_name, extra) => {
		expect(rules(themeCss({ extra }))).toEqual(['theme-animation-name']);
	});

	it('var() 를 거친 이름', () => {
		expect(rules(themeCss({ body: '--anim: spin;', extra: `${ROOT} .a { animation: var(--anim) 1s; }` }))).toEqual([
			'theme-animation-name'
		]);
	});
});

describe('theme-root-type', () => {
	it.each([
		['font-family 없음', 'font-size: 20px; color: #000;'],
		['font-size 없음', 'font-family: var(--font-sans); color: #000;'],
		['color 없음', 'font-family: var(--font-sans); font-size: 20px;'],
		['inherit', 'font-family: var(--font-sans); font-size: 20px; color: inherit;'],
		['currentColor 는 물려받은 색이다', 'font-family: var(--font-sans); font-size: 20px; color: currentColor;'],
		['뒤의 inherit 이 이긴다', 'font-family: var(--font-sans); font-size: 20px; color: #000; color: UNSET;'],
		['font 줄임 속성의 inherit', 'font: inherit; color: #000;'],
		['대문자 !IMPORTANT 도 이긴다', 'font-family: var(--font-sans); font-size: 20px; color: inherit !IMPORTANT; color: #000;']
	])('%s', (_name, rootType) => {
		// font: inherit 처럼 한 선언이 두 속성을 물려받게 해도 한 번만 싣는다
		expect(rules(themeCss({ rootType }))).toEqual(['theme-root-type']);
	});

	it('@media 안에만 둔 것은 없는 것이다', () => {
		expect(
			rules(themeCss({ rootType: 'font-family: var(--font-sans); font-size: 20px;', extra: `@media (min-width: 1px) { ${ROOT} { color: #000; } }` }))
		).toEqual(['theme-root-type']);
	});

	it('조건부로 전역 키워드를 두어도 걸린다', () => {
		expect(rules(themeCss({ extra: `@media print { ${ROOT} { color: inherit; } }` }))).toEqual(['theme-root-type']);
	});

	it('빠진 속성마다 하나씩 싣는다', () => {
		expect(rules(themeCss({ rootType: '' }))).toEqual(['theme-root-type', 'theme-root-type', 'theme-root-type']);
	});

	it.each([
		['정상 세 선언 뒤의 all', `${ROOT_TYPE} all: unset;`, '', 'all'],
		['정상 세 선언 앞의 all', `all: revert; ${ROOT_TYPE}`, '', 'all'],
		['조건부 뿌리 규칙의 all', ROOT_TYPE, `@media print { ${ROOT} { all: initial; } }`, 'all']
	])('뿌리 규칙의 all 은 걸린다: %s', (_name, rootType, extra, property) => {
		const found = errors(themeCss({ rootType, extra }));
		expect(found.map((error) => error.rule)).toEqual(['theme-root-type']);
		expect(found[0]?.message).toContain(property);
	});

	it('무대 안 요소의 all 은 뿌리의 글자 속성을 바꾸지 않으므로 된다', () => {
		expect(errors(themeCss({ extra: `${ROOT} .a { all: unset; }` }))).toEqual([]);
	});

	it.each([
		['currentColor 별칭', '--c: currentColor;', 'color: var(--c);', '', 'currentColor'],
		['여러 단계 별칭', '--c: var(--d); --d: var(--e); --e: CURRENTCOLOR;', 'color: var(--c);', '', 'CURRENTCOLOR'],
		['조건부 선언 하나만 currentColor', '--c: #111;', 'color: var(--c);', `@media print { ${ROOT} { --c: currentColor; } }`, 'currentColor'],
		['조건부 뿌리 규칙의 별칭', '--c: currentColor;', 'color: #111;', `@media print { ${ROOT} { color: var(--c); } }`, 'currentColor'],
		['빈 글꼴 변수', '--f: ;', 'font-family: var(--f);', '', '빈 값'],
		['빈 크기 별칭', '--s: var(--t); --t: ;', 'font: var(--s);', '', '빈 값']
	])('이긴 값의 var() 를 풀어 물려받는 후보가 있으면 걸린다: %s', (_name, body, winner, extra, shown) => {
		const rootType = `font-family: var(--font-sans); font-size: 20px; color: #000; ${winner}`;
		const found = errors(themeCss({ body, rootType, extra }));
		expect(found.map((error) => error.rule)).toEqual(['theme-root-type']);
		expect(found[0]?.message).toContain(shown);
	});

	it('풀어 볼 후보가 너무 많은 값은 걸린다', () => {
		const media = Array.from({ length: 8 }, (_, i) => `@media (min-width: ${i + 1}px) { ${ROOT} { --x: #${i}00; --y: #${i}11; } }`).join('\n');
		const found = errors(themeCss({ body: '--x: #000; --y: #111; --c: var(--x) var(--y);', rootType: `${ROOT_TYPE} color: var(--c);`, extra: media }));
		expect(found.map((error) => error.rule)).toEqual(['theme-root-type']);
		expect(found[0]?.message).toContain('var(--c)');
	});

	it('정상 별칭은 된다', () => {
		expect(errors(themeCss({ body: '--c: #111; --d: var(--c);', rootType: `${ROOT_TYPE} color: var(--d);` }))).toEqual([]);
	});
});

describe('theme-contract', () => {
	it('하나 빠지면 그 이름을 적는다', () => {
		const found = errors(themeCss({ contract: CONTRACT_DECLS.replace('--spacing-4: 16px;', '') }));
		expect(found.map((error) => error.rule)).toEqual(['theme-contract']);
		expect(found[0]?.message).toContain('--spacing-4');
	});

	it('여럿 빠지면 모두 적는다', () => {
		const found = errors(themeCss({ contract: '--font-sans: serif; --font-size-base: 20px; --color-text-primary: #000;' }));
		expect(found.map((error) => error.rule)).toEqual(['theme-contract']);
		expect(found[0]?.message).toContain('--color-slide-bg');
		expect(found[0]?.message).toContain('--spacing-4');
	});

	it('@media 안에만 선언한 이름은 빠진 것이다', () => {
		const found = errors(
			themeCss({ contract: CONTRACT_DECLS.replace('--spacing-4: 16px;', ''), extra: `@media (min-width: 1px) { ${ROOT} { --spacing-4: 1px; } }` })
		);
		expect(found.map((error) => error.rule)).toEqual(['theme-contract']);
	});

	it('많이 빠지면 앞의 몇 개와 개수를 적는다', () => {
		const many = Array.from({ length: 15 }, (_, i) => `--missing-${String(i + 1).padStart(2, '0')}`);
		const found = errors(themeCss(), [...CONTRACT, ...many]);
		expect(found.map((error) => error.rule)).toEqual(['theme-contract']);
		expect(found[0]?.message).toContain('--missing-01');
		expect(found[0]?.message).not.toContain('--missing-15');
		expect(found[0]?.message).toContain('15');
	});
});

describe('theme-url', () => {
	it.each([
		['배경 그림의 url()', `${ROOT} .a { background: url(bg.png); }`],
		['대문자 URL()', `${ROOT} .a { background: URL( "bg.png" ); }`],
		['이스케이프한 url', `${ROOT} .a { background: u\\rl(bg.png); }`],
		['image-set 의 문자열', `${ROOT} .a { background: image-set("bg.png" 1x); }`],
		['원격 글꼴', `@font-face { font-family: ${ID}__x; src: url(https://example.test/x.woff2); }`],
		['// 로 시작', `@font-face { font-family: ${ID}__x; src: url(//example.test/x.woff2); }`],
		['/ 로 시작', `@font-face { font-family: ${ID}__x; src: url(/x.woff2); }`],
		['.. 로 나감', `@font-face { font-family: ${ID}__x; src: url(../shared/x.woff2); }`],
		['인코딩한 ..', `@font-face { font-family: ${ID}__x; src: url(fonts/%2E%2e/x.woff2); }`],
		['역슬래시 ..', `@font-face { font-family: ${ID}__x; src: url("fonts\\\\..\\\\..\\\\x.woff2"); }`],
		['data:', `@font-face { font-family: ${ID}__x; src: url(data:font/woff2;base64,AAAA); }`],
		['빈 값', `@font-face { font-family: ${ID}__x; src: url(); }`],
		['local()', `@font-face { font-family: ${ID}__x; src: local("Arial"); }`]
	])('%s', (_name, extra) => {
		expect(rules(themeCss({ extra }))).toEqual(['theme-url']);
	});

	it('뿌리의 사용자 정의 속성에 둔 url() 도 걸린다', () => {
		expect(rules(themeCss({ body: '--bg: url(bg.png);' }))).toEqual(['theme-url']);
	});

	// image-set()·image() 는 문자열 인자를 파일로 읽는다. 그 안의 var() 는 풀지 않고 건다
	it.each([
		['별칭 한 단계', '--art: "bg.png";', `${ROOT} .a { background: image-set(var(--art) 1x); }`],
		['여러 단계', '--art: "bg.png"; --alias: var(--art);', `${ROOT} .a { background-image: -webkit-image-set(var(--alias) 1x); }`],
		['image() 안', '--art: "bg.png";', `${ROOT} .a { list-style-image: IMAGE(var(--art)); }`],
		['대체값만 문자열', '', `${ROOT} .a { background: image-set(var(--nope, "bg.png") 1x); }`]
	])('파일을 읽는 함수 안의 var(): %s', (_name, body, extra) => {
		const found = errors(themeCss({ body, extra }));
		expect(found.map((error) => error.rule).filter((rule) => rule !== 'theme-var')).toEqual(['theme-url']);
		expect(found.find((error) => error.rule === 'theme-url')?.message).toContain('var()');
	});

	it('파일을 읽는 함수 밖의 var() 와 그 함수 안 다른 함수의 var() 는 된다', () => {
		expect(
			errors(
				themeCss({
					body: '--art: "bg.png"; --tint: #111;',
					extra: `${ROOT} .a { content: var(--art); background: image-set(linear-gradient(var(--tint), #fff) 1x); color: var(--tint); }`
				})
			)
		).toEqual([]);
	});
});

// 값 파서는 16진수 이스케이프를 끝내는 빈칸에서 낱말을 둘로 나눈다. 값은 낱말로 읽기 전에 그 이스케이프를 푼다
describe('값의 16진수 이스케이프', () => {
	it.each([
		['currentColor 별칭', { body: '--c: \\63 urrentColor;', rootType: `${ROOT_TYPE} color: var(--c);` }, 'theme-root-type'],
		['뿌리 color 의 inherit', { rootType: 'font-family: var(--font-sans); font-size: 20px; color: \\69 nherit;' }, 'theme-root-type'],
		['사용자 정의 속성의 전역 키워드', { body: '--x: \\69 nherit;' }, 'theme-keyword'],
		['허브 토큰을 부르는 var()', { extra: `${ROOT} .a { color: v\\61 r(--foreground); }` }, 'theme-var'],
		['url()', { extra: `${ROOT} .a { background: \\75 rl(x.png); }` }, 'theme-url'],
		['파일을 읽는 함수 안의 var()', { body: '--art: "image.jpg";', extra: `${ROOT} .a { background: image-set(v\\61 r(--art) 1x); }` }, 'theme-url'],
		['파일을 읽는 함수의 이름', { body: '--art: "image.jpg";', extra: `${ROOT} .a { background: \\69 mage-set(var(--art) 1x); }` }, 'theme-url'],
		// 값 파서는 낱말 사이에 붙은 주석을 값에 남긴다. 주석 안의 따옴표는 문자열을 열지 않는다
		['주석의 큰따옴표 뒤의 url()', { extra: `${ROOT} .a { background: center/*"*/u\\72 l(x.png); }` }, 'theme-url'],
		['주석의 작은따옴표 뒤의 var()', { body: '--art: "image.jpg";', extra: `${ROOT} .a { background: image-set(/*'*/v\\61 r(--art) 1x); }` }, 'theme-url']
	])('풀면 걸리는 값: %s', (_name, parts, rule) => {
		expect(rules(themeCss(parts))).toEqual([rule]);
	});

	it('문제 글에는 작성자가 적은 원문을 보인다', () => {
		const found = errors(themeCss({ extra: `@font-face { font-family: ${ID}__x; src: \\75 rl(https://example.test/x.woff2); }` }));
		expect(found.map((error) => error.rule)).toEqual(['theme-url']);
		expect(found[0]?.message).toContain('\\75 rl(https://example.test/x.woff2)');
	});

	it.each([
		['글꼴 가족 이름의 \\31 x', `@font-face { font-family: ${ID}__\\31 x; src: url(fonts/x.woff2); } ${ROOT} .a { font-family: ${ID}__\\31 x; }`],
		['문자열 안의 \\22', `${ROOT} .a { content: "\\22 inherit\\22  url(x.png) v\\61 r(--foreground)"; }`],
		// 풀린 쉼표가 가족 목록을 나누면 선언하지 않은 가족 b 가 생긴다
		['쉼표로 풀리는 이스케이프', `@font-face { font-family: ${ID}__a\\2c b; src: url(fonts/x.woff2); } ${ROOT} .a { font-family: ${ID}__a\\2c b; }`],
		// 풀린 괄호가 함수를 열면 url() 이 생긴다
		['괄호로 풀리는 이스케이프', `${ROOT} .a { content: \\75 rl\\28 x.png\\29 ; }`],
		['따옴표가 든 주석', `${ROOT} .a { color: /* "x" */ #000; margin: 1px/*"*/2px; padding: 0/*'*/; }`],
		['이스케이프가 든 주석', `${ROOT} .a { color: red/* \\75 rl(x.png) "*/; }`]
	])('판정이 그대로인 이스케이프: %s', (_name, extra) => {
		expect(errors(themeCss({ extra }))).toEqual([]);
	});

	it('키프레임 이름의 이스케이프도 풀어 읽는다', () => {
		expect(errors(themeCss({ extra: `@keyframes ${ID}__\\66 ade2 { to { opacity: 1; } } ${ROOT} .a { animation-name: ${ID}__fade2; }` }))).toEqual([]);
	});
});

describe('theme-syntax', () => {
	it('CSS 로 읽지 못하면 그것 하나만 싣고 줄 번호를 적는다', () => {
		const found = errors(`${ROOT} {\n\tcolor: red;\n.a {`);
		expect(found.map((error) => error.rule)).toEqual(['theme-syntax']);
		expect(found[0]?.message).toContain('3번째 줄');
	});

	it('읽지 못한 선택자와 규칙 밖의 선언도 걸린다', () => {
		expect(rules(themeCss({ extra: `${ROOT} .a: { color: red; }` }))).toEqual(['theme-syntax']);
		expect(rules(themeCss({ extra: 'color: red;' }))).toEqual(['theme-syntax']);
	});
});

describe('여러 규칙을 어긴 테마', () => {
	it('문제를 모두 싣는다', () => {
		const found = new Set(
			rules(themeCss({ extra: `@import "x.css";\n.dark ${ROOT} .a { color: var(--foreground); --scene-x: 1px; background: url(a.png); }` }))
		);
		expect(found).toEqual(
			new Set(['theme-at-rule', 'theme-selector', 'theme-var', 'theme-var-place', 'theme-scene-var', 'theme-url'])
		);
	});
});

describe('계획의 시험용 테마 열하나가 뜻하는 꼴', () => {
	it.each([
		['escape-ancestor', { extra: `.dark ${ROOT} .caption { color: red; }` }, 'theme-selector'],
		['escape-sibling', { extra: `${ROOT} ~ .caption { color: red; }` }, 'theme-selector'],
		['escape-is', { extra: `${ROOT} :is(.dark .caption) { color: red; }` }, 'theme-selector'],
		['escape-has', { extra: `${ROOT} :has(.caption) { color: red; }` }, 'theme-selector'],
		['hub-token', { extra: `${ROOT} .caption { color: var(--foreground); }` }, 'theme-var'],
		['inherit-alias', { body: '--foreground: inherit;', extra: `${ROOT} .caption { color: var(--foreground); }` }, 'theme-keyword'],
		['cycle', { body: '--a: var(--b); --b: var(--a);' }, 'theme-var'],
		['at-import', { extra: '@import url("other.css");' }, 'theme-at-rule'],
		['scene-var', { body: '--scene-accent: red;' }, 'theme-scene-var'],
		['font-alias', { body: '--font-hub: Pretendard Variable;', extra: `${ROOT} .caption { font-family: var(--font-hub); }` }, 'theme-font-family'],
		['keyframes-alias', { body: '--anim-hub: spin;', extra: `${ROOT} .caption { animation: var(--anim-hub) 1s linear infinite; }` }, 'theme-animation-name']
	] satisfies [string, Parts, string][])('%s', (_name, parts, rule) => {
		expect(rules(themeCss(parts))).toEqual([rule]);
	});
});

describe('JSON 으로 바꾸기', () => {
	it('rule, theme, 줄 번호와 걸린 글이 든 message', () => {
		const css = `${ROOT} {\n\tcolor: red;\n}\n.dark ${ROOT} .a {\n\tcolor: var(--foreground);\n}`;
		const found = errors(css, []);
		const selector = found.find((error) => error.rule === 'theme-selector');
		expect(selector?.theme).toBe(ID);
		expect(selector?.message).toContain('4번째 줄');
		expect(selector?.message).toContain(`.dark ${ROOT} .a`);
		const variable = found.find((error) => error.rule === 'theme-var');
		expect(variable?.message).toContain('5번째 줄');
		expect(variable?.message).toContain('--foreground');
	});

	it('세대 빌드가 찾지 못한 글꼴 파일은 theme-font-file 이고 message 에 그 경로를 적는다', () => {
		const missing = new ThemeFontFileMissing(ThemeName.of(ID), FontFile.of('fonts/none.woff2'));
		expect(themeErrorsJson([missing])).toEqual([
			{
				theme: ID,
				rule: 'theme-font-file',
				message:
					'@font-face 의 src 가 부르는 글꼴 파일이 테마 폴더에 없다: fonts/none.woff2. 테마 폴더 안의 파일을 가리킨다(폴더, . 으로 시작하는 폴더 안의 파일, node_modules 안의 파일은 세대에 들지 않는다)'
			}
		]);
	});
});

describe('글꼴 파일 목록', () => {
	it('@font-face 의 src 가 가리키는 상대 경로를 겹치지 않게 모은다', () => {
		const read = readThemeCss(
			themeCss({
				extra: `@font-face { font-family: ${ID}__b; src: url("fonts/b.woff2") format("woff2"), url(fonts/b.woff); }
				@font-face { font-family: ${ID}__c; src: url(fonts/sans.woff2), url(https://example.test/c.woff2); }`
			})
		);
		expect(read).toBeInstanceOf(ThemeSheet);
		const files = read instanceof ThemeSheet ? themeFontFiles(read).map((file) => file.path) : [];
		expect(files).toEqual(['fonts/sans.woff2', 'fonts/b.woff2', 'fonts/b.woff']);
	});
});

describe(':nth-child 의 of S 를 주석·이스케이프와 함께 읽는다', () => {
	it.each([
		['of 앞의 주석', `${ROOT} :nth-child(2/**/of .dark .x) {}`],
		['of 뒤의 주석', `${ROOT} :nth-child(2 of/**/.dark .x) {}`],
		['이스케이프한 of', `${ROOT} :nth-child(2 o\\66  .dark .x) {}`],
		['of 뒤에 빈칸 없음', `${ROOT} :nth-child(2 of.dark .x) {}`],
		['nth-last-child 의 주석', `${ROOT} :nth-last-child(odd/**/of .dark .x) {}`]
	])('%s 안의 결합자가 걸린다', (_name, extra) => {
		expect(rules(themeCss({ extra }))).toEqual(['theme-selector']);
	});

	it.each([
		['2n+1', `${ROOT} :nth-child(2n+1) {}`],
		['even', `${ROOT} :nth-child(even) {}`],
		['-n + 3', `${ROOT} :nth-child(-n + 3) {}`],
		['2 of .a', `${ROOT} :nth-child(2 of .a) {}`],
		['2 OF .a, .b', `${ROOT} :nth-child(2 OF .a, .b) {}`],
		['주석이 낀 2n /* c */ + 1', `${ROOT} :nth-child(2n /* c */ + 1) {}`]
	])('%s 는 지난다', (_name, extra) => {
		expect(rules(themeCss({ extra }))).toEqual([]);
	});

	it.each([
		['An+B 뒤가 of 가 아님', `${ROOT} :nth-child(2 foo .dark .x) {}`],
		['An+B 뒤에 바로 선택자', `${ROOT} :nth-child(2n+1 .dark .x) {}`],
		['An+B 없이 선택자', `${ROOT} :nth-child(.dark .x) {}`],
		['of 로 시작하는 다른 낱말', `${ROOT} :nth-child(2 offset .x) {}`],
		['of 뒤가 비었음', `${ROOT} :nth-child(2 of /* x */) {}`]
	])('%s 는 막는다', (_name, extra) => {
		expect(rules(themeCss({ extra }))).toEqual(['theme-syntax']);
	});
});

describe('글꼴 src 의 경로는 정해 둔 글자만 받는다', () => {
	const face = (source: string): string => `@font-face { font-family: ${ID}__x; src: ${source}; }`;

	it.each([
		['앞의 제어문자 뒤 원격 주소', 'url("\\1 https://evil.test/x.woff2")'],
		['탭으로 가른 스킴', 'url("ht\\9 tps://evil.test/x.woff2")'],
		['앞의 제어문자 뒤 절대 경로', 'url("\\1 /abs/x.woff2")'],
		['탭으로 가른 ..', 'url("fonts/.\\9 ./x.woff2")'],
		['인코딩한 ../', 'url(fonts/%2e%2e%2f%2e%2e%2fx.woff2)'],
		['빈칸', 'url("fonts/my font.woff2")'],
		['한글', 'url("fonts/한글.woff2")'],
		['%20', 'url(fonts/a%20b.woff2)'],
		['. 조각', 'url(fonts/./a.woff2)'],
		['빈 조각', 'url(fonts//a.woff2)'],
		['끝의 /', 'url(fonts/)'],
		['앞의 빈칸', 'url(" fonts/a.woff2")']
	])('%s', (_name, source) => {
		const found = errors(themeCss({ extra: face(source) }));
		expect(found.map((error) => error.rule)).toEqual(['theme-url']);
		expect(found[0]?.message).toContain('영문자·숫자');
	});

	it.each([
		['fonts/a.woff2', 'url(fonts/a.woff2)'],
		['./fonts/sub/a-b_c.1.woff2', 'url("./fonts/sub/a-b_c.1.woff2") format("woff2")'],
		['괄호 안 빈칸', 'url( fonts/a.woff2 )']
	])('%s 는 지난다', (_name, source) => {
		expect(rules(themeCss({ extra: face(source) }))).toEqual([]);
	});

	it('글꼴 파일 목록은 통과한 경로만 맨 앞의 ./ 를 떼고 한 번씩 낸다', () => {
		const read = readThemeCss(
			themeCss({
				extra: `${face('url(./a.woff2), url(a.woff2), url("\\1 https://evil.test/x.woff2")')}
				${face('url("./fonts/sub/a-b_c.1.woff2"), url(fonts/a%20b.woff2)')}`
			})
		);
		const files = read instanceof ThemeSheet ? themeFontFiles(read).map((file) => file.path) : [];
		expect(files).toEqual(['fonts/sans.woff2', 'a.woff2', 'fonts/sub/a-b_c.1.woff2']);
	});
});

describe('계약의 글꼴 가족 변수', () => {
	const FONT_VARIABLES = ['--font-heading'];
	const ruleList = (parts: Parts): string[] => errors(themeCss(parts), CONTRACT, FONT_VARIABLES).map((error) => error.rule);

	it('테마가 스스로 쓰지 않는 글꼴 변수의 남의 가족이 걸리고, 메시지에 변수 이름을 적는다', () => {
		const found = errors(themeCss({ body: '--font-heading: Pretendard Variable;' }), CONTRACT, FONT_VARIABLES);
		expect(found.map((error) => error.rule)).toEqual(['theme-font-family']);
		expect(found[0]?.message).toContain('--font-heading');
		expect(found[0]?.message).toContain('Pretendard Variable');
	});

	it('조건부 뿌리 규칙의 후보와 var() 로 거친 남의 가족도 걸린다', () => {
		expect(
			ruleList({ body: `--font-heading: "${ID}__sans";`, extra: `@media print { ${ROOT} { --font-heading: Pretendard; } }` })
		).toEqual(['theme-font-family']);
		expect(ruleList({ body: '--font-x: Pretendard; --font-heading: var(--font-x);' })).toEqual(['theme-font-family']);
	});

	it.each([
		['제 가족과 일반 가족', `--font-heading: "${ID}__sans", serif;`],
		['일반 가족 하나', '--font-heading: serif;'],
		['var() 로 제 가족 변수', '--font-heading: var(--font-sans);']
	])('%s 는 지난다', (_name, body) => {
		expect(ruleList({ body })).toEqual([]);
	});

	it('목록에 있으나 선언하지 않은 이름은 이 규칙이 다루지 않는다', () => {
		expect(ruleList({})).toEqual([]);
	});

	it('목록이 비면 지금과 같다', () => {
		expect(rules(themeCss({ body: '--font-heading: Pretendard Variable;' }))).toEqual([]);
	});
});

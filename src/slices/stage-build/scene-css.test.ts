import { describe, expect, it } from 'vitest';
import { SceneName, SourcePath } from './generation.values.ts';
import { sceneCssProblems } from './scene-css.decide.ts';
import { checkSceneCss, readSvelteSheet, sceneClassNames, sceneScopeName } from './scene-css.server.ts';
import {
	CompiledStyle,
	PlainCssSheet,
	SceneCssAtRule,
	SceneCssFontForeign,
	SceneCssFontUnresolved,
	SceneCssGlobalKeyframes,
	SceneCssGlobalOutside,
	SceneCssKeyframesForeign,
	SceneCssKeyframesIndirect,
	SceneCssMarkupStyle,
	SceneCssPropertyForeign,
	SceneCssSelectorOutside,
	SceneCssStyleInScript,
	SceneCssSystemFont,
	SceneCssUnreadable,
	SceneCssVarUnknown,
	SceneFontFace,
	SceneRelativeUnit,
	SvelteStyleSheet,
	type SceneCssProblem,
	type SceneStyleSheet
} from './scene-css.model.ts';
import { ThemeSheet } from './theme-css.model.ts';
import { readThemeCss } from './theme-css.server.ts';
import { ClassPart, PropertyName } from './theme-css.values.ts';

// 장면 CSS 검사(허브 화면 계획 10절 '장면 CSS'). 계약은 시험이 고른 몇 이름이다. 배선은 scene-kit 의 THEME_CONTRACT 와
// THEME_FONT_FAMILY_NAMES 를 넘긴다.
const names = (...raw: string[]): PropertyName[] => raw.map((name) => PropertyName.of(name));
const FONT_VARIABLES = names('--font-sans', '--font-heading', '--font-mono');
const CONTRACT = [...FONT_VARIABLES, ...names('--color-accent', '--color-text-primary', '--spacing-4', '--transition-fast')];

// 선택자의 범위는 Svelte 가 낸 CSS 로 본다. 이 꼴의 시트는 낸 CSS 가 비어 범위 판정을 받지 않는다(아래 「장면 밖에 닿는 선택자」가 본다)
const svelte = (file: string, css: string, styleVars: string[] = []): SvelteStyleSheet =>
	new SvelteStyleSheet(
		SourcePath.of(file),
		readThemeCss(css),
		names(...styleVars),
		new CompiledStyle(readThemeCss(''), ClassPart.of('s'), []),
		[],
		[]
	);
const plain = (file: string, css: string): PlainCssSheet => new PlainCssSheet(SourcePath.of(file), readThemeCss(css), []);

const check = (...sheets: SceneStyleSheet[]): SceneCssProblem[] =>
	sceneCssProblems(SceneName.of('probe'), sheets, CONTRACT, FONT_VARIABLES);

/** 문제를 [규칙 갈래, 짚은 글, 줄] 로 줄인다 */
const brief = (problems: readonly SceneCssProblem[]): [string, string, number][] =>
	problems.map((problem) => {
		if (problem instanceof SceneCssVarUnknown) return ['var', problem.name.text, problem.line.number];
		if (problem instanceof SceneCssFontForeign) return ['font', problem.family.text, problem.line.number];
		if (problem instanceof SceneCssSystemFont) return ['system-font', problem.keyword.text, problem.line.number];
		if (problem instanceof SceneCssFontUnresolved) return ['font-unresolved', problem.value.text, problem.line.number];
		if (problem instanceof SceneCssKeyframesForeign) return ['keyframes', problem.name.text, problem.line.number];
		if (problem instanceof SceneCssKeyframesIndirect) return ['keyframes-var', problem.value.text, problem.line.number];
		if (problem instanceof SceneCssGlobalOutside) return ['global', problem.selector.text, problem.line.number];
		if (problem instanceof SceneCssSelectorOutside) return ['selector', problem.selector.text, problem.line.number];
		if (problem instanceof SceneCssMarkupStyle) return ['markup-style', '', problem.line.number];
		if (problem instanceof SceneCssStyleInScript) return ['style-in-script', '', problem.line.number];
		if (problem instanceof SceneCssPropertyForeign) return ['property', problem.name.text, problem.line.number];
		if (problem instanceof SceneCssAtRule) return ['at-rule', problem.name.text, problem.line.number];
		if (problem instanceof SceneCssGlobalKeyframes) return ['global-keyframes', problem.name.text, problem.line.number];
		if (problem instanceof SceneFontFace) return ['font-face', '', problem.line.number];
		if (problem instanceof SceneRelativeUnit) return ['unit', problem.value.text, problem.line.number];
		if (problem instanceof SceneCssUnreadable) return ['unreadable', problem.detail.text, problem.line.number];
		const unreachable: never = problem;
		return unreachable;
	});

const lines = (...rows: string[]): string => rows.join('\n');

describe('sceneCssProblems', () => {
	it('var() 는 THEME_CONTRACT 의 이름이나 그 장면이 선언한 --scene-* 만 부른다', () => {
		const main = svelte(
			'Scene.svelte',
			lines(
				'.a { color: var(--color-accent); padding: var(--scene-gap); --scene-gap: 4px; }',
				'.b { margin: var(--scene-pad); gap: var(--scene-shared); }',
				'.c { border-color: var(--hub-line); }',
				'.d { width: calc(var(--scene-w, var(--brand-x)) * 1px); }',
				'.e { --foo: 1px; top: var(--foo); }',
				'.f { left: var(--scene-index); }'
			),
			// style: 지시자로 선언한 이름도 그 장면이 선언한 것이다
			['--scene-pad']
		);
		// 같은 장면의 다른 파일이 선언한 --scene-* 도 받는다
		const part = svelte('Part.svelte', '.p { --scene-shared: 8px; }', ['--scene-index']);
		expect(brief(check(main, part))).toEqual([
			['var', '--hub-line', 3],
			['var', '--scene-w', 4],
			['var', '--brand-x', 4],
			['var', '--foo', 5]
		]);
		// 다른 장면이 선언한 이름은 이 장면의 것이 아니다
		expect(brief(check(svelte('Scene.svelte', '.a { gap: var(--scene-shared); }')))).toEqual([['var', '--scene-shared', 1]]);
	});

	it('font-family 와 font 는 테마 글꼴 변수와 일반 가족만, --scene-* 를 거친 값도 풀어서 본다', () => {
		const sheet = svelte(
			'Scene.svelte',
			lines(
				'.a { font-family: var(--font-heading); }',
				'.b { font-family: var(--font-mono), monospace; }',
				'.c { font-family: Arial, sans-serif; }',
				'.d { font-family: var(--scene-face); --scene-face: var(--font-sans); }',
				".e { font-family: var(--scene-bad); --scene-bad: 'Helvetica Neue'; }",
				'.f { font: 600 24px/1.2 var(--font-sans); }',
				'.g { font: bold 24px Georgia; }',
				'.h { font: caption; }',
				'.i { font-family: var(--scene-live); }',
				'.j { font-family: var(--color-accent); }',
				'.k { font: var(--scene-type); --scene-type: 24px var(--font-mono); }',
				'.l { font-family: inherit; }',
				'.m { font-family: "sans-serif"; }',
				'.n { font: 24px/1.2; }'
			),
			// style: 지시자의 값은 식이라 풀 수 없다
			['--scene-live']
		);
		expect(brief(check(sheet))).toEqual([
			['font', 'Arial', 3],
			['font', 'Helvetica Neue', 5],
			['font', 'Georgia', 7],
			['system-font', 'caption', 8],
			['font-unresolved', 'var(--scene-live)', 9],
			['font', 'var(--color-accent)', 10],
			// 따옴표를 친 이름은 일반 가족이 아니라 그 이름의 가족이다
			['font', 'sans-serif', 13],
			['font-unresolved', '24px/1.2', 14]
		]);
	});

	it('이스케이프한 숫자로 시작하는 이름은 시간·치수·횟수로 보지 않는다', () => {
		const sheet = plain('motion.css', lines(
			'.a { animation: 1s \\31 s; }',
			'.b { animation: 1s \\32; }',
			'.c { animation: 1\\73  \\31 rem; }',
			'@keyframes \\31 rem { to { opacity: 1; } }',
			'.d { width: 1\\72 em; }',
			'.e { font: 10px \\31 px; }'
		));
		expect(brief(check(sheet))).toEqual([
			['keyframes', '1s', 1],
			['keyframes', '2', 2],
			['unit', '1rem', 5],
			['font', '1px', 6]
		]);
	});

	it('animation-name 과 animation 은 그 장면의 @keyframes 이름을 바로 적는다', () => {
		const sheet = svelte(
			'Scene.svelte',
			lines(
				'.a { animation: pulse 1s linear infinite; }',
				'.b { animation-name: pulse, glow; }',
				'.c { animation: var(--scene-anim); --scene-anim: pulse 1s; }',
				'.d { animation-name: var(--scene-name); --scene-name: pulse; }',
				'.e { animation: pulse var(--scene-dur) linear; --scene-dur: 2s; }',
				'.f { animation: none; animation-name: none; }',
				'.g { animation: pulse var(--transition-fast); }',
				'@keyframes pulse { from { opacity: 0; } to { opacity: 1; } }'
			)
		);
		// glow 는 같은 장면의 다른 컴포넌트에 있다. Svelte 는 @keyframes 이름을 그 컴포넌트 안에서만 바꾸므로 부를 수 없다
		const other = svelte('Glow.svelte', '@keyframes glow { to { opacity: 0; } }');
		expect(brief(check(sheet, other))).toEqual([
			['keyframes', 'glow', 2],
			['keyframes-var', 'var(--scene-anim)', 3],
			['keyframes-var', 'var(--scene-name)', 4]
		]);
		// .css 파일도 그 파일의 @keyframes 만 부른다
		expect(brief(check(plain('motion.css', '.a { animation: spin 1s; }\n@keyframes turn { to { rotate: 1turn; } }')))).toEqual([
			['keyframes', 'spin', 1]
		]);
	});

	it('장면 폴더 .css 파일의 선택자는 장면의 요소(클래스)에서 시작한다', () => {
		// .css 파일에는 범위가 붙지 않는다. 플레이어 문서에는 여러 장면의 CSS 가 함께 실린다
		const sheet = plain(
			'extra.css',
			lines(
				'body { margin: 0; }',
				'h1 { color: red; }',
				'* { box-sizing: border-box; }',
				':root { --scene-x: 1px; }',
				':host { color: red; }',
				'.card h1, p { color: red; }',
				'.card { color: red; }',
				'.card > h1 + p { color: red; }',
				'h1.title:hover { color: red; }',
				'.card { & h1 { color: red; } }',
				'@media (min-width: 1px) { div { color: red; } }',
				'#main { color: red; }',
				'[data-x] .card { color: red; }',
				// CSS 모듈이 이름을 주고받는 규칙은 요소를 고르지 않는다. 다른 것과 묶이면 그 선택자는 본다
				':import("./y.css") { i_b: b; }',
				':export { x: 1; }',
				':export, p { color: red; }'
			)
		);
		expect(brief(check(sheet))).toEqual([
			['selector', 'body', 1],
			['selector', 'h1', 2],
			['selector', '*', 3],
			['selector', ':root', 4],
			['selector', ':host', 5],
			['selector', 'p', 6],
			['selector', 'div', 11],
			['selector', '#main', 12],
			['selector', '[data-x] .card', 13],
			['selector', 'p', 16]
		]);
	});

	it('@font-face 는 쓰지 않는다', () => {
		const sheet = svelte(
			'Scene.svelte',
			lines(
				"@font-face { font-family: x; src: url('x.woff2'); }",
				"@media (min-width: 1px) { @font-face { font-family: y; src: url('y.woff2'); } }",
				'.q { @font-face { font-family: z; } }'
			)
		);
		expect(brief(check(sheet))).toEqual([
			['font-face', '', 1],
			['font-face', '', 2],
			['font-face', '', 3]
		]);
		// .css 파일의 @font-face 도 같다
		expect(brief(check(plain('fonts.css', "@font-face { font-family: x; src: url('x.woff2'); }")))).toEqual([['font-face', '', 1]]);
	});

	it('vw·vh·rem·em 을 거절한다', () => {
		const sheet = svelte(
			'Scene.svelte',
			lines(
				'.a { width: 10vw; height: 5VH; }',
				'.b { font-size: 1.5rem; margin: 2em; }',
				'.c { padding: calc(1em + 4px); --scene-gap: 3EM; inset: 10dvh 1vmin; }',
				'.d { gap: 12px; line-height: 1.5; top: 50%; rotate: 1turn; transition: opacity 300ms; }',
				'.e { width: 1\\65 m; }',
				'@keyframes slide { from { left: 2vw; } to { left: 0; } }'
			)
		);
		expect(brief(check(sheet))).toEqual([
			['unit', '10vw', 1],
			['unit', '5VH', 1],
			['unit', '1.5rem', 2],
			['unit', '2em', 2],
			['unit', '1em', 3],
			['unit', '3EM', 3],
			['unit', '10dvh', 3],
			['unit', '1vmin', 3],
			// 이스케이프로 적어도 푼 낱말로 본다
			['unit', '1em', 5],
			['unit', '2vw', 6]
		]);
	});

	it('읽지 못한 CSS 는 그 까닭과 줄로 알린다', () => {
		expect(brief(check(svelte('Scene.svelte', '.a { color: red;')))).toEqual([['unreadable', 'Unclosed block', 1]]);
	});
});

// :global 판정은 Svelte 가 실제로 낸 선택자를 본다. 마크업에 맞는 요소가 없는 규칙은 Svelte 가 지우므로(실리지 않는다),
// 표의 선택자가 고르는 클래스와 요소를 마크업에 둔다.
const SCOPE_MARKUP =
	'<section><div class="root"><div class="child x"><p class="a"><span class="y"></span></p><q></q><i></i></div>' +
	'<p class="w"></p><div class="on"></div></div><p></p></section>';
const SCENE_DIR = '/hub/scenes/probe';
const CONTRACT_JSON = { names: CONTRACT.map((name) => name.text), defaults: { '--chart-legend-color': 'var(--color-accent)' }, fontFamilies: FONT_VARIABLES.map((name) => name.text) };

const sceneText = (markup: string, css: string): string => lines(markup, '', '<style>', css, '</style>', '');
/** 마크업과 <style> 을 둔 Svelte 장면 하나를 실제 컴파일러를 거쳐 검사한다 */
const checkScene = (markup: string, css: string): Promise<SceneCssProblem[]> =>
	checkSceneCss(
		[{ id: 'probe', dir: SCENE_DIR }],
		new Map([[`${SCENE_DIR}/Scene.svelte`, Buffer.from(sceneText(markup, css))]]),
		CONTRACT_JSON
	);
/** Svelte 가 낸 CSS 에 살아 있는 스타일 규칙의 수. 쓰이지 않아 주석으로 지운 규칙은 세지 않는다 */
const liveRules = async (markup: string, css: string): Promise<number> => {
	const sheet = await readSvelteSheet(`${SCENE_DIR}/Scene.svelte`, sceneText(markup, css));
	const compiled = sheet?.compiled;
	return compiled instanceof CompiledStyle && compiled.read instanceof ThemeSheet ? compiled.read.styleRules.length : 0;
};
/** <style> 의 첫 줄 */
const STYLE_LINE = 4;

/** 문제가 없으면 통과, 모두 그 줄의 장면 밖 선택자면 거절이다. 그 밖이면 문제를 그대로 보인다 */
const verdictOf = (problems: readonly SceneCssProblem[]): string => {
	if (problems.length === 0) return '통과';
	const outside = problems.every(
		(problem) =>
			(problem instanceof SceneCssGlobalOutside || problem instanceof SceneCssSelectorOutside) && problem.line.number === STYLE_LINE
	);
	return outside ? '거절' : JSON.stringify(brief(problems));
};

describe('장면 밖에 닿는 선택자', () => {
	it(':global 은 장면 뿌리 안에서만, @font-face 는 쓰지 않는다', async () => {
		const problems = await checkScene(
			SCOPE_MARKUP,
			lines(
				'.root :global(.x) { color: red; }',
				'.root { :global { .y { color: red; } } }',
				'.root:global(.z) { color: red; }',
				':global(body) { margin: 0; }',
				':global(.ph-theme) .w { color: red; }',
				'@keyframes -global-spin { to { rotate: 1turn; } }',
				"@font-face { font-family: x; src: url('x.woff2'); }"
			)
		);
		// 선택자는 Svelte 가 낸 꼴에서 범위 클래스를 뺀 것이다
		expect(brief(problems)).toEqual([
			['global', 'body', 7],
			['global', '.ph-theme .w', 8],
			['global-keyframes', '-global-spin', 9],
			['font-face', '', 10]
		]);
	});

	// 칸마다 그 선택자 하나를 실제 컴파일러에 넣는다. {} 는 { color: red; } 다
	it.each([
		// 장면 요소의 자손·자식과 그 형제는 장면 안이다
		['.root > :global(p) + :global(p) {}', '통과'],
		['.root :global(.a) ~ :global(.b) {}', '통과'],
		['div:global(.on) {}', '통과'],
		['.root :where(:global(.x)) {}', '통과'],
		['.root:not(:global(.x)) {}', '통과'],
		['.a:hover {}', '통과'],
		['.root > .child + :global(p) {}', '통과'],
		[':hover :global(p) {}', '통과'],
		// 범위가 붙지 않은 요소가 맨 앞이거나, 장면 맨 위 요소의 형제다
		[':where(:global(*)) {}', '거절'],
		[':global(body):hover {}', '거절'],
		[':is(:global(html), .x) .y {}', '거절'],
		['.root + :global(div) {}', '거절'],
		['.root ~ :global(.x) {}', '거절'],
		[':root :global(*) {}', '거절'],
		[':host :global(p) {}', '거절'],
		// :global() 안의 결합자는 바깥 선택자로 펴진다(.root.x + div, .root.a.x + div, .root + p)
		['.root:global(.x + div) {}', '거절'],
		['.root :global(.a + .b) {}', '통과'],
		['.root:global(.a):global(.x + div) {}', '거절'],
		['.root :global(+ p) {}', '거절'],
		['.root :global(> p) {}', '통과'],
		// :global() 의 선택자 목록은 목록 그대로 펴진다(.root { .a, + p })
		['.root { :global(.a, + p) {} }', '거절'],
		['.root { :global(i, ~ p) {} }', '거절'],
		// 괄호 없는 :global 은 앞의 결합자와 함께 지워지고 뒤가 모두 전역이 된다
		['.root :global { p {} }', '통과'],
		['.root :global .a + p {}', '통과'],
		['.root :global { + p {} }', '거절'],
		['.root :global.x + p {}', '거절'],
		['.root :global ~ p {}', '거절'],
		[':global .a {}', '거절'],
		// 괄호 없는 :global 블록 안의 규칙은 & 밖의 요소가 모두 전역이다(body .root + p)
		['.root :global { body & + p {} }', '거절'],
		['.root { :global { body & ~ p {} } }', '거절'],
		['.root :global { .y& p {} }', '통과'],
		['.root :global { .y& + p {} }', '거절'],
		// :global() 블록 안의 규칙에는 범위가 붙는다(section.s :is(.root.s .x) + p.s)
		['.root :global(.x) { section & + p {} }', '통과'],
		// & 를 다른 선택자와 묶거나 부정하면 장면 요소라는 보장이 없다
		['.root :global { :is(&, p) {} }', '거절'],
		['.root :global { :not(&) {} }', '거절'],
		['.root :global { :where(&) p {} }', '통과'],
		// :is()·:where() 의 인자가 모두 장면 안이면 장면 요소이고, 모두 확실히 안쪽이면 확실히 안쪽이다
		['.root :global { :is(& p) {} }', '통과'],
		['.root :global { :where(& > p) {} }', '통과'],
		['.root :global { :is(& p, & > q) + i {} }', '통과'],
		['.root :global { :is(& + p) {} }', '거절'],
		['.root :global { :is(& p, q) {} }', '거절'],
		['.root :global { :where(&) + p {} }', '거절'],
		['.root :global { :is(&) :is(&) + p {} }', '통과'],
		['.root :global { :is(&) > :where(&) ~ p {} }', '통과'],
		['.root :global { :is(&) + :is(&) + p {} }', '거절'],
		['.root :global { :is(&) :is(& p, q) {} }', '통과'],
		['.root :global { :is(&) :not(&) {} }', '통과'],
		// 장면 요소 아래의 자리는 의사 클래스의 인자가 장면 밖 요소를 조건으로 불러도 장면 요소만 고른다
		['.root :global { :is(&) :is(body &) {} }', '통과'],
		['.root :global { :is(&) :not(body &) {} }', '통과'],
		['.root :global { :is(&) :is(:where(body &)) {} }', '통과'],
		['.root :global { :is(&) :not(:is(body &)) {} }', '통과'],
		['.root :global { :is(&) :is(body p) {} }', '통과'],
		['.root :is(:global(body) p) {}', '통과'],
		['.root :is(.a p) {}', '통과'],
		['.root:not(body .x) {}', '통과'],
		// :has() 의 인자는 조건이다. 스타일은 앵커인 장면 요소에만 닿는다
		['.root:has(:global(p) span) {}', '통과'],
		['.root:has(> :global(p)) {}', '통과'],
		['.root .x:has(~ :global(p)) {}', '통과'],
		['.root:has(+ :global(p)) {}', '통과'],
		['.root:has(:global(+ p)) {}', '통과'],
		['.root:has(:global(~ p)) {}', '통과'],
		['.root .x:has(:global(+ p)) {}', '통과'],
		['.root:has(:global(> p)) {}', '통과'],
		// :is()·:where() 안의 :root·:host 에는 Svelte 가 범위를 붙이지 않는다
		[':is(:root) :global(p) {}', '거절'],
		[':where(:root) :global(*) {}', '거절'],
		[':is(:host) :global(p) {}', '거절'],
		['.root { :is(&, :root) :global(p) {} }', '거절'],
		// Svelte 는 ::view-transition-* 을 :root 처럼 전역으로 둔다
		['::view-transition-old(root) { animation: none; }', '거절'],
		['::view-transition-group(*) { animation-duration: 2s; }', '거절'],
		// 장면 밖 조상을 조건으로 거는 것도 :global 이 장면의 요소 아래에 있지 않다
		[':global(body) .root {}', '거절'],
		[':is(:global(body) .root) {}', '거절'],
		[':where(:global(.dark) .root) {}', '거절']
	])('%s 는 %s', async (rule, verdict) => {
		const css = rule.replaceAll('{}', '{ color: red; }');
		const problems = await checkScene(SCOPE_MARKUP, css);
		expect(verdictOf(problems)).toBe(verdict);
		// 통과는 Svelte 가 그 규칙을 지워서가 아니다
		if (verdict === '통과') expect(await liveRules(SCOPE_MARKUP, css)).toBeGreaterThan(0);
	});

	it('마크업에 맞는 요소가 없는 규칙은 Svelte 가 지워 살아 있는 규칙으로 세지 않는다', async () => {
		expect(await liveRules(SCOPE_MARKUP, '.nowhere { color: red; }')).toBe(0);
		expect(await liveRules(SCOPE_MARKUP, '.root { color: red; }')).toBe(1);
	});

	it('Svelte 가 컴파일하지 못한 <style> 은 그 까닭과 줄로 알린다', async () => {
		const problems = await checkScene(SCOPE_MARKUP, '.root ~ :global(.x) .y { color: red; }');
		expect(brief(problems).map(([kind, , line]) => [kind, line])).toEqual([['unreadable', STYLE_LINE]]);
	});

	it('마크업 안의 <style> 은 범위가 붙지 않아 거절한다', async () => {
		// 요소·블록·<svelte:head> 안의 <style> 은 Svelte 가 그대로 문서에 넣는다
		const markups = [
			'<div class="root"><style>body { margin: 0; width: 10vw; font-family: Arial; }</style></div>',
			'<svelte:head><style>body { margin: 0; width: 10vw; }</style></svelte:head>',
			'{#if true}<style>:root { --color-accent: red; }</style>{/if}',
			// 태그 이름의 대소문자는 가리지 않는다
			'<div><sTyle>p</sTyle></div>',
			// 정적으로 읽히는 태그 이름과 HTML 조각
			'<svelte:element this="style">{"body {color:red}"}</svelte:element>',
			"<svelte:element this={'style'}></svelte:element>",
			'<svelte:element this={"STYLE"}></svelte:element>',
			'<svelte:element this={`style`}></svelte:element>',
			'{@html "<style>body {color:red}</style>"}',
			"{@html '<STYLE media=\"all\">body {color:red}</STYLE>'}",
			'{@html `<b>x</b><style>${"body"} {color:red}</style>`}',
			'{@html "<style/>"}',
			// 타입만 붙인 식은 컴파일하면 그 리터럴이다
			"<svelte:element this={'style' as const}></svelte:element>",
			'{@html "<style>body {color:red}</style>" as const}',
			'{@html ("<style>x</style>" satisfies string)}',
			// 글에 여는 태그 꼴이 있으면 거절하는 쪽이다
			'{@html "스타일은 <style> 을 쓰지 않는다"}'
		];
		for (const markup of markups) {
			const problems = await checkScene(lines('<script lang="ts"></script>', markup, '<p class="root">x</p>'), '.root { color: red; }');
			expect(brief(problems), markup).toEqual([['markup-style', '', 2]]);
		}
		// 스타일이 아닌 요소와 HTML 조각은 막지 않는다
		const allowed = [
			'{@html "<b>x</b>"}',
			'{@html "<styles>x</styles>"}',
			'<svelte:element this="div"></svelte:element>',
			"<svelte:element this={'div'}></svelte:element>"
		];
		for (const markup of allowed) {
			const problems = await checkScene(lines('<p class="root">x</p>', markup), '.root { color: red; }');
			expect(brief(problems), markup).toEqual([]);
		}
		// 맨 위 <style> 이 없는 파일도 본다
		const only = await checkSceneCss(
			[{ id: 'probe', dir: SCENE_DIR }],
			new Map([[`${SCENE_DIR}/Part.svelte`, Buffer.from('<p>x</p>\n<div><style>p { color: red; }</style></div>\n')]]),
			CONTRACT_JSON
		);
		expect(brief(only)).toEqual([['markup-style', '', 2]]);
	});

	it.each([['<svelte:options css="injected" />'], ['<svelte:options customElement="x-card" />']])(
		'%s 처럼 스타일을 스크립트에 실으면 범위를 검사할 수 없어 거절한다',
		async (options) => {
			// Svelte 는 낸 CSS 를 따로 주지 않고 스크립트가 문서에 붙인다
			const problems = await checkSceneCss(
				[{ id: 'probe', dir: SCENE_DIR }],
				new Map([[`${SCENE_DIR}/Scene.svelte`, Buffer.from(lines('<p>x</p>', options, '<style>:global(body) { color: red; }</style>', ''))]]),
				CONTRACT_JSON
			);
			expect(brief(problems)).toEqual([['style-in-script', '', 2]]);
		}
	);

	it.each([
		// :global { … } 블록 안의 @keyframes 에는 Svelte 가 범위를 붙이지 않는다
		[':global { @keyframes pulse { to { opacity: 0; } } }', [['global-keyframes', 'pulse', STYLE_LINE]]],
		[':global { @keyframes -global-pulse { to { opacity: 0; } } }', [['global-keyframes', 'pulse', STYLE_LINE]]],
		['.root :global { @keyframes pulse { to { opacity: 0; } } }', [['global-keyframes', 'pulse', STYLE_LINE]]],
		// 맨 위의 -global- 이름은 한 번만 알린다
		['@keyframes -global-pulse { to { opacity: 0; } }', [['global-keyframes', '-global-pulse', STYLE_LINE]]],
		// 같은 이름을 두 꼴로 적으면 저마다 제 줄로 알린다
		[
			lines(':global { @keyframes pulse { to { opacity: 0; } } }', '@keyframes -global-pulse { to { opacity: 0; } }'),
			[
				['global-keyframes', 'pulse', STYLE_LINE],
				['global-keyframes', '-global-pulse', STYLE_LINE + 1]
			]
		],
		[
			lines('@keyframes -global-pulse { to { opacity: 0; } }', ':global { @keyframes pulse { to { opacity: 0; } } }'),
			[
				['global-keyframes', 'pulse', STYLE_LINE + 1],
				['global-keyframes', '-global-pulse', STYLE_LINE]
			]
		],
		// at 규칙 안과 맨 위의 @keyframes 에는 범위가 붙는다
		['@media (min-width: 1px) { @keyframes pulse { to { opacity: 0; } } }', []],
		['@keyframes pulse { to { opacity: 0; } }', []]
	])('%s 의 키프레임 이름', async (css, expected) => {
		expect(brief(await checkScene(SCOPE_MARKUP, css))).toEqual(expected);
	});

	it('원문에 적은 클래스는 범위로 보지 않는다', async () => {
		// 다른 장면의 마크업에 같은 이름의 클래스를 두어도, 작성자가 적은 클래스는 Svelte 가 붙인 범위가 아니다
		const problems = await checkSceneCss(
			[
				{ id: 'probe', dir: SCENE_DIR },
				{ id: 'other', dir: '/hub/scenes/other' }
			],
			new Map([
				[`${SCENE_DIR}/Scene.svelte`, Buffer.from(lines('<p>first</p>', '<style>:global(.svelte-scene-scope p) { color: red; }</style>', ''))],
				['/hub/scenes/other/Scene.svelte', Buffer.from('<section class="svelte-scene-scope"><p>second</p></section>\n')]
			]),
			CONTRACT_JSON
		);
		expect(brief(problems)).toEqual([['global', '.svelte-scene-scope p', 2]]);
		// 선택자 글은 범위만 뺀다. 작성자가 적은 글자는 그대로 보인다
		const attribute = await checkScene(SCOPE_MARKUP, ':global([title=".svelte-scene-scope"]) { color: red; }');
		expect(brief(attribute)).toEqual([['global', '[title=".svelte-scene-scope"]', STYLE_LINE]]);
	});

	it('범위 이름은 파일의 글과 그 파일이 쓰는 클래스 이름에 없는 것으로 고른다', () => {
		const first = sceneScopeName('<p>x</p>', []);
		expect(first).toMatch(/^svelte-[0-9a-z]+$/);
		expect(sceneScopeName('<p>x</p>', [])).toBe(first);
		// 이스케이프를 풀어야 보이는 클래스 이름과 겹치면 다른 이름을 고른다
		const other = sceneScopeName('<p>x</p>', [`a ${first} b`]);
		expect(other).not.toBe(first);
		expect(other).toMatch(/^svelte-[0-9a-z]+$/);
	});

	it('범위 이름을 고를 때 원문 CSS 의 클래스는 이스케이프를 풀고 의사 클래스의 인자 안까지, 마크업의 class 값도 본다', async () => {
		const text = lines(
			'<p class="a &#98;" class:c={on}>x</p>',
			'<style>.d\\65 :is(.f :global(.g)) { color: red; }</style>',
			''
		);
		expect((await sceneClassNames('Scene.svelte', text)).toSorted()).toEqual(['a', 'b', 'c', 'de', 'f', 'g']);
	});

	it('낸 CSS 가 빈 글이면 스크립트에 실은 것이 아니다', async () => {
		const problems = await checkSceneCss(
			[{ id: 'probe', dir: SCENE_DIR }],
			new Map([[`${SCENE_DIR}/Scene.svelte`, Buffer.from('<p>x</p>\n<style></style>\n')]]),
			CONTRACT_JSON
		);
		expect(brief(problems)).toEqual([]);
	});

	it('Svelte 파일의 장면 밖 선택자는 :global 을 썼는지와 상관없이 한 가지로 알린다', async () => {
		const problems = await checkScene(SCOPE_MARKUP, lines(':root { --scene-x: 1px; }', ':is(:root) :global(p) { color: red; }'));
		expect(brief(problems)).toEqual([
			['global', ':root', 4],
			['global', ':is(:root) p', 5]
		]);
		// 한 줄에 규칙이 여럿이거나 Svelte 가 선택자 사이의 줄바꿈을 지워도 같은 알림이다
		const oneLine = await checkScene(SCOPE_MARKUP, ':global(body) { color: red; } :root { color: red; }');
		expect(brief(oneLine)).toEqual([
			['global', 'body', 4],
			['global', ':root', 4]
		]);
		const joined = await checkScene(SCOPE_MARKUP, lines('.root', ':global { p { color: blue; } }', ':root { color: red; }'));
		expect(brief(joined).map(([kind, selector]) => [kind, selector])).toEqual([['global', ':root']]);
	});
});

describe('checkSceneCss', () => {
	it('장면 폴더의 <style> 을 파일의 줄 그대로 읽고, style: 지시자를 선언으로 세며, 규칙을 묶는 at 규칙 안도 본다', async () => {
		const dir = '/hub/scenes/probe';
		const scene = lines(
			'<script lang="ts">',
			'\tlet { x } = $props();',
			'</script>',
			'',
			'<p class="p" style:--scene-pan="{x}px">x</p>',
			'',
			'<style>',
			'\t.p { left: var(--scene-pan); }',
			'\t@layer base {',
			'\t\t.p { width: 2rem; }',
			'\t}',
			'\t@container (min-width: 10px) {',
			'\t\t.p { color: var(--nope); }',
			'\t}',
			'</style>',
			''
		);
		const sources = new Map([
			[`${dir}/Scene.svelte`, Buffer.from(scene)],
			[`${dir}/extra.css`, Buffer.from('.q { height: 10vh; }\n')],
			// 목록에 없는 장면 폴더는 보지 않는다
			['/hub/scenes/other/Scene.svelte', Buffer.from('<p>x</p>\n<style>.p { width: 1em; }</style>\n')]
		]);
		const problems = await checkSceneCss([{ id: 'probe', dir }], sources, {
			names: ['--font-sans'],
			defaults: {},
			fontFamilies: ['--font-sans']
		});
		expect(brief(problems)).toEqual([
			['unit', '2rem', 10],
			['var', '--nope', 13],
			['unit', '10vh', 1]
		]);
		expect(problems.map((problem) => problem.file.text)).toEqual([`${dir}/Scene.svelte`, `${dir}/Scene.svelte`, `${dir}/extra.css`]);
	});

	it('@property 의 initial-value 가 여럿이면 모두 본다', async () => {
		const css = lines(
			'@property --scene-w {',
			'  syntax: "<length>";',
			'  inherits: false;',
			'  initial-value: 1px;',
			'  initial-value: 10vw;',
			'}',
			''
		);
		const problems = await checkSceneCss(
			[{ id: 'probe', dir: SCENE_DIR }],
			new Map([
				[`${SCENE_DIR}/extra.css`, Buffer.from(css)],
				[`${SCENE_DIR}/Scene.svelte`, Buffer.from(lines('<p>x</p>', '<style>', css, '</style>', ''))]
			]),
			CONTRACT_JSON
		);
		expect(brief(problems)).toEqual([
			['unit', '10vw', 7],
			['unit', '10vw', 5]
		]);
	});

	it('@property 는 --scene-* 만 등록하고, 문서 전역에 닿는 그 밖의 at 규칙은 쓰지 않는다', async () => {
		const scene = lines(
			'<p class="a">x</p>',
			'',
			'<style>',
			'\t@property --scene-w { syntax: "<length>"; inherits: false; initial-value: 10vw; }',
			'\t@property --color-accent { syntax: "<color>"; inherits: false; initial-value: red; }',
			'\t@property --brand-x { syntax: "*"; inherits: false; }',
			'\t.a { width: var(--scene-w); height: var(--scene-h); }',
			'\t@page { margin: 0; }',
			'\t@counter-style thumbs { system: cyclic; symbols: "x"; }',
			'\t@layer base, top;',
			'\t@layer base { .a { color: red; } }',
			'</style>',
			''
		);
		const css = lines(
			'@charset "utf-8";',
			"@import './x.css';",
			'@namespace svg url(http://www.w3.org/2000/svg);',
			'@property --scene-h { syntax: "<length>"; inherits: false; initial-value: 2rem; }',
			'@font-feature-values Font One { @styleset { nice-style: 12; } }',
			'.b { color: red; }',
			''
		);
		const problems = await checkSceneCss(
			[{ id: 'probe', dir: SCENE_DIR }],
			new Map([
				[`${SCENE_DIR}/Scene.svelte`, Buffer.from(scene)],
				[`${SCENE_DIR}/extra.css`, Buffer.from(css)]
			]),
			CONTRACT_JSON
		);
		// --scene-w 는 등록으로 선언되었고, 다른 파일이 등록한 --scene-h 도 그 장면의 것이다
		expect(brief(problems)).toEqual([
			['unit', '10vw', 4],
			['property', '--color-accent', 5],
			['property', '--brand-x', 6],
			['at-rule', 'page', 8],
			['at-rule', 'counter-style', 9],
			['unit', '2rem', 4],
			['at-rule', 'font-feature-values', 5]
		]);
	});
});

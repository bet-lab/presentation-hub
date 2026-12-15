import { describe, expect, it } from 'vitest';
import { SceneName, SourcePath } from './generation.values.ts';
import { sceneCssProblems } from './scene-css.decide.ts';
import { checkSceneCss } from './scene-css.server.ts';
import {
	PlainCssSheet,
	SceneCssFontForeign,
	SceneCssFontUnresolved,
	SceneCssGlobalKeyframes,
	SceneCssGlobalOutside,
	SceneCssKeyframesForeign,
	SceneCssKeyframesIndirect,
	SceneCssSystemFont,
	SceneCssUnreadable,
	SceneCssVarUnknown,
	SceneFontFace,
	SceneRelativeUnit,
	SvelteStyleSheet,
	type SceneCssProblem,
	type SceneStyleSheet
} from './scene-css.model.ts';
import { readThemeCss } from './theme-css.server.ts';
import { PropertyName } from './theme-css.values.ts';

// 장면 CSS 검사(허브 화면 계획 10절 '장면 CSS'). 계약은 시험이 고른 몇 이름이다. 배선은 scene-kit 의 THEME_CONTRACT 와
// THEME_FONT_FAMILY_NAMES 를 넘긴다.
const names = (...raw: string[]): PropertyName[] => raw.map((name) => PropertyName.of(name));
const FONT_VARIABLES = names('--font-sans', '--font-heading', '--font-mono');
const CONTRACT = [...FONT_VARIABLES, ...names('--color-accent', '--color-text-primary', '--spacing-4', '--transition-fast')];

const svelte = (file: string, css: string, styleVars: string[] = []): SvelteStyleSheet =>
	new SvelteStyleSheet(SourcePath.of(file), readThemeCss(css), names(...styleVars));
const plain = (file: string, css: string): PlainCssSheet => new PlainCssSheet(SourcePath.of(file), readThemeCss(css));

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

	it(':global 은 장면 뿌리 안에서만, @font-face 는 쓰지 않는다', () => {
		const sheet = svelte(
			'Scene.svelte',
			lines(
				'.root :global(.x) { color: red; }',
				'.root { :global { .y { color: red; } } }',
				'.root:global(.z) { color: red; }',
				':global(body) { margin: 0; }',
				':global(.ph-theme) .w { color: red; }',
				'@keyframes -global-spin { to { rotate: 1turn; } }',
				"@font-face { font-family: x; src: url('x.woff2'); }",
				"@media (min-width: 1px) { @font-face { font-family: y; src: url('y.woff2'); } }",
				'.q { @font-face { font-family: z; } }'
			)
		);
		expect(brief(check(sheet))).toEqual([
			['global', ':global(body)', 4],
			['global', ':global(.ph-theme) .w', 5],
			['global-keyframes', '-global-spin', 6],
			['font-face', '', 7],
			['font-face', '', 8],
			['font-face', '', 9]
		]);
		// .css 파일의 @font-face 도 같다
		expect(brief(check(plain('fonts.css', "@font-face { font-family: x; src: url('x.woff2'); }")))).toEqual([['font-face', '', 1]]);
	});

	it('범위가 붙은 요소의 자손이 아닌 자리를 고르는 :global 선택자를 거절한다', () => {
		const sheet = svelte(
			'Scene.svelte',
			lines(
				// 장면 요소의 자손·자식과 그 형제는 장면 안이다
				'.root > :global(p) + :global(p) { color: red; }',
				'.root :global(.a) ~ :global(.b) { color: red; }',
				'div:global(.on) { color: red; }',
				'.root :where(:global(.x)) { color: red; }',
				'.root:not(:global(.x)) { color: red; }',
				'.a:hover { color: red; }',
				// 장면 요소의 자식의 형제도 장면 안이다
				'.root > .child + :global(p) { color: red; }',
				':hover :global(p) { color: red; }',
				// Svelte 가 범위를 붙이지 않는 복합 선택자(:global 만 닿는 것, :root, :host)가 맨 앞이거나, 장면 요소의 형제다
				':where(:global(*)) { color: red; }',
				':global(body):hover { color: red; }',
				':is(:global(html), .x) .y { color: red; }',
				'.root + :global(div) { color: red; }',
				'.root ~ :global(.x) .y { color: red; }',
				':root :global(*) { color: red; }',
				':host :global(p) { color: red; }',
				// :global() 안의 결합자는 바깥 선택자로 펴진다(.root.x + div)
				'.root:global(.x + div) { color: red; }',
				'.root :global(.a + .b) { color: red; }',
				// 한 복합 선택자의 :global() 이 여럿이면 모두 편다(.root.a.x + div)
				'.root:global(.a):global(.x + div) { color: red; }',
				// :global() 인자 첫머리의 결합자는 바깥 결합자를 대신한다(.root + p)
				'.root :global(+ p) { color: red; }',
				// 괄호 없는 :global 은 앞의 결합자와 함께 지워지고 뒤가 모두 전역이 된다. 뒤가 자손이면 장면 안(.root p, .root .a + p),
				// 형제면 장면 밖(.root + p, .root.x + p, .root ~ p). 맨 앞이면 그 뒤 전체가 문서의 것이다(.a)
				'.root :global { p { color: red; } }',
				'.root :global .a + p { color: red; }',
				'.root :global { + p { color: red; } }',
				'.root :global.x + p { color: red; }',
				'.root :global ~ p { color: red; }',
				'.root :global(> p) { color: red; }',
				':global .a { color: red; }',
				// 괄호 없는 :global 블록 안의 규칙은 & 밖의 요소가 모두 전역이다(.root { body & + p } 는 body .root + p)
				'.root :global { body & + p { color: red; } }',
				'.root { :global { body & ~ p { color: red; } } }',
				'.root :global { .y& p { color: red; } }',
				'.root :global { .y& + p { color: red; } }',
				// :global() 블록 안의 규칙에는 범위가 붙는다(body.svelte-… .root .x + p.svelte-…)
				'.root :global(.x) { body & + p { color: red; } }',
				// & 를 다른 선택자와 묶거나 부정하면 장면 요소라는 보장이 없다(:is(.root, p), :not(.root))
				'.root :global { :is(&, p) { color: red; } }',
				'.root :global { :not(&) { color: red; } }',
				'.root :global { :where(&) p { color: red; } }',
				// :is()·:where() 안에서 & 의 자손·자식을 고르면 장면 안이고, 그 형제도 장면 안이다. & 의 형제나 & 없는 인자는 장면 밖이다
				'.root :global { :is(& p) { color: red; } }',
				'.root :global { :where(& > p) { color: red; } }',
				'.root :global { :is(& p, & > q) + i { color: red; } }',
				'.root :global { :is(& + p) { color: red; } }',
				'.root :global { :is(& p, q) { color: red; } }',
				'.root :global { :where(&) + p { color: red; } }',
				// 장면 요소의 자손·자식인 & 는 확실히 안쪽이라 그 형제도 장면 안이다. 맨 위일 수 있는 & 의 형제인 & 는 맨 위일 수 있다
				'.root :global { :is(&) :is(&) + p { color: red; } }',
				'.root :global { :is(&) > :where(&) ~ p { color: red; } }',
				'.root :global { :is(&) + :is(&) + p { color: red; } }',
				// 앞 요소에서 확실히 안쪽으로 닿으면 인자에 & 없는 선택자가 있어도 그 요소는 장면 안이다(.root .x 의 자손 q)
				'.root :global { :is(&) :is(& p, q) { color: red; } }',
				'.root :global { :is(&) :not(&) { color: red; } }',
				// 그 자리에서도 인자 안의 앞 요소(조상·형제)가 장면 밖이면 걸린다
				'.root :global { :is(&) :is(body &) { color: red; } }',
				'.root :global { :is(&) :not(body &) { color: red; } }',
				// 의사 클래스 인자 안의 조상은 겹친 의사 클래스 안에서도, & 없는 인자에서도 본다
				'.root :global { :is(&) :is(:where(body &)) { color: red; } }',
				'.root :global { :is(&) :not(:is(body &)) { color: red; } }',
				'.root :global { :is(&) :is(body p) { color: red; } }',
				'.root :is(:global(body) p) { color: red; }',
				// 범위 안에서는 Svelte 가 인자에도 범위를 붙인다(:is(body.svelte-… p.svelte-…))
				'.root :is(.a p) { color: red; }',
				'.root:not(body .x) { color: red; }',
				// :has() 의 인자는 그 자리(앵커)에서 닿는 상대 선택자다. 앵커의 자손·자식과 확실히 안쪽 앵커의 형제는 장면 안이다
				'.root:has(:global(p) span) { color: red; }',
				'.root:has(> :global(p)) { color: red; }',
				'.root .x:has(~ :global(p)) { color: red; }',
				'.root:has(+ :global(p)) { color: red; }',
				// :global() 인자 첫머리의 결합자도 :has() 의 첫 결합자다(.root:has(+ p))
				'.root:has(:global(+ p)) { color: red; }',
				'.root:has(:global(~ p)) { color: red; }',
				'.root .x:has(:global(+ p)) { color: red; }',
				'.root:has(:global(> p)) { color: red; }'
			)
		);
		expect(brief(check(sheet))).toEqual([
			['global', ':where(:global(*))', 9],
			['global', ':global(body):hover', 10],
			['global', ':is(:global(html), .x) .y', 11],
			['global', '.root + :global(div)', 12],
			['global', '.root ~ :global(.x) .y', 13],
			['global', ':root :global(*)', 14],
			['global', ':host :global(p)', 15],
			['global', '.root:global(.x + div)', 16],
			['global', '.root:global(.a):global(.x + div)', 18],
			['global', '.root :global(+ p)', 19],
			['global', '.root :global+ p', 22],
			['global', '.root :global.x + p', 23],
			['global', '.root :global ~ p', 24],
			['global', ':global .a', 26],
			['global', 'body :is(.root :global) + p', 27],
			['global', 'body :is(.root :global) ~ p', 28],
			['global', '.y:is(.root :global) + p', 30],
			['global', ':is(:is(.root :global), p)', 32],
			['global', ':not(:is(.root :global))', 33],
			['global', ':is(:is(.root :global) + p)', 38],
			['global', ':is(:is(.root :global) p, q)', 39],
			['global', ':where(:is(.root :global)) + p', 40],
			['global', ':is(:is(.root :global)) + :is(:is(.root :global)) + p', 43],
			['global', ':is(:is(.root :global)) :is(body :is(.root :global))', 46],
			['global', ':is(:is(.root :global)) :not(body :is(.root :global))', 47],
			['global', ':is(:is(.root :global)) :is(:where(body :is(.root :global)))', 48],
			['global', ':is(:is(.root :global)) :not(:is(body :is(.root :global)))', 49],
			['global', ':is(:is(.root :global)) :is(body p)', 50],
			['global', '.root :is(:global(body) p)', 51],
			['global', '.root:has(+ :global(p))', 57],
			['global', '.root:has(:global(+ p))', 58],
			['global', '.root:has(:global(~ p))', 59]
		]);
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
			fontFamilies: ['--font-sans']
		});
		expect(brief(problems)).toEqual([
			['unit', '2rem', 10],
			['var', '--nope', 13],
			['unit', '10vh', 1]
		]);
		expect(problems.map((problem) => problem.file.text)).toEqual([`${dir}/Scene.svelte`, `${dir}/Scene.svelte`, `${dir}/extra.css`]);
	});
});

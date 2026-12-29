// 기본 테마의 두 꼴. 정본은 src/themes/default/theme.css 이고, 자바스크립트에서 같은 값을 읽는 tokens.ts 는 pnpm themes:tokens 가
// 그 CSS 에서 만든다. 커밋된 tokens.ts 가 지금의 theme.css 에서 만든 글과 바이트로 같은지 여기서 본다(pnpm check 가 돈다).
// 만드는 함수(scripts/themes/tokens-module.ts)의 행동도 여기서 본다.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS } from '../../src/scene-kit/core.ts';
import { DEFAULT_THEME_TOKENS } from '../../src/themes/default/tokens.ts';
import { ThemeTokensError, themeTokensModule } from '../../scripts/themes/tokens-module.ts';

const HUB = join(import.meta.dirname, '../..');
const ROOT = '.ph-theme[data-theme="default"]';

/** 만든 글에서 열쇠와 값의 짝을 적힌 차례로 읽는다 */
const entriesOf = (text: string): [string, string][] =>
	[...text.matchAll(/^\t'(--[^']+)': '((?:[^'\\]|\\.)*)',?$/gm)].map((m): [string, string] => [m[1] ?? '', m[2] ?? '']);

describe('themeTokensModule', () => {
	it('var() 를 여러 단 풀고, 계약의 차례로 낸다', () => {
		const css = `${ROOT} {\n\t--c: var(--b);\n\t--a: 12px;\n\t--b: var( --a );\n\t--d: 1px solid var(--c);\n}\n`;
		expect(entriesOf(themeTokensModule(css, ['--d', '--a', '--c', '--b']))).toEqual([
			['--d', '1px solid 12px'],
			['--a', '12px'],
			['--c', '12px'],
			['--b', '12px']
		]);
	});

	it('만든 글은 머리 주석과 as const 상수 하나다', () => {
		const css = `@font-face {\n\tfont-family: default__x;\n\tsrc: url(fonts/x.woff2);\n}\n${ROOT} {\n\tcolor: var(--b);\n\t--a: 4px;\n\t--b: var(--a);\n}\n`;
		expect(themeTokensModule(css, ['--a', '--b'])).toBe(
			[
				'// 만든 파일이다. 손으로 고치지 않는다.',
				'// 정본은 src/themes/default/theme.css 이고, pnpm themes:tokens 가 다시 만든다.',
				'// 값은 테마 뿌리에 적힌 값의 var() 를 끝까지 푼 글이다. 차례는 THEME_CONTRACT 의 차례다.',
				'',
				'export const DEFAULT_THEME_TOKENS = {',
				"\t'--a': '4px',",
				"\t'--b': '4px'",
				'} as const;',
				''
			].join('\n')
		);
	});

	it('값의 작은따옴표와 역슬래시를 문자열 안에 맞게 적는다', () => {
		const css = `${ROOT} {\n\t--f: 'A B', sans-serif;\n\t--g: "\\\\";\n}\n`;
		const text = themeTokensModule(css, ['--f', '--g']);
		expect(text).toContain(`\t'--f': '\\'A B\\', sans-serif',`);
		expect(text).toContain(`\t'--g': '"\\\\\\\\"'`);
	});

	it('같은 입력에 같은 글을 낸다', () => {
		const css = `${ROOT} {\n\t--a: 1px;\n\t--b: var(--a);\n}\n`;
		expect(themeTokensModule(css, ['--a', '--b'])).toBe(themeTokensModule(css, ['--a', '--b']));
	});

	it.each([
		['계약 이름이 빠짐', `${ROOT} {\n\t--a: 1px;\n}\n`, ['--a', '--b'], /계약 이름을 선언하지 않았다: --b/],
		['var() 가 계약 밖 이름을 부름', `${ROOT} {\n\t--a: var(--x);\n\t--x: 1px;\n}\n`, ['--a'], /var\(--x\) 가 계약 밖 이름/],
		// 계약 이름은 모두 선언했고, 값이 부르는 이름만 어디에도 없다
		['var() 가 정의되지 않은 이름을 부름', `${ROOT} {\n\t--a: var(--z);\n}\n`, ['--a'], /var\(--z\) 가 선언하지 않은/],
		['var() 가 대체값을 가짐', `${ROOT} {\n\t--a: var(--b, 2px);\n\t--b: 1px;\n}\n`, ['--a', '--b'], /var\(--b, 2px\)/],
		['두 이름의 순환', `${ROOT} {\n\t--a: var(--b);\n\t--b: var(--a);\n}\n`, ['--a', '--b'], /순환/],
		['제 자신을 부름', `${ROOT} {\n\t--a: var(--a);\n}\n`, ['--a'], /순환/],
		['조건부 선언', `${ROOT} {\n\t--a: 1px;\n}\n@media (min-width: 1px) {\n\t${ROOT} {\n\t\t--a: 2px;\n\t}\n}\n`, ['--a'], /--a 를 조건부나 중첩 규칙에서/],
		['같은 이름을 두 번 선언', `${ROOT} {\n\t--a: 1px;\n}\n${ROOT} {\n\t--a: 2px;\n}\n`, ['--a'], /--a 를 두 번 선언했다/],
		['CSS 로 읽지 못함', `${ROOT} {\n\t--a: 1px;\n`, ['--a'], /./]
	])('%s → 실패한다', (_, css, names, message) => {
		expect(() => themeTokensModule(css, names)).toThrow(ThemeTokensError);
		expect(() => themeTokensModule(css, names)).toThrow(message);
	});
});

it('선택 이름은 테마가 선언했을 때만 계약 이름 뒤에 싣는다', () => {
	const css = '.t { --a: 1px; --o: var(--a); }';
	expect(themeTokensModule(css, ['--a'], { '--o': '9px', '--p': '9px' })).toContain("\t'--a': '1px',\n\t'--o': '1px'\n");
	expect(themeTokensModule('.t { --a: 1px; }', ['--a'], { '--o': '9px' })).toBe(themeTokensModule('.t { --a: 1px; }', ['--a']));
});

it('선언하지 않은 선택 이름을 부르면 그 기본값으로 풀고, 조건 블록에서만 정한 선택 이름은 싣지 않는다', () => {
	const optional = { '--o': 'calc(var(--b) + 2px)', '--p': 'var(--o)' };
	expect(entriesOf(themeTokensModule('.t { --a: var(--p); --b: 1px; }', ['--a', '--b'], optional))).toEqual([['--a', 'calc(1px + 2px)'], ['--b', '1px']]);
	expect(entriesOf(themeTokensModule('.t { --a: 1px; } @media print { .t { --o: 2px; } }', ['--a'], optional))).toEqual([['--a', '1px']]);
	expect(() => themeTokensModule('.t { --a: var(--p); --b: var(--a); }', ['--a', '--b'], optional)).toThrow(/순환/);
});

describe('기본 테마의 tokens.ts', () => {
	it('src/themes/default/tokens.ts 는 지금의 theme.css 에서 만든 것과 같다', async () => {
		const css = await readFile(join(HUB, 'src/themes/default/theme.css'), 'utf8');
		const committed = await readFile(join(HUB, 'src/themes/default/tokens.ts'), 'utf8');
		expect(committed, 'src/themes/default/tokens.ts 가 theme.css 와 어긋난다. pnpm themes:tokens 를 돌려 다시 만든다').toBe(
			themeTokensModule(css, THEME_CONTRACT, THEME_CONTRACT_DEFAULTS)
		);
	});

	it('계약 이름 120개를 차례대로 정확히 갖고, 값에 var() 가 남지 않는다', () => {
		expect(THEME_CONTRACT).toHaveLength(120);
		expect(Object.keys(DEFAULT_THEME_TOKENS)).toEqual(THEME_CONTRACT);
		for (const [name, value] of Object.entries(DEFAULT_THEME_TOKENS)) {
			expect(value, name).not.toMatch(/var\(/i);
			expect(value.trim(), name).not.toBe('');
		}
	});
});

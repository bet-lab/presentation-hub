/** 테마를 채우고 토큰을 생성할 때의 값 보존, 반복 사용, 실패 시 파일 보존을 본다. */
import { readFileSync, writeFileSync } from 'node:fs';
import { link, mkdir, readFile, readdir, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS } from '../../src/scene-kit/theme-contract.ts';
import { fillTheme } from '../../scripts/themes/fill-module.ts';
import { openTheme } from '../../scripts/themes/fill-files.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { themeCss } from '../helpers/theme.ts';

const defaults = await readFile(join(HUB, 'src/themes/default/theme.css'), 'utf8');
const id = 'old';

it('빠진 이름 집합이 달라져도 기존 CSS 바이트와 값은 유지되고 두 번째 결과는 같다', () => {
	let seed = 42;
	for (let run = 0; run < 32; run += 1) {
		const missing = THEME_CONTRACT.filter(() => {
			seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
			return seed % 7 === 0;
		});
		const original = ('/* 옛 테마 주석 */\n' + themeCss(id, '', missing)).replaceAll('\n', '\r\n');
		const filled = fillTheme(original, undefined, defaults, id, THEME_CONTRACT);
		expect(filled.css.slice(0, original.length), `입력 ${run}`).toBe(original);
		expect(filled.missing).toEqual(missing);
		expect([...filled.css.slice(original.length).matchAll(/\t(--[\w-]+):/g)].map(([, name]) => name)).toEqual(missing);
		expect(fillTheme(filled.css, filled.tokens, defaults, id, THEME_CONTRACT)).toEqual({ ...filled, missing: [] });
	}
});

it('기본 관계를 대상 값으로 풀며 테마의 글꼴과 기존 토큰의 내보내는 이름을 보존한다', () => {
	const original = '@font-face { font-family: old__text; src: url(fonts/text.woff2); }\n' +
		themeCss(id, '', ['--chart-highlight-color', '--layout-title-top', '--font-heading'])
			.replace('--font-sans: sans-serif', '--font-sans: old__text, serif')
			.replace('--color-accent: #1d1d1f', '--color-accent: #ba8800')
			.replace('--layout-margin-top: 16px', '--layout-margin-top: 44px');
	const filled = fillTheme(original, "export const OLD_TOKENS = { '--color-accent': 'old' } as const;\n", defaults, id, THEME_CONTRACT);
	expect(filled.tokens).toContain('export const OLD_TOKENS');
	expect(filled.tokens).toContain("'--chart-highlight-color': '#ba8800'");
	expect(filled.tokens).toContain("'--layout-title-top': '44px'");
	expect(filled.tokens).toContain("'--font-sans': 'old__text, serif'");
	expect(filled.tokens).toContain("'--font-heading': 'sans-serif'");
	expect(filled.css).toContain('--chart-highlight-color: var(--color-accent);');
	expect(filled.css.startsWith(original)).toBe(true);
});

it('선택 이름은 채우지 않는다. 테마가 정한 것만 토큰에 싣고, 조건 블록에서만 정했으면 그대로 둔다', () => {
	const own = themeCss(id, '.ph-theme[data-theme="old"] { --chart-legend-color: var(--color-accent); }\n');
	const print = themeCss(id, '@media print { .ph-theme[data-theme="old"] { --chart-legend-color: #000000; } }\n');
	const nested = themeCss(id, '.ph-theme[data-theme="old"] { @media print { --chart-legend-color: #000000; } }\n');
	for (const [css, legend] of [[own, true], [print, false], [nested, false], [themeCss(id), false]] as const) {
		const filled = fillTheme(css, undefined, defaults, id, THEME_CONTRACT, THEME_CONTRACT_DEFAULTS);
		expect(filled.css).toBe(css);
		expect(filled.missing).toEqual([]);
		expect(filled.tokens.includes("'--chart-legend-color': '#1d1d1f'")).toBe(legend);
		expect(filled.tokens).not.toContain('--chart-legend-font-size');
	}
});

it('조건 블록 안이라도 다른 테마 뿌리에 둔 선택 이름은 거절한다', () => {
	const other = themeCss(id, '@media print { .ph-theme[data-theme="other"] { --chart-legend-color: #000000; } }\n');
	expect(() => fillTheme(other, undefined, defaults, id, THEME_CONTRACT, THEME_CONTRACT_DEFAULTS)).toThrow(/--chart-legend-color.*테마 뿌리/);
});

it.each([
	['다른 테마 뿌리의 계약 이름', themeCss(id, '.ph-theme[data-theme="other"] { --spacing-7: 9px; }', ['--spacing-7']), undefined, /--spacing-7.*테마 뿌리/],
	['중복', themeCss(id, '.ph-theme[data-theme="old"] { --spacing-7: 9px; }'), undefined, /--spacing-7.*두 번/],
	['순환', themeCss(id).replace('--color-accent: #1d1d1f', '--color-accent: var(--color-accent)'), undefined, /순환/],
	['읽을 수 없는 CSS', themeCss(id) + '}', undefined, /CSS/],
	['직접 작성한 토큰 모듈', themeCss(id), 'export const OLD_TOKENS = loadValues();', /기존 코드/]
])('%s은 결과를 만들지 않는다', (_, css, previous, diagnosis) => {
	expect(() => fillTheme(css, previous, defaults, id, THEME_CONTRACT)).toThrow(diagnosis);
});

it('심볼릭 링크로 된 테마 디렉터리와 하드 링크로 된 토큰 파일은 거절한다', async () => {
	const tmp = await tempDir('ph-fill-links-');
	try {
		await mkdir(join(tmp.dir, 'themes'));
		await mkdir(join(tmp.dir, 'themes', id));
		const css = join(tmp.dir, 'themes', id, 'theme.css');
		await writeFile(css, '원본');
		await symlink(join(tmp.dir, 'themes', id), join(tmp.dir, 'themes', 'alias'));
		expect(() => openTheme(tmp.dir, 'alias', () => {})).toThrow(/일반 디렉터리/);
		const tokenFile = join(tmp.dir, 'themes', id, 'tokens.ts');
		await symlink(css, tokenFile);
		expect(() => openTheme(tmp.dir, id, () => {})).toThrow(/일반 파일/);
		await unlink(tokenFile);
		await writeFile(join(tmp.dir, 'other'), '외부 원본');
		await link(join(tmp.dir, 'other'), tokenFile);
		expect(() => openTheme(tmp.dir, id, () => {})).toThrow(/일반 파일/);
		expect(await readFile(join(tmp.dir, 'other'), 'utf8')).toBe('외부 원본');
	} finally {
		await tmp.cleanup();
	}
});

it('토큰을 놓는 사이 CSS가 바뀌면 토큰을 복원하고 외부 편집과 메타를 보존한다', async () => {
	const tmp = await tempDir('ph-fill-recover-');
	try {
		const folder = join(tmp.dir, 'themes', id);
		await mkdir(folder, { recursive: true });
		await writeFile(join(folder, 'theme.css'), '이전 CSS');
		await writeFile(join(folder, 'tokens.ts'), '이전 토큰');
		await writeFile(join(folder, 'theme.json'), '메타');
		let edited = false;
		const theme = openTheme(tmp.dir, id, () => {
			if (!edited && readFileSync(join(folder, 'tokens.ts'), 'utf8') === '새 토큰') {
				writeFileSync(join(folder, 'theme.css'), '다른 편집자의 CSS');
				edited = true;
			}
		});
		expect(() => theme.write({ css: '새 CSS', tokens: '새 토큰' })).toThrow(/파일이 바뀌었습니다/);
		expect(await readFile(join(folder, 'theme.css'), 'utf8')).toBe('다른 편집자의 CSS');
		expect(await readFile(join(folder, 'tokens.ts'), 'utf8')).toBe('이전 토큰');
		expect(await readFile(join(folder, 'theme.json'), 'utf8')).toBe('메타');
		expect((await readdir(folder)).sort()).toEqual(['theme.css', 'theme.json', 'tokens.ts']);
	} finally {
		await tmp.cleanup();
	}
});

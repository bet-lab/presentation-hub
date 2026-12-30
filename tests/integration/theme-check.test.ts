// 허브 화면 계획 4.2절. 세대를 빌드할 때 테마 정적 검사가 돌고, 걸린 테마는 세대 목록에서 빠져 themeErrors 에 실린다(세대는
// 만들어진다). 통과한 테마는 글꼴 파일과 함께 세대에 실린다. 내용 검사(.hub/check)는 걸린 테마를 거절한다.
// 빌드는 느리므로 내용 복사본 하나에 테마를 모두 넣고 세대를 한 번만 빌드해, 테마마다의 단언을 그 결과에서 읽는다.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join, posix } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, runBuilderProcess, type BuildJson } from '../../src/slices/stage-build/index.server.ts';
import { BUILDER, HUB, quietLog, tempDir } from '../helpers/build.ts';
import { copyFixtureContent, type FixtureContent } from '../helpers/content.ts';
import { THEME_CONTRACT_DEFAULTS } from '../../src/scene-kit/core.ts';
import { HUB_THEME_CONTRACT, themeCss, themeRoot } from '../helpers/theme.ts';

type Built = Extract<BuildJson, { ok: true }>;

const REJECTED = join(HUB, 'tests/fixtures/themes-rejected');
const FIXTURE_THEMES = join(HUB, 'tests/fixtures/content/themes');
const WITH_FONT_FILE = 'fonts/PretendardVariable.subset.91.woff2';
const DEFAULT_THEME = join(HUB, 'src/themes/default');
/** 기본 테마의 @font-face 가 싣는 글꼴 파일(테마 폴더 기준, src 에 적힌 차례) */
const DEFAULT_FONTS = [
	'fonts/Pretendard-Regular.subset.woff2',
	'fonts/Pretendard-SemiBold.subset.woff2',
	'fonts/Pretendard-Bold.subset.woff2'
];

/** 걸리는 시험용 테마와 그 테마가 걸리는 규칙(tests/fixtures/themes-rejected) */
const REJECTED_RULES: Record<string, string[]> = {
	'escape-ancestor': ['theme-selector'],
	'escape-sibling': ['theme-selector'],
	'escape-is': ['theme-selector'],
	'escape-has': ['theme-selector'],
	// 세 테마는 뿌리의 color 를 그 var() 로 적어, 풀면 밖에서 물려받는 값이라 theme-root-type 도 걸린다
	'hub-token': ['theme-var', 'theme-root-type'],
	'inherit-alias': ['theme-keyword', 'theme-root-type'],
	cycle: ['theme-var', 'theme-root-type'],
	'at-import': ['theme-at-rule'],
	'scene-var': ['theme-scene-var'],
	'font-alias': ['theme-font-family'],
	'keyframes-alias': ['theme-animation-name']
};

/** 이 시험이 themeCss 로 지어 넣는 걸리는 테마와 그 규칙 */
const MADE: Record<string, { css: (id: string) => string; rules: string[] }> = {
	// 뿌리 글자 셋이 없다
	'no-root-type': { css: (id) => themeCss(id, '', ['font-family', 'font-size', 'color']), rules: ['theme-root-type'] },
	// 계약 이름 하나가 빠졌다
	'no-accent': { css: (id) => themeCss(id, '', ['--color-accent']), rules: ['theme-contract'] },
	// 허브가 채운 기본값이 부르는 계약 이름이 빠졌다. 테마가 적지 않은 줄은 알리지 않는다
	'no-text-primary': { css: (id) => themeCss(id, '', ['--color-text-primary']), rules: ['theme-contract'] },
	// 자원 이름에 테마 id 가 없다
	'face-name': {
		css: (id) =>
			themeCss(id, "@font-face {\n\tfont-family: Brand;\n\tsrc: url(fonts/brand.woff2) format('woff2');\n}\n"),
		rules: ['theme-resource-name']
	},
	// 채워 넣을 기본값과 돌아서 부른다
	'default-cycle': {
		css: (id) => themeCss(id, `${themeRoot(id)} {\n\t--chart-tick-font-size: var(--chart-legend-font-size);\n}\n`),
		rules: ['theme-var']
	},
	'keyframes-name': {
		css: (id) => themeCss(id, '@keyframes fade {\n\tto {\n\t\topacity: 1;\n\t}\n}\n'),
		rules: ['theme-resource-name']
	},
	// @font-face 를 조건 블록 안에 두었다(플레이어는 맨 위의 @font-face 만 읽어 글꼴을 기다린다)
	'conditional-font': {
		css: (id) =>
			themeCss(id, `@media screen {\n\t@font-face {\n\t\tfont-family: ${id}__m;\n\t\tsrc: url(fonts/m.woff2) format('woff2');\n\t}\n}\n`),
		rules: ['theme-at-rule']
	},
	// 계약의 글꼴 가족 변수에 남의 가족을 적었다(배선이 글꼴 변수 목록을 넘겨야 걸린다)
	'foreign-font-var': {
		css: (id) => themeCss(id, `${themeRoot(id)} {\n\t--font-heading: Pretendard, sans-serif;\n}\n`),
		rules: ['theme-font-family']
	},
	// 기본 굵기와 양끝이 400인 범위는 원천이 달라도 같은 글꼴을 고른다.
	'duplicate-face': {
		css: (id) => themeCss(id, ['normal', '400 400'].map((weight, index) =>
			`@font-face { font-family: ${id}__sans; font-weight: ${weight}; src: url(${index}.woff2); }`
		).join('\n')),
		rules: ['theme-font-face-duplicate']
	},
	'escaped-time': {
		css: (id) => themeCss(id, `${themeRoot(id)} .x { animation: 1s \\31 s; }`),
		rules: ['theme-animation-name']
	},
	// 글꼴 src 가 없는 파일과 폴더를 부른다
	'missing-font': {
		css: (id) =>
			themeCss(
				id,
				[
					'@font-face {',
					`\tfont-family: ${id}__a;`,
					"\tsrc: url(fonts/none.woff2) format('woff2'), url(./sub) format('woff2');",
					'}',
					`${themeRoot(id)} {`,
					`\tfont-family: ${id}__a, sans-serif;`,
					'}',
					''
				].join('\n')
			),
		rules: ['theme-font-file']
	}
};

/** 그래프 글자의 선택 이름을 일부나 모두 정한 테마. 모두 통과한다 */
const PLOT_THEMES: Record<string, string> = {
	'own-legend': themeCss('own-legend', `${themeRoot('own-legend')} {\n\t--chart-legend-color: #123456;\n}\n`),
	'own-all': themeCss('own-all', `${themeRoot('own-all')} {\n${Object.entries(THEME_CONTRACT_DEFAULTS).map(([name, value]) => `\t${name}: ${value};`).join('\n')}\n}\n`),
	// 정하지 않은 이름을 부르면 그 기본값이 답한다
	'calls-legend': themeCss('calls-legend', `${themeRoot('calls-legend')} {\n\t--chart-value-color: var(--chart-legend-color);\n}\n`),
	'with-bom': `\ufeff${themeCss('with-bom')}`,
	// 조건 블록에서만 정하면 그 밖에서는 값이 없다
	'print-legend': themeCss('print-legend', `@media print {\n\t${themeRoot('print-legend')} {\n\t\t--chart-legend-color: #000000;\n\t}\n}\n`)
};

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});

let content: FixtureContent;
let cacheDir: string;
let built: Built;

/** 한 테마의 문제가 걸린 규칙(겹치지 않게, 처음 나온 차례) */
const rulesOf = (result: Built, theme: string): string[] => [
	...new Set(result.themeErrors.filter((e) => e.theme === theme).map((e) => e.rule))
];

const mustBuild = async (): Promise<Built> => {
	const result = await buildGeneration({ hubRoot: HUB, contentRoot: content.root, cacheDir }, scanScenes, HUB_THEME_CONTRACT, quietLog);
	if (!result.ok) throw new Error(`빌드가 거절됐다: ${JSON.stringify(result.errors, null, 2)}`);
	return result;
};

beforeAll(async () => {
	content = await copyFixtureContent();
	cleanups.push(content.cleanup);
	const cache = await tempDir('ph-theme-cache-');
	cleanups.push(cache.cleanup);
	cacheDir = cache.dir;
	for (const id of await readdir(REJECTED)) await cp(join(REJECTED, id), join(content.root, 'themes', id), { recursive: true });
	for (const [id, css] of [...Object.entries(MADE).map(([id, made]) => [id, made.css(id)] as const), ...Object.entries(PLOT_THEMES)]) {
		await mkdir(join(content.root, 'themes', id), { recursive: true });
		await writeFile(join(content.root, 'themes', id, 'theme.css'), css);
	}
	// missing-font 의 sub 는 폴더다(글꼴 파일이 아니다)
	await mkdir(join(content.root, 'themes/missing-font/sub'), { recursive: true });
	await writeFile(join(content.root, 'themes/missing-font/sub/note.txt'), 'not a font\n');
	built = await mustBuild();
}, 120_000);

describe('테마 정적 검사를 세대 빌드에 잇는다', () => {
	it('기본 테마와 fixtures 의 plain 은 통과한다', async () => {
		// with-font 도 통과한다(글꼴 바이트는 아래 시험이 본다)
		for (const id of ['default', 'plain', 'with-font']) {
			expect(Object.hasOwn(built.manifest.themes, id), id).toBe(true);
			expect(rulesOf(built, id), id).toEqual([]);
		}
		expect(built.manifest.themes.plain).toEqual({ css: expect.stringMatching(/^themes\/plain\/theme-[0-9a-f]{8}\.css$/), fonts: [] });
		// 기본 테마는 허브 src/themes/default 에서 실리고, 글꼴 파일이 원본과 같은 바이트로 세대에 있다
		const theme = built.manifest.themes.default;
		if (theme === undefined) throw new Error('default 가 세대 목록에 없다');
		expect(theme.css).toMatch(/^themes\/default\/theme-[0-9a-f]{8}\.css$/);
		expect((await readFile(join(built.dir, theme.css), 'utf8')).endsWith(await readFile(join(DEFAULT_THEME, 'theme.css'), 'utf8'))).toBe(true);
		expect(theme.fonts).toEqual(DEFAULT_FONTS.map((file) => `themes/default/${file}`));
		for (const file of DEFAULT_FONTS) {
			expect(await readFile(join(built.dir, 'themes/default', file)), file).toEqual(await readFile(join(DEFAULT_THEME, file)));
		}
	});

	it('테마가 정하지 않은 그래프 글자의 이름만 기본값으로 앞에 채우고, 모두 정한 테마는 바이트를 그대로 싣는다', async () => {
		const added = async (id: string): Promise<string> => {
			const css = await readFile(join(built.dir, built.manifest.themes[id]!.css), 'utf8');
			const own = PLOT_THEMES[id]!.replace(/^\ufeff/, '');
			expect(css.endsWith(own), id).toBe(true);
			return css.slice(0, -own.length);
		};
		// 걸린 자리의 줄 번호가 원본과 같게 한 줄로 채운다
		const every = Object.entries(THEME_CONTRACT_DEFAULTS).map(([name, value]) => `${name}: ${value}; `);
		const rule = (id: string, declarations: string[]): string => `${themeRoot(id)} { ${declarations.join('')}} `;
		expect(await added('own-all')).toBe('');
		expect(await added('own-legend')).toBe(rule('own-legend', every.filter((line) => !line.startsWith('--chart-legend-color:'))));
		expect(await added('print-legend')).toBe(rule('print-legend', every));
		expect(await added('with-bom')).toBe(rule('with-bom', every));
	});

	it.each(['escape-ancestor', 'escape-sibling', 'escape-is', 'escape-has'])('%s 는 선택자 규칙에 걸린다', (id) => {
		expect(rulesOf(built, id)).toEqual(['theme-selector']);
	});

	it.each(['hub-token', 'inherit-alias', 'cycle'])('%s 는 테마 뿌리 밖 값을 끌어온다', (id) => {
		expect(rulesOf(built, id)).toEqual(REJECTED_RULES[id]);
		if (id === 'hub-token') {
			// 뿌리와 무대 안 요소 양쪽에서 허브 토큰을 부른다
			const messages = built.themeErrors.filter((e) => e.theme === id && e.rule === 'theme-var').map((e) => e.message);
			expect(messages).toEqual([expect.stringContaining('var(--foreground)'), expect.stringContaining('var(--background)')]);
		}
	});

	it('뿌리에 font-family·font-size·color 가 없으면 걸린다', () => {
		const errors = built.themeErrors.filter((e) => e.theme === 'no-root-type');
		expect(errors.map((e) => e.rule)).toEqual(['theme-root-type', 'theme-root-type', 'theme-root-type']);
		for (const property of ['font-family', 'font-size', 'color']) {
			expect(errors.some((e) => e.message.includes(property)), property).toBe(true);
		}
	});

	it('THEME_CONTRACT 의 이름이 하나라도 빠지면 걸린다', () => {
		expect(rulesOf(built, 'no-accent')).toEqual(['theme-contract']);
		expect(built.themeErrors.find((e) => e.theme === 'no-accent')?.message).toContain('--color-accent');
	});

	it('@font-face·@keyframes 이름에 테마 id 가 없으면 걸린다', () => {
		expect(rulesOf(built, 'face-name')).toEqual(['theme-resource-name']);
		expect(rulesOf(built, 'keyframes-name')).toEqual(['theme-resource-name']);
	});

	it('허용하지 않는 at 규칙(at-import)과 --scene-* 선언(scene-var)은 걸린다', () => {
		expect(rulesOf(built, 'at-import')).toEqual(['theme-at-rule']);
		expect(rulesOf(built, 'scene-var')).toEqual(['theme-scene-var']);
	});

	it('조건 블록 안의 @font-face 는 theme-at-rule 로 걸린다(conditional-font)', () => {
		expect(rulesOf(built, 'conditional-font')).toEqual(['theme-at-rule']);
		expect(built.themeErrors.find((e) => e.theme === 'conditional-font')?.message).toContain('@media·@supports 안');
	});

	it('font·animation 줄임 속성과 사용자 정의 속성 값은 var() 를 풀어서 본다(font-alias, keyframes-alias)', () => {
		expect(rulesOf(built, 'font-alias')).toEqual(['theme-font-family']);
		expect(built.themeErrors.find((e) => e.theme === 'font-alias')?.message).toContain('Pretendard');
		expect(rulesOf(built, 'keyframes-alias')).toEqual(['theme-animation-name']);
		expect(built.themeErrors.find((e) => e.theme === 'keyframes-alias')?.message).toContain('spin');
	});

	it('걸린 테마는 세대 목록에서 빠지고 themeErrors 에 실린다. 세대는 만들어진다', async () => {
		const expected = { ...REJECTED_RULES, ...Object.fromEntries(Object.entries(MADE).map(([id, made]) => [id, made.rules])) };
		const failed = [...new Set(built.themeErrors.map((e) => e.theme))].toSorted();
		expect(failed).toEqual(Object.keys(expected).toSorted());
		for (const [id, rules] of Object.entries(expected)) {
			expect(rulesOf(built, id), id).toEqual(rules);
			expect(Object.hasOwn(built.manifest.themes, id), id).toBe(false);
		}
		// 통과한 테마(허브의 테마와 내용의 plain, with-font)와 장면은 그대로 있고, 세대 폴더에 목록이 있다
		const hubEntries = await readdir(join(HUB, 'src/themes')).catch(() => []);
		const hubThemes = hubEntries.filter((id) => existsSync(join(HUB, 'src/themes', id, 'theme.css')));
		const passed = [...hubThemes, 'plain', 'with-font', ...Object.keys(PLOT_THEMES)].toSorted();
		expect(Object.keys(built.manifest.themes).toSorted()).toEqual(passed);
		expect(Object.keys(built.manifest.scenes)).toEqual(expect.arrayContaining(['sample-card', 'title']));
		expect(JSON.parse(await readFile(join(built.dir, 'manifest.json'), 'utf8'))).toEqual(built.manifest);
		// 걸린 테마의 파일은 세대에 없다
		expect((await readdir(join(built.dir, 'themes'))).toSorted()).toEqual(passed);
	});

	it('with-font 의 글꼴 파일이 원본과 같은 바이트로 세대에 실리고, 실린 CSS 의 url() 을 그 CSS 자리에서 풀면 그 파일이다', async () => {
		const theme = built.manifest.themes['with-font'];
		if (theme === undefined) throw new Error('with-font 가 세대 목록에 없다');
		expect(theme.css).toMatch(/^themes\/with-font\/theme-[0-9a-f]{8}\.css$/);
		expect(theme.fonts).toEqual([`themes/with-font/${WITH_FONT_FILE}`]);
		const [font = ''] = theme.fonts;
		expect(await readFile(join(built.dir, font))).toEqual(await readFile(join(FIXTURE_THEMES, 'with-font', WITH_FONT_FILE)));
		// CSS 는 정하지 않은 선택 이름만 앞에 채우고, 받은 바이트는 고치지 않는다
		const css = await readFile(join(built.dir, theme.css), 'utf8');
		expect(css.endsWith(await readFile(join(FIXTURE_THEMES, 'with-font/theme.css'), 'utf8'))).toBe(true);
		const urls = [...css.matchAll(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/g)].map((m) => m[1] ?? '');
		expect(urls.map((url) => posix.normalize(posix.join(posix.dirname(theme.css), url)))).toEqual(theme.fonts);
	});

	it('없는 글꼴 파일이나 폴더를 부르는 테마는 theme-font-file 로 빠지고, 메시지에 적힌 경로를 담는다', () => {
		const errors = built.themeErrors.filter((e) => e.theme === 'missing-font');
		expect(errors.map((e) => e.rule)).toEqual(['theme-font-file', 'theme-font-file']);
		expect(errors[0]?.message).toContain('없다: fonts/none.woff2.');
		expect(errors[1]?.message).toContain('없다: sub.');
	});

	it('같은 캐시로 다시 빌드해도(캐시 적중) themeErrors 와 세대 목록이 같다', async () => {
		const again = await mustBuild();
		expect(again.dir).toBe(built.dir);
		expect(again.manifest).toEqual(built.manifest);
		expect(again.themeErrors).toEqual(built.themeErrors);
	});

	it('빌더 프로세스(runBuilderProcess)의 답에 themeErrors 가 있고, 배선이 넘긴 글꼴 변수 목록으로 foreign-font-var 가 걸린다', async () => {
		const reply = await runBuilderProcess({ hubRoot: HUB, contentRoot: content.root, cacheDir }, { builderJs: BUILDER, timeoutMs: 120_000 });
		if (!reply.ok) throw new Error(JSON.stringify(reply.errors));
		expect(reply.themeErrors).toEqual(built.themeErrors);
		expect(reply.themeErrors.filter((e) => e.theme === 'foreign-font-var').map((e) => [e.rule, e.message])).toEqual([
			['theme-font-family', expect.stringContaining('--font-heading')]
		]);
	});

	it('같은 세대 id 의 폴더에 fonts 가 없는 옛 꼴의 목록이 있으면 새로 만든 세대로 바꾼다', async () => {
		const file = join(built.dir, 'manifest.json');
		const old = JSON.parse(await readFile(file, 'utf8'));
		for (const id of Object.keys(old.themes)) old.themes[id] = { css: old.themes[id].css };
		await writeFile(file, JSON.stringify(old));
		const again = await mustBuild();
		expect(again.dir).toBe(built.dir);
		expect(again.manifest).toEqual(built.manifest);
		expect(again.themeErrors).toEqual(built.themeErrors);
		expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(built.manifest);
		expect((await readdir(dirname(built.dir))).filter((name) => name.startsWith('.'))).toEqual([]);
	});
});

// ---------- 내용 검사 ----------

type Run = { code: number | null; output: string };

/** 명령 하나를 돌려 종료 코드와 표준 출력·오류를 합친 글을 받는다. 이 시험을 돌리는 Node 를 PATH 맨 앞에 둔다(skills.test.ts 와 같다) */
const run = (command: string, args: string[], cwd: string): Promise<Run> =>
	new Promise((resolve, reject) => {
		const child = spawn(command, args, {
			cwd,
			env: { ...process.env, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}` },
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let output = '';
		const keep = (chunk: Buffer): void => {
			output += chunk.toString('utf8');
		};
		child.stdout.on('data', keep);
		child.stderr.on('data', keep);
		child.on('error', reject);
		child.on('close', (code) => resolve({ code, output }));
	});

describe('내용 검사', () => {
	it('내용 검사(contentCheckMain)의 빌드도 THEME_CONTRACT 의 이름이 빠진 내용 테마를 거절한다', async () => {
		const linked = await copyFixtureContent();
		cleanups.push(linked.cleanup);
		for (const id of ['no-accent', 'foreign-font-var']) {
			await mkdir(join(linked.root, 'themes', id), { recursive: true });
			await writeFile(join(linked.root, 'themes', id, 'theme.css'), MADE[id]?.css(id) ?? '');
		}
		const link = await run('pnpm', ['--silent', 'content:link', linked.root], HUB);
		expect(link.code, link.output).toBe(0);
		const checked = await run('./.hub/check', [], linked.root);
		expect(checked.code, checked.output).toBe(1);
		const lines = checked.output.split('\n');
		expect(lines.filter((line) => line.startsWith('[theme-contract] 테마 no-accent: '))).toHaveLength(1);
		// 배선이 글꼴 가족 변수 목록을 넘긴다
		expect(lines.filter((line) => line.startsWith('[theme-font-family] 테마 foreign-font-var: '))).toHaveLength(1);
		expect(checked.output).toContain('빌드 검사: 실패(거절 2건)');
		expect(checked.output).toContain('.hub/check: 실패');
	});
});

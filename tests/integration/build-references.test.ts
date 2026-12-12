import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, type BuildJson } from '../../src/slices/stage-build/index.server.ts';
import { HUB, listFiles, quietLog, tempDir } from '../helpers/build.ts';
import { copyFixtureContent, install } from '../helpers/content.ts';

// 장면이 파일을 부르는 길은 import 만이 아니다. CSS 의 @import·url()·image-set()·composes, import.meta.url, 워커도 파일을 읽는다.
// 어느 길이든 import 와 같은 규칙을 지나고, 거절된 빌드는 아무것도 내놓지 않는다.

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});

const BAD = 'bad-scene';
// 그림이 데이터 주소로 묶이지 않고 파일로 나가도록 Vite 의 기본 한도(4096 바이트)보다 크게 만든다
const PAD = 'z'.repeat(6000);
const svg = (mark: string): string =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><!-- ${mark} ${PAD} --><rect width="1" height="1"/></svg>\n`;
const bin = (mark: string): string => `BIN ${mark} ${PAD}\n`;
const css = (mark: string): string => `.p { --mark: "${mark}"; }\n`;

const sceneTs = `import { defineScene } from '@presentation-hub/scene-kit';\n\nexport default defineScene({ id: '${BAD}', version: 1, name: '참조 시험', kind: 'slide', props: {} });\n`;

/** 내용 뿌리 기준 경로에 파일을 둔다 */
const put = async (root: string, rel: string, text: string): Promise<void> => {
	const file = join(root, rel);
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, text);
};
const S = (rel: string): string => `scenes/${BAD}/${rel}`;

const addScene = async (root: string, script: string, markup = '<p class="p">x</p>'): Promise<void> => {
	await put(root, S('scene.ts'), sceneTs);
	await put(root, S('Scene.svelte'), `<script lang="ts">\n${script}\n</script>\n\n${markup}\n`);
};
const addStyled = (root: string, style: string): Promise<void> =>
	addScene(root, '', `<p class="p">x</p>\n\n<style>\n${style}\n</style>`);
const withMainCss = async (root: string, text: string): Promise<void> => {
	await put(root, S('main.css'), `${text}\n`);
	await addScene(root, "\timport './main.css';");
};
const addModuleScene = async (root: string, mount: string): Promise<void> => {
	await put(root, S('scene.ts'), sceneTs);
	await put(root, S('mount.ts'), mount);
};
const mountWith = (line: string): string =>
	`export function mount(target: HTMLElement) {\n\t${line}\n\treturn { update() {}, destroy() {} };\n}\n`;

// 내용 package.json 에 적지 않고 설치 폴더에 손으로 넣은 패키지
const addSneaky = async (root: string, rel: string, text: string): Promise<void> => {
	await put(root, 'node_modules/sneaky/package.json', '{"name":"sneaky","version":"1.0.0"}\n');
	await put(root, `node_modules/sneaky/${rel}`, text);
};

// 내용 뿌리의 packages/ 아래 패키지를 file: 의존성으로 적고 잠금 파일을 고친다
const addDeclaredPackage = async (root: string, name: string, files: Record<string, string>): Promise<void> => {
	await put(root, `packages/${name}/package.json`, `{"name":"${name}","version":"1.0.0"}\n`);
	for (const [rel, text] of Object.entries(files)) await put(root, `packages/${name}/${rel}`, text);
	const path = join(root, 'package.json');
	const pkg = JSON.parse(await readFile(path, 'utf8'));
	pkg.dependencies[name] = `file:./packages/${name}`;
	await writeFile(path, `${JSON.stringify(pkg, null, '\t')}\n`);
	await install(root, ['--no-frozen-lockfile']);
};

type Case = {
	name: string;
	rule: string;
	setup: (root: string) => Promise<void>;
	/** 한 번 빌드해 설치 표식을 남긴 뒤 고친다. 다음 빌드가 설치를 건너뛰어 손으로 넣은 패키지가 남는다 */
	afterFirstBuild?: true;
};

const MARK = 'MARK-reference-body';

const REJECTED: Case[] = [
	// import.meta.url 로 부르는 자산은 import 해석을 지나지 않는다
	...[
		['./.lib/i.svg', S('.lib/i.svg')],
		['../../secret.svg', 'secret.svg']
	].flatMap(([ref = '', file = '']) => [
		{
			name: `<script> 가 new URL('${ref}', import.meta.url) 을 씀`,
			rule: 'forbidden-api',
			setup: async (root: string) => {
				await put(root, file, svg(MARK));
				await addScene(root, `\tconst u = new URL('${ref}', import.meta.url).href;`, '<img src={u} alt="" />');
			}
		},
		{
			name: `mount.ts 가 new URL('${ref}', import.meta.url) 을 씀`,
			rule: 'forbidden-api',
			setup: async (root: string) => {
				await put(root, file, svg(MARK));
				await addModuleScene(root, mountWith(`target.textContent = new URL('${ref}', import.meta.url).href;`));
			}
		}
	]),
	{
		name: "scene.ts 가 new URL('./.lib/i.svg', import.meta.url) 을 씀",
		rule: 'forbidden-api',
		setup: async (root) => {
			await put(root, S('.lib/i.svg'), svg(MARK));
			await addScene(root, '');
			await put(
				root,
				S('scene.ts'),
				`import { defineScene } from '@presentation-hub/scene-kit';\nexport const u = new URL('./.lib/i.svg', import.meta.url).href;\n` +
					`export default defineScene({ id: '${BAD}', version: 1, name: 'p ' + u, kind: 'slide', props: {} });\n`
			);
		}
	},
	// 따옴표 없는 image-set() 의 주소
	...['image-set', '-webkit-image-set'].flatMap((fn) =>
		[
			['./.lib/i.png', S('.lib/i.png')],
			['../../secret.png', 'secret.png']
		].map(([ref = '', file = '']) => ({
			name: `main.css 의 따옴표 없는 ${fn}(${ref} 1x)`,
			rule: 'import-outside-scene-root',
			setup: async (root: string) => {
				await put(root, file, bin(MARK));
				await withMainCss(root, `.p { background-image: ${fn}(${ref} 1x); }`);
			}
		}))
	),
	{
		name: '<style> 의 따옴표 없는 image-set(./.lib/i.png 1x)',
		rule: 'import-outside-scene-root',
		setup: async (root) => {
			await put(root, S('.lib/i.png'), bin(MARK));
			await addStyled(root, '\t.p { background-image: image-set(./.lib/i.png 1x); }');
		}
	},
	{
		name: 'main.css 의 image-set(url(./.lib/i.png) 1x)',
		rule: 'import-outside-scene-root',
		setup: async (root) => {
			await put(root, S('.lib/i.png'), bin(MARK));
			await withMainCss(root, ".p { background-image: image-set(url('./.lib/i.png') 1x); }");
		}
	},
	{
		name: 'main.css 의 @import url(./.lib/x.css)',
		rule: 'import-outside-scene-root',
		setup: async (root) => {
			await put(root, S('.lib/x.css'), css(MARK));
			await withMainCss(root, "@import url('./.lib/x.css');");
		}
	},
	{
		name: 'main.css 의 @font-face 가 ../../secret.woff2 를 부름',
		rule: 'import-outside-scene-root',
		setup: async (root) => {
			await put(root, 'secret.woff2', bin(MARK));
			await withMainCss(root, "@font-face { font-family: Pf; src: url('../../secret.woff2') format('woff2'); }\n.p { font-family: Pf; }");
		}
	},
	// 워커는 따로 묶여 이 빌드의 규칙을 지나지 않는다
	{
		name: './w.ts?worker 가 ./.lib/t.ts 를 부름',
		rule: 'forbidden-api',
		setup: async (root) => {
			await put(root, S('.lib/t.ts'), `export const t = () => '${MARK}';\n`);
			await put(root, S('w.ts'), "import { t } from './.lib/t.ts';\nself.postMessage(t());\n");
			await addScene(root, "\timport W from './w.ts?worker';\n\tconst w = typeof W;", '<p>{w}</p>');
		}
	},
	{
		name: './w.ts?worker 가 ../../outside.ts 를 부름',
		rule: 'forbidden-api',
		setup: async (root) => {
			await put(root, 'outside.ts', `export const t = () => '${MARK}';\n`);
			await put(root, S('w.ts'), "import { t } from '../../outside.ts';\nself.postMessage(t());\n");
			await addScene(root, "\timport W from './w.ts?worker';\n\tconst w = typeof W;", '<p>{w}</p>');
		}
	},
	{
		name: "new Worker(new URL('./.lib/w.ts', import.meta.url))",
		rule: 'forbidden-api',
		setup: async (root) => {
			await put(root, S('.lib/w.ts'), `self.postMessage('${MARK}');\n`);
			await addScene(
				root,
				"\tconst mk = () => new Worker(new URL('./.lib/w.ts', import.meta.url), { type: 'module' });\n\tconst w = typeof mk;",
				'<p>{w}</p>'
			);
		}
	},
	{
		name: 'mount.ts 가 ./w.ts?sharedworker 를 부름',
		rule: 'forbidden-api',
		setup: async (root) => {
			await put(root, S('w.ts'), `self.postMessage('${MARK}');\n`);
			await addModuleScene(root, `import W from './w.ts?sharedworker';\n${mountWith('target.textContent = typeof W;')}`);
		}
	},
	{
		name: '장면이 ./w.ts?worker&url 을 부름',
		rule: 'forbidden-api',
		setup: async (root) => {
			await put(root, S('w.ts'), `self.postMessage('${MARK}');\n`);
			await addScene(root, "\timport u from './w.ts?worker&url';", '<p>{u}</p>');
		}
	},
	{
		name: "mount.ts 가 new SharedWorker('/w.js') 를 씀",
		rule: 'forbidden-api',
		setup: (root) => addModuleScene(root, mountWith("target.textContent = typeof new SharedWorker('/w.js');"))
	},
	// 상대 경로는 장면 뿌리 안이어야 한다. 설치 폴더로 내려가는 상대 경로도 뿌리 밖이다
	{
		name: "<style> 의 url('../../node_modules/sneaky/i.svg')",
		rule: 'import-outside-scene-root',
		afterFirstBuild: true,
		setup: async (root) => {
			await addSneaky(root, 'i.svg', svg(MARK));
			await addStyled(root, "\t.p { background: url('../../node_modules/sneaky/i.svg'); }");
		}
	},
	// 맨 이름은 package.json 에 적은 패키지여야 한다
	{
		name: "main.css 가 적지 않은 패키지를 @import 'sneaky/x.css'",
		rule: 'import-outside-scene-root',
		afterFirstBuild: true,
		setup: async (root) => {
			await addSneaky(root, 'x.css', css(MARK));
			await withMainCss(root, "@import 'sneaky/x.css';");
		}
	},
	{
		name: "<style> 의 url('sneaky/i.svg') 가 적지 않은 패키지를 부름",
		rule: 'import-outside-scene-root',
		afterFirstBuild: true,
		setup: async (root) => {
			await addSneaky(root, 'i.svg', svg(MARK));
			await addStyled(root, "\t.p { background: url('sneaky/i.svg'); }");
		}
	},
	// 바깥 스타일시트는 부르지 않는다(설계 10.1절)
	{
		name: "main.css 의 @import url('https://example.com/x.css')",
		rule: 'import-outside-scene-root',
		setup: (root) => withMainCss(root, "@import url('https://example.com/x.css');")
	},
	{
		name: "main.css 의 @import '//example.com/x.css'",
		rule: 'import-outside-scene-root',
		setup: (root) => withMainCss(root, "@import '//example.com/x.css';")
	},
	// CSS 모듈의 composes 도 파일을 읽는다
	...[
		['./.lib/y.css', S('.lib/y.css')],
		['../../outside.css', 'outside.css']
	].map(([ref = '', file = '']) => ({
		name: `CSS 모듈이 composes: b from '${ref}'`,
		rule: 'import-outside-scene-root',
		setup: async (root: string) => {
			await put(root, file, `.b { --mark: "${MARK}"; }\n`);
			await put(root, S('x.module.css'), `.a { composes: b from '${ref}'; color: red; }\n`);
			await addScene(root, "\timport s from './x.module.css';", '<p class={s.a}>x</p>');
		}
	}))
];

const build = async (root: string): Promise<{ result: BuildJson; cacheDir: string }> => {
	const cache = await tempDir('ph-cache-');
	cleanups.push(cache.cleanup);
	const result = await buildGeneration({ hubRoot: HUB, contentRoot: root, cacheDir: cache.dir }, scanScenes, quietLog);
	return { result, cacheDir: cache.dir };
};

const content = async (): Promise<string> => {
	const copy = await copyFixtureContent();
	cleanups.push(copy.cleanup);
	return copy.root;
};

// 세대 폴더 아래 그 글을 가진 파일
const filesWith = async (dir: string, mark: string): Promise<string[]> => {
	const out: string[] = [];
	for (const rel of await listFiles(dir)) if ((await readFile(join(dir, rel), 'latin1')).includes(mark)) out.push(rel);
	return out;
};

describe('장면이 파일을 부르는 모든 길', () => {
	it.each(REJECTED.map((c) => [c.name, c.rule, c] as const))('%s → %s, 아무것도 내놓지 않는다', async (_name, rule, c) => {
		const root = await content();
		if (c.afterFirstBuild === true) expect((await build(root)).result.ok).toBe(true);
		await c.setup(root);
		const { result, cacheDir } = await build(root);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(new Set(result.errors.map((e) => e.rule)), JSON.stringify(result.errors)).toEqual(new Set([rule]));
		expect(result.errors.map((e) => e.scene)).toContain(BAD);
		// 세대 폴더도 임시 폴더도 남지 않는다
		const gens = join(cacheDir, 'generations');
		expect(existsSync(gens) ? await readdir(gens) : []).toEqual([]);
	});

	const LEGIT: [string, (root: string) => Promise<string[]>][] = [
		[
			"image-set('./img/a.png' type('image/png') 1x)",
			async (root) => {
				await put(root, S('img/a.png'), bin(`${MARK}-a`));
				await addStyled(root, "\t.p { background-image: image-set('./img/a.png' type('image/png') 1x); }");
				return [`${MARK}-a`];
			}
		],
		[
			'따옴표 없는 image-set(./img/i.png 1x) 과 -webkit-image-set',
			async (root) => {
				await put(root, S('img/i.png'), bin(`${MARK}-i`));
				await withMainCss(root, '.p { background-image: image-set(./img/i.png 1x); }\n.q { background-image: -webkit-image-set(./img/i.png 1x); }');
				return [`${MARK}-i`];
			}
		],
		[
			"url('./img/ok.svg') 과 data: 주소",
			async (root) => {
				await put(root, S('img/ok.svg'), svg(`${MARK}-ok`));
				await addStyled(
					root,
					"\t.p { background: url('./img/ok.svg'); }\n\t.q { background: url(data:image/svg+xml;base64,PHN2Zy8+); }"
				);
				return [`${MARK}-ok`];
			}
		],
		[
			"@import './base.css', @font-face 의 './f.woff2', image-set('./img/i.png' 1x)",
			async (root) => {
				await put(root, S('base.css'), css(`${MARK}-base`));
				await put(root, S('f.woff2'), bin(`${MARK}-f`));
				await put(root, S('img/i.png'), bin(`${MARK}-i`));
				await withMainCss(
					root,
					"@import './base.css';\n@font-face { font-family: Pf; src: url('./f.woff2'); }\n.p { font-family: Pf; background-image: image-set('./img/i.png' 1x); }"
				);
				return [`${MARK}-base`, `${MARK}-f`, `${MARK}-i`];
			}
		],
		[
			"package.json 에 적은 패키지의 CSS 를 @import 'styled/x.css' 로 부름",
			async (root) => {
				await addDeclaredPackage(root, 'styled', {
					'x.css': `@import './y.css';\n.x { --mark: "${MARK}-x"; background: url('./i.svg'); }\n`,
					// 선택자를 달리 한다. 같은 선택자의 같은 속성은 묶을 때 하나로 줄어든다
					'y.css': `.y { --mark: "${MARK}-y"; }\n`,
					'i.svg': svg(`${MARK}-pkg-svg`)
				});
				await withMainCss(root, "@import 'styled/x.css';");
				return [`${MARK}-x`, `${MARK}-y`, `${MARK}-pkg-svg`];
			}
		],
		[
			'시험용 내용 그대로(lerp-card 가 d3-interpolate 를 거쳐 d3-color 를 부른다)',
			async () => ['rebeccapurple']
		]
	];

	it.each(LEGIT)('%s 는 빌드되고 부른 파일이 세대에 실린다', async (_name, setup) => {
		const root = await content();
		const marks = await setup(root);
		const { result } = await build(root);
		if (!result.ok) throw new Error(`빌드가 거절됐다: ${JSON.stringify(result.errors, null, 2)}`);
		for (const mark of marks) expect(await filesWith(result.dir, mark), mark).not.toEqual([]);
	});
});

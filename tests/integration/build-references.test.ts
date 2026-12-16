import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, buildSingleFile, type BuildJson } from '../../src/slices/stage-build/index.server.ts';
import { HUB, listFiles, quietLog, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';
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

/** 지정한 파일과 내보내기 규칙을 가진 file: 의존성을 선언하고 잠금 파일을 고친다. */
const addDeclaredPackage = async (
	root: string,
	name: string,
	files: Record<string, string>,
	fields: Record<string, unknown> = {}
): Promise<void> => {
	await put(root, `packages/${name}/package.json`, JSON.stringify({ name, version: '1.0.0', ...fields }));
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
	/** 도우미가 아니라 실제 후보를 거절했는지 확인한다. */
	rejectedFile?: string;
};

const MARK = 'MARK-reference-body';

/** 런타임에 정한 이름으로 불러도 묶을 때는 모든 후보 파일을 검사해야 한다. */
const importPart = (dir: string): string =>
	mountWith(`const n = target.dataset.part;\n\tvoid import(\`${dir}/\${n}.ts\`).then(m => { target.textContent = m.mark; });`);

const GLOB = "const g = import.meta.glob('./w.ts', { query: '?worker&inline', import: 'default', eager: true });";

const REJECTED: Case[] = [
	...['./.lib', '../../outside'].flatMap((dir) =>
		[
			['main.css', `background: -moz-image-set(${dir}/i.png?inline 1x)`],
			['<style>', `background: -moz-image-set('${dir}/i.png?inline' 1x)`],
			['main.css', `background: 1+url('${dir}/i.svg?inline')`],
			['main.css', `background: x/url('${dir}/i.svg?inline')`],
			['main.css', `content: "url(${dir}/i.png?inline)"`]
		].map(([where, value]) => ({
			name: `${where} 의 ${value}`,
			rule: 'import-outside-scene-root',
			setup: async (root: string) => {
				await put(root, S(`${dir}/i.png`), bin(MARK));
				await put(root, S(`${dir}/i.svg`), svg(MARK));
				const rule = `.p { ${value}; }`;
				if (where === 'main.css') await withMainCss(root, rule);
				else await addStyled(root, rule);
			}
		}))
	),
	...['./.lib/t.ts', '../../outside.ts'].flatMap((ref) =>
		[
			['<script> glob', GLOB],
			['mount.ts glob', GLOB],
			['<script> import', 'const g = () => import(`./w.ts?worker&inline`);']
		].map(([where = '', script = '']) => ({
			name: `${where} 으로 끼워 넣은 워커가 ${ref} 를 부름`,
			rule: 'forbidden-api',
			setup: async (root: string) => {
				await put(root, S(ref), `export const t = () => '${MARK}';`);
				await put(root, S('w.ts'), `import { t } from '${ref}';\nself.postMessage(t());`);
				if (where === 'mount.ts glob') {
					await addModuleScene(root, `${script}\n${mountWith('target.textContent = String(Object.keys(g).length);')}`);
				} else {
					await addScene(root, script, '<p>{Object.keys(g).length}</p>');
				}
			}
		}))
	),
	...["'?url&sharedworker'", "'?inline&worker'", '{ worker: true, inline: true }'].map((query) => ({
		name: `glob 의 쿼리 ${query}`,
		rule: 'forbidden-api',
		setup: async (root: string) => {
			await put(root, S('w.ts'), `self.postMessage('${MARK}');`);
			await addScene(root, GLOB.replace("'?worker&inline'", query), '<p>{Object.keys(g).length}</p>');
		}
	})),
	...['./.lib', '../../outside'].map((dir) => ({
		name: `변수가 있는 동적 import 가 ${dir} 의 파일을 부름`,
		rejectedFile: 'a.ts',
		rule: 'import-outside-scene-root',
		setup: async (root: string) => {
			await put(root, S(`${dir}/a.ts`), `export const mark = '${MARK}';`);
			await addModuleScene(root, importPart(dir));
		}
	})),
	{
		name: '내용 패키지에서 워커 쿼리를 import함',
		rule: 'forbidden-api',
		setup: async (root) => {
			await addDeclaredPackage(root, 'workers', {
				'index.js': "export { default } from './w.js?worker&inline';",
				'w.js': `self.postMessage('${MARK}');`
			});
			await addScene(root, "import W from 'workers/index.js';", '<p>{typeof W}</p>');
		}
	},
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
		// 장면은 @font-face 를 쓰지 않으므로(scene-font-face) 글꼴 파일도 url() 로 부른다
		name: 'main.css 의 url() 이 ../../secret.woff2 를 부름',
		rule: 'import-outside-scene-root',
		setup: async (root) => {
			await put(root, 'secret.woff2', bin(MARK));
			await withMainCss(root, ".p { background: url('../../secret.woff2'); }");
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
	const result = await buildGeneration({ hubRoot: HUB, contentRoot: root, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, quietLog);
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

/** 장면의 모듈과 스타일을 실제로 쓰는 굽기 진입점으로 같은 입력을 다시 묶는다. */
const bake = async (contentRoot: string, cacheDir: string) => {
	const entry = join(cacheDir, 'boot.js');
	await writeFile(entry, 'export function boot(scenes) { globalThis.scenes = scenes; }');
	return buildSingleFile({ hubRoot: HUB, contentRoot, cacheDir, entry, sceneIds: [BAD] }, scanScenes, quietLog);
};

/** SVG 와 그 안에서 부를 파일의 기준 폴더를 다르게 두고, 같은 선언의 image-set 으로 Vite 의 재검사를 일으킨다. */
const withInlineSvg = async (root: string, body: string, extra = ''): Promise<string> => {
	const image = `<svg><desc>${MARK}</desc>${body}</svg>`;
	await put(root, S('img/i.svg'), image);
	await put(root, S('a.png'), 'PNG');
	await withMainCss(root, `.p { background: url('./img/i.svg'), image-set('./a.png' 1x); ${extra} }`);
	return image;
};

describe('CSS 에 넣은 SVG 의 주소', () => {
	it.each([
		'<path fill="url(#g)"/>',
		'<path fill="url(&quot;#g&quot;)"/>',
		'<path fill="url(&#39;#g&#39;)"/>',
		'<path fill="url(&#x27;#g&#x27;)"/>',
		'<path fill="url(missing.svg#g)"/>',
		'<text>url(x)</text>',
		'<desc>url(x)</desc>',
		'<desc>image-set(missing.png)</desc>'
	])('%s 가 다른 파일을 끌어오지 않아도 세대와 굽기에 그림을 담는다', async (body) => {
		const root = await content();
		const image = await withInlineSvg(root, body);
		const { result, cacheDir } = await build(root);
		const output = await bake(root, cacheDir);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		if (!output.ok) throw new Error(JSON.stringify(output.errors));
		expect(output.leftovers).toEqual([]);
		const mark = body.startsWith('<text>') ? Buffer.from(image).toString('base64') : MARK;
		expect(await filesWith(result.dir, mark)).not.toEqual([]);
		expect(output.css).toContain(mark);
	});

	it('SVG 가 부른 장면 안 파일은 원래 CSS 를 기준으로 찾아 세대와 굽기에 넣는다', async () => {
		const root = await content();
		await put(root, S('inner.png'), MARK);
		await withInlineSvg(root, '<desc>url(x) image-set(url(inner.png))</desc>');
		const { result, cacheDir } = await build(root);
		const output = await bake(root, cacheDir);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		if (!output.ok) throw new Error(JSON.stringify(output.errors));
		expect(output.leftovers).toEqual([]);
		const bytes = Buffer.from(MARK).toString('base64');
		expect(await filesWith(result.dir, bytes)).not.toEqual([]);
		expect(output.css).toContain(bytes);
	});

	it.each([
		'../../outside.png',
		'sneaky/i.png',
		'sneaky/i&amp;j.png',
		'/outside.png',
		'https://example.org/i.png',
		'&quot;../../outside.png&quot;'
	])('SVG 안의 image-set(url(%s)) 은 세대와 굽기 모두 장면 경계에서 거절한다', async (ref) => {
		const root = await content();
		if (ref.startsWith('sneaky/')) {
			expect((await build(root)).result.ok).toBe(true);
			await addSneaky(root, ref.slice('sneaky/'.length), MARK);
		}
		await put(root, 'outside.png', MARK);
		await withInlineSvg(root, `<desc>url(x) image-set(url(${ref}))</desc>`);
		const { result, cacheDir } = await build(root);
		for (const output of [result, await bake(root, cacheDir)]) {
			expect(output).toMatchObject({ ok: false, errors: [{ scene: BAD, rule: 'import-outside-scene-root' }] });
		}
		expect(await readdir(join(cacheDir, 'generations'))).toEqual([]);
	});

	it('굽기에서 장면 CSS 의 @font-face src 가 장면 밖 파일을 부르면 장면 경계에서 거절한다', async () => {
		const root = await content();
		await put(root, 'outside.woff2', MARK);
		await withMainCss(root, "@font-face { font-family: Pf; src: url('../../outside.woff2') format('woff2'); }\n.p { font-family: Pf; }");
		const { cacheDir } = await build(root);
		expect(await bake(root, cacheDir)).toMatchObject({ ok: false, errors: [{ scene: BAD, rule: 'import-outside-scene-root' }] });
	});

	it('SVG 에도 나오는 없는 파일을 CSS 에서 직접 부르면 빌드에 실패한다', async () => {
		const root = await content();
		await withInlineSvg(root, '<desc>image-set(missing.png)</desc>', 'mask: url(missing.png);');
		const { result, cacheDir } = await build(root);
		for (const output of [result, await bake(root, cacheDir)]) {
			expect(output).toMatchObject({
				ok: false, errors: [{ rule: 'compile-failed', message: expect.stringContaining('missing.png') }]
			});
		}
	});
});

describe('패키지와 SVG 에서 참조한 파일', () => {
	it.each(['.lib', 'outside'] as const)('패키지의 new URL 이 %s 파일을 끼워 넣으면 세대와 굽기 모두 거절한다', async (where) => {
		const root = await content();
		await addDeclaredPackage(root, 'assetpkg', { 'index.js': 'export const u = "";' });
		await addScene(root, "import { u } from 'assetpkg';", '<p>{u}</p>');
		const first = await build(root);
		expect(first.result.ok).toBe(true);
		const pkg = await realpath(join(root, 'node_modules/assetpkg'));
		const target = where === '.lib' ? join(root, S('.lib/i.svg')) : join(first.cacheDir, 'outside.svg');
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, svg(MARK));
		const ref = relative(pkg, target).split('\\').join('/');
		await writeFile(join(pkg, 'index.js'), `export const u = new URL('${ref}?inline', import.meta.url).href;`);
		const { result, cacheDir } = await build(root);
		for (const output of [result, await bake(root, cacheDir)]) {
			expect(output.ok).toBe(false);
			if (output.ok) continue;
			expect(output.errors).toContainEqual(expect.objectContaining({ scene: BAD, rule: 'import-outside-scene-root' }));
			expect(output.errors[0]?.message).not.toContain(first.cacheDir);
		}
		expect(await readdir(join(cacheDir, 'generations'))).toEqual([]);
	});

	it('패키지에서 경로가 정해지지 않은 URL 템플릿은 거절한다', async () => {
		const root = await content();
		await addDeclaredPackage(root, 'assetpkg', {
			'index.js': 'export const u = name => new URL(`./img/${name}.svg`, import.meta.url);',
			'img/a.svg': svg(MARK)
		});
		await addScene(root, "import { u } from 'assetpkg';", '<p>{u("a").href}</p>');
		const { result } = await build(root);
		expect(result).toMatchObject({ ok: false, errors: [{ scene: BAD, rule: 'import-outside-scene-root' }] });
	});

	it('굽기에서도 패키지 CSS 의 상대 SVG 와 format() 이 붙은 글꼴은 데이터 주소로 남는다', async () => {
		const root = await content();
		await addDeclaredPackage(root, 'styled', {
			'x.css': `@font-face { font-family: Test; src: url(fonts/f.woff2) format("woff2"); }
				.x { font-family: Test; background: url(images/i.svg?inline), image-set('./a.png' 1x); }`,
			'images/i.svg': svg(MARK),
			'fonts/f.woff2': 'font-bytes',
			'a.png': 'PNG'
		});
		await withMainCss(root, "@import 'styled/x.css';");
		const { result, cacheDir } = await build(root);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		const output = await bake(root, cacheDir);
		if (!output.ok) throw new Error(JSON.stringify(output.errors));
		expect(output.leftovers).toEqual([]);
		expect(output.css).toContain(MARK);
		expect(output.css).toContain(Buffer.from('font-bytes').toString('base64'));
	});

	it.each([
		['./.lib/x.png', '?inline'],
		['../../outside.png', '']
	] as const)('SVG 안의 image-set 이 부른 %s 도 CSS 를 기준으로 세대와 굽기에서 거절한다', async (ref, query) => {
		const root = await content();
		await put(root, S(ref), bin(MARK));
		await put(root, S('img/ok.svg'), `<svg><desc>image-set(${ref}?inline)</desc></svg>`);
		await put(root, S('img/a.png'), 'PNG');
		const css = `.p { background: url('./img/ok.svg${query}'), image-set('./img/a.png' 1x); }`;
		if (query) await withMainCss(root, css);
		else await addStyled(root, css);
		const { result, cacheDir } = await build(root);
		for (const output of [result, await bake(root, cacheDir)]) {
			expect(output.ok).toBe(false);
			if (output.ok) continue;
			expect(output.errors).toContainEqual(expect.objectContaining({ scene: BAD, rule: 'import-outside-scene-root' }));
			expect(output.errors[0]?.message).toContain(relative(root, join(root, S(ref))));
		}
		expect(await readdir(join(cacheDir, 'generations'))).toEqual([]);
	});

	it('패키지 CSS 에서 찾지 못한 상대 그림은 파일과 주소를 알리고 내보내기 오류로 보고하지 않는다', async () => {
		const root = await content();
		await addDeclaredPackage(root, 'styled', { 'x.css': '.x { background: url(images/missing.png); }' });
		await withMainCss(root, "@import 'styled/x.css';");
		const { result } = await build(root);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		const message = result.errors.map((e) => e.message).join('\n');
		expect(message).toContain('images/missing.png');
		expect(message).not.toMatch(/내보내기|export/);
		expect(message).toContain('styled/x.css');
		expect(message).not.toContain(root);
	});

	it('장면·허브·설치 오류의 메시지에는 절대 경로나 임시 폴더가 나오지 않는다', async () => {
		const root = await content();
		await put(root, S('.lib/y.css'), '.b { color: red; }');
		await put(root, S('x.module.css'), ':import("./.lib/y.css") { i_b: b; } .a { color: red; }');
		await addScene(root, "import s from './x.module.css';", '<p class={s.a}>x</p>');
		const icss = await build(root);
		await addScene(root, `import '${join(HUB, 'src/apps/player/main.ts')}';`);
		const hub = await build(root);
		const missing = await build(icss.cacheDir);
		for (const [{ result }, expected] of [
			[icss, S('.lib/y.css')], [hub, 'src/apps/player/main.ts'], [missing, 'package.json']
		] as const) {
			expect(result.ok).toBe(false);
			if (result.ok) continue;
			const messages = result.errors.map((e) => e.message).join('\n');
			expect.soft(messages).toContain(expected);
			for (const path of [root, HUB, icss.cacheDir, dirname(root)]) expect.soft(messages).not.toContain(path);
		}
	});
});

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
		if (rule === 'forbidden-api') {
			for (const { message } of result.errors) {
				expect(message).toMatch(/자산.*import.*configureMedia/);
				expect(message).not.toMatch(/시계|난수|nextFrame/);
			}
		}
		if (c.rejectedFile !== undefined) expect(result.errors.map((e) => e.message).join('\n')).toContain(c.rejectedFile);
		// 세대 폴더도 임시 폴더도 남지 않는다
		const gens = join(cacheDir, 'generations');
		expect(existsSync(gens) ? await readdir(gens) : []).toEqual([]);
	});

	it('패키지의 new Worker 가 따로 시작한 빌드도 멈추고 세대를 쓰지 않는다', async () => {
		const root = await content();
		await addDeclaredPackage(root, 'workers', {
			'index.js': "export default () => new Worker(new URL('./w.js', import.meta.url));",
			'w.js': `self.postMessage('${MARK}');`
		});
		await addScene(root, "import make from 'workers/index.js';", '<p>{typeof make}</p>');
		const { result, cacheDir } = await build(root);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors[0]?.message).toMatch(/워커.*configureMedia/);
		const gens = join(cacheDir, 'generations');
		expect(existsSync(gens) ? await readdir(gens) : []).toEqual([]);
	});

	it.each([
		['styled/x.css', { exports: { './x.css': './dist/real.css' } }, 'dist/real.css'],
		['styled', { exports: { '.': { style: './dist/s.css', default: './index.js' } } }, 'dist/s.css'],
		['styled/css', { exports: { './css': './swiper.css' } }, 'swiper.css'],
		['styled', { style: 's.css' }, 's.css']
	] as const)('@import %s 가 패키지의 %j 를 따라 %s 를 묶는다', async (ref, fields, file) => {
		const root = await content();
		await addDeclaredPackage(root, 'styled', { [file]: css(MARK), 'index.js': 'export {};' }, fields);
		await withMainCss(root, `@import '${ref}';`);
		const { result } = await build(root);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		expect(await filesWith(result.dir, MARK)).not.toEqual([]);
	});

	it('선언한 패키지의 CSS 를 찾지 못하면 패키지와 CSS 내보내기 오류를 알린다', async () => {
		const root = await content();
		await addDeclaredPackage(root, 'styled', { 'index.js': 'export {};' }, { exports: { '.': './index.js' } });
		await withMainCss(root, "@import 'styled/missing.css';");
		const { result } = await build(root);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		const message = result.errors.map((e) => e.message).join('\n');
		expect(message).toMatch(/styled.*CSS.*(내보내기|export)/);
		expect(message).not.toContain('장면 뿌리 밖');
	});

	it('장면에서 import 한 그림과 CSS 에 끼워 넣은 그림을 각각 고치면 세대 키가 바뀐다', async () => {
		const root = await content();
		await put(root, S('img/x.svg'), svg('first-image'));
		await put(root, S('img/ok.svg'), svg('first-background'));
		await addScene(root, "import u from './img/x.svg';", `<img src={u} alt="" />
<style>img { background: url('./img/ok.svg?inline'); }</style>`);
		const first = await build(root);
		if (!first.result.ok) throw new Error(JSON.stringify(first.result.errors));
		const req = { hubRoot: HUB, contentRoot: root, cacheDir: first.cacheDir };
		let previous = first.result.manifest.id;
		for (const name of ['x', 'ok']) {
			const marker = `new-image-${name}`;
			await put(root, S(`img/${name}.svg`), svg(marker));
			const next = await buildGeneration(req, scanScenes, HUB_THEME_CONTRACT, quietLog);
			if (!next.ok) throw new Error(JSON.stringify(next.errors));
			expect(next.manifest.id).not.toBe(previous);
			expect(await filesWith(next.dir, marker)).not.toEqual([]);
			previous = next.manifest.id;
		}
	});

	const LEGIT: [string, (root: string) => Promise<string[]>][] = [
		[
			'패키지 안에서 new URL 로 읽은 그림과 주석에만 적은 주소',
			async (root) => {
				await addDeclaredPackage(root, 'assetpkg', {
					'index.js': `/* new URL('./old.svg', import.meta.url) */
						export const u = new URL(\`./ok.svg?inline\`, import.meta.url,).href;`,
					'ok.svg': svg(MARK)
				});
				await addScene(root, "import { u } from 'assetpkg';", '<p>{u}</p>');
				return [MARK];
			}
		],
		[
			'주석 안에서만 지운 스타일시트와 그림을 가리키는 장면 CSS',
			async (root) => {
				await withMainCss(root, `/* @import './old.css'; */\n/* url(./.lib/old.png) */\n${css(MARK)}`);
				return [MARK];
			}
		],
		[
			'주석 안의 url() 과 ./ 로 시작하지 않는 상대 그림이 있는 패키지 CSS',
			async (root) => {
				await addDeclaredPackage(root, 'styled', {
					'x.css': '/* url(images/missing.png) */ .x { background: url(images/ok.svg); }',
					'images/ok.svg': svg(MARK)
				});
				await withMainCss(root, "@import 'styled/x.css';");
				return [MARK];
			}
		],
		[
			'변수가 있는 동적 import 의 장면 파일 두 개',
			async (root) => {
				await put(root, S('parts/a.ts'), `export const mark = '${MARK}-a';`);
				await put(root, S('parts/b.ts'), `export const mark = '${MARK}-b';`);
				await addModuleScene(root, importPart('./parts'));
				return [`${MARK}-a`, `${MARK}-b`];
			}
		],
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
			"@import './base.css', url('./f.woff2'), image-set('./img/i.png' 1x)",
			async (root) => {
				await put(root, S('base.css'), css(`${MARK}-base`));
				await put(root, S('f.woff2'), bin(`${MARK}-f`));
				await put(root, S('img/i.png'), bin(`${MARK}-i`));
				// 장면은 @font-face 를 쓰지 않으므로(scene-font-face) 글꼴 파일도 url() 로 부른다
				await withMainCss(
					root,
					"@import './base.css';\n.q { background: url('./f.woff2'); }\n.p { background-image: image-set('./img/i.png' 1x); }"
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

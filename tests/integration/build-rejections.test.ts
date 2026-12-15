import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, type BuildJson } from '../../src/slices/stage-build/index.server.ts';
import { FIXTURE_CONTENT, HUB, quietLog, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';
import { addFixtureScene, copyFixtureContent, install } from '../helpers/content.ts';

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});

const BAD = 'bad-scene';

const sceneTs = (id: string): string =>
	`import { defineScene } from '@presentation-hub/scene-kit';\n\n` +
	`export default defineScene({ id: '${id}', version: 1, name: '거절 시험', kind: 'slide', props: {} });\n`;

// 내용 사본에 장면 하나를 더한다. script 는 Scene.svelte 의 스크립트 몸이다
const addScene = async (root: string, script: string, markup = '<p>x</p>', id = BAD): Promise<void> => {
	const dir = join(root, 'scenes', BAD);
	await mkdir(dir, { recursive: true });
	await writeFile(join(dir, 'scene.ts'), sceneTs(id));
	await writeFile(join(dir, 'Scene.svelte'), `<script lang="ts">\n${script}\n</script>\n\n${markup}\n`);
};

// 장면 폴더 안에 파일 하나를 둔다
const addFile = async (root: string, rel: string, text: string): Promise<void> => {
	const file = join(root, 'scenes', BAD, rel);
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, text);
};

// Svelte 없이 mount.ts 로 그리는 장면
const addModuleScene = async (root: string, mount: string): Promise<void> => {
	await addFile(root, 'scene.ts', sceneTs(BAD));
	await addFile(root, 'mount.ts', mount);
};

const editPackage = async (root: string, edit: (pkg: { dependencies: Record<string, string> }) => void): Promise<void> => {
	const path = join(root, 'package.json');
	const pkg = JSON.parse(await readFile(path, 'utf8'));
	edit(pkg);
	await writeFile(path, `${JSON.stringify(pkg, null, '\t')}\n`);
};

const TIMER = 'export const t = () => setTimeout(() => {}, 0);\n';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="#abcdef"/></svg>\n';

// 스타일 블록을 가진 Scene.svelte
const addStyledScene = (root: string, style: string): Promise<void> =>
	addScene(root, '', `<p class="p">x</p>\n\n<style>\n${style}\n</style>`);

// 내용 뿌리 아래에 패키지 폴더를 두고 file: 의존성으로 적은 뒤 잠금 파일을 고친다
const addFilePackage = async (root: string, name: string, indexJs: string): Promise<void> => {
	const dir = join(root, 'packages', name);
	await mkdir(dir, { recursive: true });
	await writeFile(join(dir, 'package.json'), `{"name":"${name}","version":"1.0.0","type":"module","main":"index.js"}\n`);
	await writeFile(join(dir, 'index.js'), indexJs);
	await editPackage(root, (pkg) => {
		pkg.dependencies[name] = `file:./packages/${name}`;
	});
	await install(root, ['--no-frozen-lockfile']);
};

type Setup = (root: string) => Promise<void>;

const CASES: [string, string, Setup][] = [
	[
		'장면이 ../../decks/demo/deck.json 을 import',
		'import-outside-scene-root',
		async (root) => {
			await mkdir(join(root, 'decks/demo'), { recursive: true });
			await writeFile(join(root, 'decks/demo/deck.json'), '{"title":"비공개"}\n');
			await addScene(root, "\timport deck from '../../decks/demo/deck.json';", '<p>{deck.title}</p>');
		}
	],
	[
		'장면 폴더 안의 링크가 뿌리 밖 파일을 가리킴',
		'import-outside-scene-root',
		async (root) => {
			await writeFile(join(root, 'outside.ts'), "export const secret = '비공개';\n");
			await addScene(root, "\timport { secret } from './link.ts';", '<p>{secret}</p>');
			await symlink(join(root, 'outside.ts'), join(root, 'scenes', BAD, 'link.ts'));
		}
	],
	[
		'뿌리 밖을 가리키는 링크를 #조각을 붙여 import',
		'import-outside-scene-root',
		async (root) => {
			await writeFile(join(root, 'outside.ts'), "export const secret = '비공개';\n");
			await addScene(root, "\timport { secret } from './link.ts#x';", '<p>{secret}</p>');
			await symlink(join(root, 'outside.ts'), join(root, 'scenes', BAD, 'link.ts'));
		}
	],
	[
		'장면이 \\0 으로 시작하는 가상 모듈 이름을 import',
		'import-outside-scene-root',
		(root) => addScene(root, "\timport secret from '\\0secret';", '<p>{secret}</p>')
	],
	[
		'장면이 .lib/ 폴더의 파일을 import',
		'import-outside-scene-root',
		async (root) => {
			await addFile(root, '.lib/t.ts', TIMER);
			await addScene(root, "\timport { t } from './.lib/t.ts';\n\tt();");
		}
	],
	[
		'장면이 장면 폴더 안 node_modules 의 파일을 import',
		'import-outside-scene-root',
		async (root) => {
			await addFile(root, 'node_modules/t.js', TIMER);
			await addScene(root, "\timport { t } from './node_modules/t.js';\n\tt();");
		}
	],
	[
		'<style> 의 @import 가 ./.lib/ 의 CSS 를 부름',
		'import-outside-scene-root',
		async (root) => {
			await addFile(root, '.lib/x.css', '.p { color: #123456; }\n');
			await addStyledScene(root, "\t@import './.lib/x.css';");
		}
	],
	[
		'<style> 의 url() 이 ./.lib/ 의 그림을 가리킴',
		'import-outside-scene-root',
		async (root) => {
			await addFile(root, '.lib/i.svg', SVG);
			await addStyledScene(root, "\t.p { background: url('./.lib/i.svg'); }");
		}
	],
	[
		'장면이 import 한 main.css 가 ./.lib/ 의 CSS 를 @import',
		'import-outside-scene-root',
		async (root) => {
			await addFile(root, '.lib/x.css', '.p { color: #123456; }\n');
			await addFile(root, 'main.css', "@import './.lib/x.css';\n");
			await addScene(root, "\timport './main.css';", '<p class="p">x</p>');
		}
	],
	[
		'장면이 import 한 main.css 의 url() 이 ./.lib/ 의 그림을 가리킴',
		'import-outside-scene-root',
		async (root) => {
			await addFile(root, '.lib/i.svg', SVG);
			await addFile(root, 'main.css', ".p { background: url('./.lib/i.svg'); }\n");
			await addScene(root, "\timport './main.css';", '<p class="p">x</p>');
		}
	],
	[
		'장면이 import 한 main.css 가 뿌리 밖 ../../outside.css 를 @import',
		'import-outside-scene-root',
		async (root) => {
			await writeFile(join(root, 'outside.css'), '.p { color: #fedcba; }\n');
			await addFile(root, 'main.css', "@import '../../outside.css';\n");
			await addScene(root, "\timport './main.css';", '<p class="p">x</p>');
		}
	],
	[
		'<style> 의 url() 이 뿌리 밖 ../../secret.svg 를 가리킴',
		'import-outside-scene-root',
		async (root) => {
			await writeFile(join(root, 'secret.svg'), SVG);
			await addStyledScene(root, "\t.p { background: url('../../secret.svg'); }");
		}
	],
	[
		'내용 패키지가 허브 src/slices 의 파일을 절대 경로로 다시 내보냄',
		'hub-internal-import',
		async (root) => {
			const target = join(HUB, 'src/slices/stage-build/generation.values.ts');
			await addFilePackage(root, 'hub-reexport', `export { FsPath } from ${JSON.stringify(target)};\n`);
			await addScene(root, "\timport { FsPath } from 'hub-reexport';", '<p>{String(FsPath)}</p>');
		}
	],
	[
		'장면이 setTimeout 을 쓰는 .jsx 파일을 import',
		'forbidden-api',
		async (root) => {
			await addFile(root, 't.jsx', TIMER);
			await addScene(root, "\timport { t } from './t.jsx';\n\tt();");
		}
	],
	[
		'장면이 setTimeout 을 쓰는 .cjs 파일을 import',
		'forbidden-api',
		async (root) => {
			await addFile(root, 't.cjs', 'exports.t = () => setTimeout(() => {}, 0);\n');
			await addScene(root, "\timport { t } from './t.cjs';\n\tt();");
		}
	],
	[
		'장면이 $app/state 를 import',
		'hub-internal-import',
		(root) => addScene(root, "\timport { page } from '$app/state';", '<p>{page.url}</p>')
	],
	['장면이 setTimeout 을 부름', 'forbidden-api', (root) => addScene(root, '\tsetTimeout(() => {}, 10);')],
	['장면이 Math.random 을 부름', 'forbidden-api', (root) => addScene(root, '\tconst r = Math.random();', '<p>{r}</p>')],
	[
		'장면이 requestAnimationFrame 을 한 번만 부름',
		'forbidden-api',
		(root) => addScene(root, '\trequestAnimationFrame(() => {});')
	],
	[
		'장면이 const raf = window.requestAnimationFrame 으로 별칭을 만듦',
		'forbidden-api',
		(root) => addScene(root, '\tconst raf = window.requestAnimationFrame;\n\traf(() => {});')
	],
	['장면이 globalThis.setTimeout 을 부름', 'forbidden-api', (root) => addScene(root, '\tglobalThis.setTimeout(() => {}, 0);')],
	[
		'장면이 const M = Math 로 객체의 별칭을 만들어 M.random() 을 부름',
		'forbidden-api',
		(root) => addScene(root, '\tconst M = Math;\n\tconst r = M.random();', '<p>{r}</p>')
	],
	[
		'장면의 .ts 도움 파일이 const D = Date 로 별칭을 만들어 D.now() 를 부름',
		'forbidden-api',
		async (root) => {
			await addFile(root, 'clock.ts', 'const D = Date;\nexport const now = (): number => D.now();\n');
			await addScene(root, "\timport { now } from './clock.ts';", '<p>{now()}</p>');
		}
	],
	[
		'모듈 장면의 mount.ts 가 Date.now() 를 부름',
		'forbidden-api',
		(root) =>
			addModuleScene(
				root,
				'export function mount(target: HTMLElement) {\n\ttarget.textContent = String(Date.now());\n' +
					'\treturn { update() {}, destroy() {} };\n}\n'
			)
	],
	[
		'장면의 .ts 도움 파일이 const { random } = Math 로 구조 분해',
		'forbidden-api',
		async (root) => {
			await addFile(root, 'noise.ts', 'const { random } = Math;\nexport const noise = (): number => random();\n');
			await addScene(root, "\timport { noise } from './noise.ts';", '<p>{noise()}</p>');
		}
	],
	[
		'Scene.svelte 의 템플릿 식이 setTimeout 을 부름',
		'forbidden-api',
		(root) => addScene(root, '', '<button onclick={() => setTimeout(() => {}, 0)}>x</button>')
	],
	[
		'장면이 svelte/motion 의 spring 을 import',
		'forbidden-api',
		(root) => addScene(root, "\timport { spring } from 'svelte/motion';\n\tconst s = spring(0);", '<p>{$s}</p>')
	],
	[
		'내용 package.json 이 svelte 를 적음',
		'content-declares-hub-package',
		(root) =>
			editPackage(root, (pkg) => {
				pkg.dependencies.svelte = '^5.60.2';
			})
	],
	[
		'내용 package.json 이 devDependencies 에 scene-kit 을 적음',
		'content-declares-hub-package',
		async (root) => {
			const path = join(root, 'package.json');
			const pkg = JSON.parse(await readFile(path, 'utf8'));
			pkg.devDependencies = { ...pkg.devDependencies, '@presentation-hub/scene-kit': 'workspace:*' };
			await writeFile(path, `${JSON.stringify(pkg, null, '\t')}\n`);
		}
	],
	// 금지 목록의 항목마다 거절되는지는 scene-source.test.ts 의 표가 본다. 여기는 그 목록이 빌드까지 이어졌는지 대표 칸으로 본다.
	['장면이 setInterval 을 부름', 'forbidden-api', (root) => addScene(root, '\tsetInterval(() => {}, 1000);')],
	['장면이 performance.now 를 부름', 'forbidden-api', (root) => addScene(root, '\tconst t = performance.now();', '<p>{t}</p>')],
	[
		'장면의 .ts 도움 파일이 new Worker 를 만듦',
		'forbidden-api',
		async (root) => {
			await addFile(root, 'spawn.ts', "export const w = (): Worker => new Worker('worker.js');\n");
			await addScene(root, "\timport { w } from './spawn.ts';\n\tw();");
		}
	],
	[
		'장면의 .ts 도움 파일이 import.meta.url 로 자산 주소를 만듦',
		'forbidden-api',
		async (root) => {
			await addFile(root, 'asset.ts', "export const url = new URL('./dot.svg', import.meta.url).href;\n");
			await addFile(root, 'dot.svg', SVG);
			await addScene(root, "\timport { url } from './asset.ts';", '<p>{url}</p>');
		}
	],
	[
		'장면이 ?worker 쿼리로 워커를 import',
		'forbidden-api',
		async (root) => {
			await addFile(root, 'w.ts', 'export {};\n');
			await addScene(root, "\timport W from './w.ts?worker';\n\tconst w = new W();");
		}
	],
	['scene.ts 의 id 가 폴더 이름과 다름', 'scene-id-mismatch', (root) => addScene(root, '', '<p>x</p>', 'other-name')],
	[
		'scene.ts 의 선언이 꼴에 맞지 않음(version 0)',
		'scene-definition',
		async (root) => {
			await addScene(root, '');
			await addFile(root, 'scene.ts', sceneTs(BAD).replace('version: 1', 'version: 0'));
		}
	],
	[
		'scene.ts 가 version 2 인데 migrate 가 없음',
		'scene-definition',
		async (root) => {
			await addScene(root, '');
			await addFile(root, 'scene.ts', sceneTs(BAD).replace('version: 1', 'version: 2'));
		}
	],
	[
		'scene.ts 가 불러올 때 던짐',
		'scene-definition',
		async (root) => {
			await addScene(root, '');
			await addFile(root, 'scene.ts', `const stop = (): void => {\n\tthrow new Error('장면을 읽다가 멈췄다');\n};\nstop();\n${sceneTs(BAD)}`);
		}
	],
	[
		'scene.ts 가 불러올 때 document 를 만짐',
		'scene-definition',
		async (root) => {
			await addScene(root, '');
			await addFile(root, 'scene.ts', `export const width = document.body.clientWidth;\n${sceneTs(BAD)}`);
		}
	],
	['Scene.svelte 의 문법이 깨짐', 'compile-failed', (root) => addScene(root, '', '<p>{</p>')],
	[
		'잠금 파일과 맞지 않는 package.json',
		'install-failed',
		(root) =>
			editPackage(root, (pkg) => {
				pkg.dependencies['d3-ease'] = '3.0.1';
			})
	]
];

const SCENE_RULES = [
	'import-outside-scene-root',
	'hub-internal-import',
	'forbidden-api',
	'scene-id-mismatch',
	'scene-definition'
];

const build = async (contentRoot: string): Promise<{ result: BuildJson; cacheDir: string }> => {
	const cache = await tempDir('ph-cache-');
	cleanups.push(cache.cleanup);
	const result = await buildGeneration({ hubRoot: HUB, contentRoot, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, quietLog);
	return { result, cacheDir: cache.dir };
};

const rejected = async (setup: Setup): Promise<{ result: BuildJson; cacheDir: string }> => {
	const content = await copyFixtureContent();
	cleanups.push(content.cleanup);
	await setup(content.root);
	return build(content.root);
};

// 거절이 그 규칙 하나뿐이고, 장면에서 난 거절이면 그 장면을 가리킨다
const expectRejected = (result: BuildJson, rule: string): void => {
	expect(result.ok).toBe(false);
	if (result.ok) return;
	expect(result.errors.map((e) => e.rule), JSON.stringify(result.errors)).toEqual([rule]);
	const [error] = result.errors;
	if (SCENE_RULES.includes(rule)) expect(error?.scene).toBe(BAD);
	expect(error?.message).not.toBe('');
};

describe('buildGeneration 의 거절', () => {
	it.each(CASES)('%s → %s', async (_name, rule, setup) => {
		const { result } = await rejected(setup);
		expectRejected(result, rule);
	});

	it('scene.ts 의 선언이 틀린 장면이 둘이면 둘 다 scene-definition 으로, 저마다의 까닭과 함께 보고한다', async () => {
		const scene = (id: string, change: [string, string]): string => sceneTs(id).replace(...change);
		const { result, cacheDir } = await rejected(async (root) => {
			for (const [id, change] of [
				['bad-beats', ['props: {}', 'props: {}, beats: [0.5]']],
				['bad-select', ["import { defineScene }", "import { defineScene, select }"]]
			] satisfies [string, [string, string]][]) {
				const dir = join(root, 'scenes', id);
				await mkdir(dir, { recursive: true });
				await writeFile(join(dir, 'Scene.svelte'), '<p>x</p>\n');
				await writeFile(join(dir, 'scene.ts'), scene(id, change));
			}
			const file = join(root, 'scenes/bad-select/scene.ts');
			const text = await readFile(file, 'utf8');
			await writeFile(file, text.replace('props: {}', "props: { side: select({ label: '자리', options: [] }) }"));
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors.map((e) => [e.rule, e.scene])).toEqual([
			['scene-definition', 'bad-beats'],
			['scene-definition', 'bad-select']
		]);
		expect(result.errors[0]?.message).toContain('beats 는 1 로 끝나야 한다');
		expect(result.errors[1]?.message).toContain('props.side');
		// 기기의 경로가 까닭에 실리지 않는다
		expect(JSON.stringify(result.errors)).not.toContain(cacheDir);
		expect(JSON.stringify(result.errors)).not.toMatch(/\/Users\/|\/private\/|\/var\/folders/);
		// 실패한 빌드는 세대 폴더도 임시 폴더도 남기지 않는다
		const left = existsSync(join(cacheDir, 'generations')) ? await readdir(join(cacheDir, 'generations')) : [];
		expect(left).toEqual([]);
	});

	it('내용 폴더의 부모 node_modules 에만 있는 패키지를 import 하면 import-outside-scene-root 로 거절된다', async () => {
		// 내용 폴더를 제 node_modules 를 가진 부모 폴더 아래에 둔다. Node 의 해석은 부모의 node_modules 로 올라간다
		const parent = await tempDir('ph-parent-');
		cleanups.push(parent.cleanup);
		const root = join(parent.dir, 'content');
		await cp(FIXTURE_CONTENT, root, { recursive: true, filter: (from) => !from.split(/[/\\]/).includes('node_modules') });
		const leaky = join(parent.dir, 'node_modules/leaky');
		await mkdir(leaky, { recursive: true });
		await writeFile(join(leaky, 'package.json'), '{"name":"leaky","version":"1.0.0","type":"module","main":"index.js"}\n');
		await writeFile(join(leaky, 'index.js'), "export const leak = 'leaky-package-body';\n");
		await addScene(root, "\timport { leak } from 'leaky';", '<p>{leak}</p>');
		expectRejected((await build(root)).result, 'import-outside-scene-root');
	});

	it('link: 의존성이 허브 src 안을 가리키면 그 패키지의 import 가 hub-internal-import 로 거절된다', async () => {
		const content = await copyFixtureContent();
		cleanups.push(content.cleanup);
		await editPackage(content.root, (pkg) => {
			pkg.dependencies['hub-inside'] = `link:${join(HUB, 'src/slices/stage-build')}`;
		});
		// 잠금 파일에 링크를 적는다. 빌더는 잠금 파일대로만 설치한다
		await install(content.root, ['--no-frozen-lockfile']);
		await addScene(content.root, "\timport { buildGeneration } from 'hub-inside/index.server.ts';", '<p>{String(buildGeneration)}</p>');
		expectRejected((await build(content.root)).result, 'hub-internal-import');
	});

	it('시험 안에서 도는 빌드는 설치와 Vite 의 기록을 받은 기록처로만 쓰고 표준 오류에 쓰지 않는다', async () => {
		const content = await copyFixtureContent();
		cleanups.push(content.cleanup);
		await addScene(content.root, '', '<p>{</p>');
		const cache = await tempDir('ph-cache-');
		cleanups.push(cache.cleanup);
		let logged = '';
		const stderr = vi.spyOn(process.stderr, 'write');
		try {
			const result = await buildGeneration({ hubRoot: HUB, contentRoot: content.root, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, (text) => {
				logged += text;
			});
			expectRejected(result, 'compile-failed');
			expect(stderr).not.toHaveBeenCalled();
		} finally {
			stderr.mockRestore();
		}
		// 설치가 돌았고(표식이 없는 사본), Vite 가 실패를 기록했다
		expect(logged).not.toBe('');
	});

	it('내용 package.json 에 적지 않은 패키지가 node_modules 에 있어도 장면의 import 는 import-outside-scene-root 로 거절된다', async () => {
		const content = await copyFixtureContent();
		cleanups.push(content.cleanup);
		// 한 번 빌드해 설치 표식을 남긴다. 다음 빌드는 설치를 건너뛰므로 손으로 넣은 패키지가 남는다
		expect((await build(content.root)).result.ok).toBe(true);
		const sneaky = join(content.root, 'node_modules/sneaky');
		await mkdir(sneaky, { recursive: true });
		await writeFile(join(sneaky, 'package.json'), '{"name":"sneaky","version":"1.0.0","type":"module","main":"index.js"}\n');
		await writeFile(join(sneaky, 'index.js'), "export const sneaky = 'sneaky-package-body';\n");
		await addScene(content.root, "\timport { sneaky } from 'sneaky';", '<p>{sneaky}</p>');
		expectRejected((await build(content.root)).result, 'import-outside-scene-root');
	});

	it('CSS 가 뿌리 밖 파일을 부르는 빌드는 그 파일을 어디에도 내놓지 않는다', async () => {
		const byName = new Map(CASES.map(([name, , setup]) => [name, setup]));
		for (const name of [
			'장면이 import 한 main.css 가 뿌리 밖 ../../outside.css 를 @import',
			'<style> 의 url() 이 뿌리 밖 ../../secret.svg 를 가리킴'
		]) {
			const setup = byName.get(name);
			if (setup === undefined) throw new Error(`시험의 경우가 없다: ${name}`);
			const { result, cacheDir } = await rejected(setup);
			expect(result.ok, name).toBe(false);
			// 세대 폴더도 임시 폴더도 남지 않는다
			const gens = join(cacheDir, 'generations');
			expect(existsSync(gens) ? await readdir(gens) : [], name).toEqual([]);
		}
	});

	it('거절된 빌드는 세대 폴더를 남기지 않는다', async () => {
		// Vite 가 도는 중에 거절되는 경우와 그 앞에서 거절되는 경우
		const byName = new Map(CASES.map(([name, , setup]) => [name, setup]));
		for (const name of ['장면이 ../../decks/demo/deck.json 을 import', '장면이 setTimeout 을 부름']) {
			const setup = byName.get(name);
			if (setup === undefined) throw new Error(`시험의 경우가 없다: ${name}`);
			const { result, cacheDir } = await rejected(setup);
			expect(result.ok).toBe(false);
			const gens = join(cacheDir, 'generations');
			expect(existsSync(gens) ? await readdir(gens) : []).toEqual([]);
		}
	});
});

// tests/fixtures/bad-scenes/ 의 위반 장면과 그 규칙. 장면 이름은 폴더 이름이다
const BAD_SCENES: [string, string][] = [
	['bad-units', 'relative-unit'],
	['bad-css-var', 'scene-css-var'],
	['bad-font', 'scene-css-font'],
	['bad-keyframes', 'scene-css-keyframes'],
	['bad-global', 'scene-css-global'],
	['bad-font-face', 'scene-font-face'],
	['forbidden-date', 'forbidden-api'],
	['forbidden-eval', 'forbidden-api'],
	['forbidden-svelte-transition', 'forbidden-api']
];

describe('장면 정적 검사', () => {
	it.each(BAD_SCENES)('bad-scenes/%s 를 %s 로 거절한다', async (name, rule) => {
		const { result, cacheDir } = await rejected((root) => addFixtureScene(root, `bad-scenes/${name}`));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		// 한 장면에서 같은 규칙이 여러 번 걸릴 수 있다(import 와 지시자). 다른 규칙은 없다
		expect([...new Set(result.errors.map((e) => e.rule))], JSON.stringify(result.errors)).toEqual([rule]);
		for (const error of result.errors) {
			expect(error.scene).toBe(name);
			// 메시지는 내용 뿌리 기준의 파일 경로를 가리킨다
			expect(error.message).toContain(`scenes/${name}/Scene.svelte`);
		}
		const gens = join(cacheDir, 'generations');
		expect(existsSync(gens) ? await readdir(gens) : []).toEqual([]);
	});

	it('테마 계약 이름과 그 장면이 선언한 --scene-* 만 부르는 장면은 통과한다', async () => {
		const content = await copyFixtureContent();
		cleanups.push(content.cleanup);
		await addStyledScene(
			content.root,
			[
				'\t.p {',
				'\t\t--scene-gap: var(--spacing-4);',
				'\t\t--scene-face: var(--font-heading);',
				'\t\tpadding: var(--scene-gap) 5%;',
				'\t\tcolor: var(--color-text-primary);',
				'\t\tfont: 700 32px/1.2 var(--scene-face), sans-serif;',
				'\t\tanimation: rise var(--transition-fast) both;',
				'\t}',
				'\t.p :global(strong) {',
				'\t\tfont-family: var(--font-mono);',
				'\t}',
				'\t@keyframes rise {',
				'\t\tfrom { opacity: 0; }',
				'\t\tto { opacity: 1; }',
				'\t}'
			].join('\n')
		);
		const { result } = await build(content.root);
		expect(result.ok, JSON.stringify(result)).toBe(true);
	});
});

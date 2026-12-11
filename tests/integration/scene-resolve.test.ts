import { realpathSync } from 'node:fs';
import { readFile, mkdir, mkdtemp, rm, rmdir, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build, resolveConfig, type Plugin, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveContentPaths, sceneRoots, type ContentPaths } from '../../vite/content.ts';
import { HUB_ROOT } from '../../vite/paths.ts';
import { scenesPlugin } from '../../vite/scenes/plugin.ts';
import { copyFixtureContent, type FixtureContent } from '../helpers/content.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// [import 줄, 거절 까닭의 한 토막]. 까닭이 길마다 다르면 null 로 두고 거절만 본다.
const REJECTED: [string, string | null][] = [
	["import '../../outside.ts'", '장면 뿌리 밖의 파일이다'], // 내용 폴더에 만든 파일
	["import './link-out/x.ts'", '장면 뿌리 밖의 파일이다'], // 장면 뿌리 안의 링크가 밖의 파일을 가리킨다
	["import { defineScene } from '#lib/scene-kit/index.ts'", '허브 내부 이름(#)'],
	["import { page } from '$app/state'", null], // dev 에서는 별칭이 바꾼 절대 경로로 들어온다
	["import { x } from 'left-pad-not-installed'", '선언된 패키지가 아니다'], // 허브 package.json 에 없는 이름
	["import { scenes } from 'virtual:scenes'", '장면 목록(virtual:scenes)'], // 허브의 장면 목록
	// 선언된 패키지 이름 뒤의 . 이나 .. 마디. exports 가 없는 패키지는 그 패키지 밖의 허브 파일로 풀린다.
	["import { x } from 'pngjs/../../examples/content/decks/demo/deck.json'", '. 이나 .. 마디'],
	["import { x } from 'pngjs/../../AGENTS.md?raw'", '. 이나 .. 마디'],
	["import { x } from 'globals/../../src/lib/server/media/manifest.ts'", '. 이나 .. 마디'],
	["import { x } from 'pngjs/./package.json?raw'", '. 이나 .. 마디'], // 패키지 안으로 풀리지만 . 마디다
	// Vite 내부 주소의 머리. 정확한 이름(/@vite/client 등)만 넘긴다.
	["import { x } from '/@vite/../../decks/demo/deck.json'", 'Vite 내부 주소(/@vite/·/@id/)'],
	["import { x } from '/@id/../../decks/demo/deck.json'", 'Vite 내부 주소(/@vite/·/@id/)'],
	// import.meta.glob 은 장면에서 쓰지 않는다. 키만 쓰는 꼴은 import 없이 파일 이름의 글자로 바뀐다.
	["const names = Object.keys(import.meta.glob('../../decks/*/deck.json'))", 'import.meta.glob'],
	["const mods = import.meta.glob('./*.ts', { eager: true })", 'import.meta.glob']
];

// 선언된 패키지 안의 깊은 경로는 풀린다. [이름, 탐침, 풀린 모듈의 id 가 맞을 꼴]
const ALLOWED: [string, Probe, RegExp][] = [
	['svelte/easing', { line: "import { cubicOut } from 'svelte/easing'", markup: '<p>{cubicOut(0.5)}</p>' }, /easing/],
	// exports 가 없는 패키지 안의 파일
	['pngjs/package.json?raw', { line: "import pkg from 'pngjs/package.json?raw'", markup: '<p>{pkg.length}</p>' }, /pngjs[/\\]package\.json/]
];

// 장면 import 의 허용 목록(AGENTS.md 「장면 규칙」). 이름으로 거절하는 꼴: [import 줄, 장면 폴더에 둘 파일, 까닭의 토막].
// 파일은 있어서, 거절이 '없는 파일' 때문이 아님을 본다.
const ONE = 'export default 1;\n';
const REFUSED_FORMS: [string, Record<string, string>, string][] = [
	["import x from './part.js#section'", { 'part.js': ONE }, '조각(#)'],
	["import x from './helper.js?x.css'", { 'helper.js': ONE }, '질의'],
	["import x from './helper.js?worker-x'", { 'helper.js': ONE }, '질의'],
	// Vite 와 Svelte 가 장면에서 스스로 내는 import 에 ?import&raw 는 없다(시험 전체의 resolveId 기록)
	["import x from './helper.js?import&raw'", { 'helper.js': ONE }, '질의'],
	["import x from './w.js?worker&inline'", { 'w.js': ONE }, '질의'],
	// Svelte 의 가상 스타일 질의는 그 .svelte 파일 자신이 부를 때만이다
	["import x from './helper.js?svelte&type=style&lang.css'", { 'helper.js': ONE }, '질의'],
	["import x from './Other.svelte?svelte&type=style&lang.css'", { 'Other.svelte': '<p>o</p>\n' }, '질의'],
	// Vite 가 .css?url 을 구울 때 그 파일 자신에게 넣는 ?transform-only 는 그때만이다
	["import x from './s.css?transform-only'", { 's.css': 'p { color: red; }\n' }, '질의'],
	["import x from './x.mdx'", { 'x.mdx': ONE }, '확장자 .mdx'],
	["import x from './helper'", { helper: ONE }, '확장자 없음'],
	["import x from './x.cjs'", { 'x.cjs': ONE }, '확장자 .cjs'],
	["import x from './shader.glsl?raw'", { 'shader.glsl': 'void main() {}\n' }, '확장자 .glsl'],
	["import x from 'pngjs/package.json?import'", {}, '질의'],
	["import x from 'pngjs/package.json#x'", {}, '조각(#)']
];

// 허용 목록의 모든 종류를 한 장면이 부른다. 파일 이름과 내용. 그림·영상·소리·글꼴은 바이트를 보지 않으므로 아무 글이나 둔다.
const ALLOWED_FILES: Record<string, string> = {
	'h.ts': 'export const t = 1;\n',
	'h.js': "export const j = 'ALLOWED-KINDS-MARKER';\n",
	'h.mjs': 'export const m = 3;\n',
	'Part.svelte': '<b>part</b>\n',
	's.css': 'p { color: red; }\n',
	'u.css': '.css-url-marker { color: red; }\n',
	'd.json': '{"d":4}\n',
	'w.js': 'self.postMessage(1);\n',
	'sw.js': 'self.onconnect = () => {};\n',
	...Object.fromEntries(
		['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'ogg', 'm4a', 'woff', 'woff2', 'ttf', 'otf'].map(
			(ext) => [`a.${ext}`, ext === 'svg' ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : 'x']
		)
	)
};
const ALLOWED_IMPORTS = [
	"import { defineScene } from '@presentation-hub/scene-kit'",
	"import { t } from './h.ts'",
	"import { j } from './h.js'",
	"import { m } from './h.mjs'",
	"import Part from './Part.svelte'",
	"import './s.css'",
	"import inlineCss from './s.css?inline'",
	"import cssUrl from './u.css?url'",
	"import d from './d.json'",
	"import W from './w.js?worker'",
	"import SW from './sw.js?sharedworker'",
	"import svgText from './a.svg?raw'",
	"import pngUrl from './a.png?url'",
	"import pngInline from './a.png?inline'",
	...['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'ogg', 'm4a', 'woff', 'woff2', 'ttf', 'otf'].map(
		(ext) => `import ${ext}File from './a.${ext}'`
	)
];
const ALLOWED_USES =
	'[defineScene, t, j, m, inlineCss, cssUrl, d, W, SW, svgText, pngUrl, pngInline, ' +
	['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'ogg', 'm4a', 'woff', 'woff2', 'ttf', 'otf']
		.map((ext) => `${ext}File`)
		.join(', ') +
	']';
const ALLOWED_SCENE =
	`<script lang="ts">\n\t${ALLOWED_IMPORTS.join(';\n\t')};\n\tconst all = ${ALLOWED_USES};\n</script>\n\n` +
	'<p>{all.length}</p>\n<Part />\n\n<style>\n\tp { color: blue; }\n</style>\n';

// 장면 스타일이 장면 폴더 밖을 부른다. 장면 폴더에서 ../../ 는 내용 뿌리다.
const DECK_URL = 'p { background: url(../../decks/demo/deck.json); }';
// CSS Modules 가 composes … from 으로 가져오는 파일. 글꼴 이름은 줄이기를 거쳐도 남는다.
const COMPOSED_CSS = '.x {\n\tfont-family: "COMPOSES-BOUNDARY-MARKER";\n}\n';
// 장면이 worker 를 만드는 두 꼴과, worker 가 장면 폴더 밖에 닿는 두 길
const WORKER_FORMS: [string, Probe][] = [
	['new Worker(new URL())', { line: "const w = new Worker(new URL('./w.js', import.meta.url), { type: 'module' })", markup: '<p>{String(w)}</p>' }],
	['?worker', { line: "import W from './w.js?worker'", markup: '<p>{String(W)}</p>' }]
];
const WORKER_REACHES: [string, string][] = [
	['import', "import deck from '../../decks/demo/deck.json';\nself.postMessage(deck);\n"],
	['new URL', "self.postMessage(new URL('../../decks/demo/deck.json', import.meta.url).href);\n"]
];

// 자기 폴더와 scene-kit·valibot 만 부르는 worker
const WORKER_OK_FILES = {
	'w.js':
		"import { MEDIA_REF } from '@presentation-hub/scene-kit';\nimport * as v from 'valibot';\nimport { mark } from './helper.js';\n" +
		'self.postMessage([mark, v.parse(v.string(), String(MEDIA_REF))]);\n',
	'helper.js': "export const mark = 'WORKER-OK-MARKER';\n"
};

// 장면 파일의 원본 맵이 장면 밖의 파일을 가리킨다. 개발 서버가 그 맵을 읽어 원본 글을 내보내면 안 된다.
const MAP_MARKER = 'SOURCE-MAP-BOUNDARY-MARKER';
const MAP_DIR = 'probe-map';
const base64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');
// 장면 폴더(scenes/<id>/)에서 ../../ 는 내용 뿌리다.
const OUTSIDE_SOURCE_MAP = { version: 3, sources: [`../../decks/${MAP_DIR}/secret.txt`], names: [], mappings: 'AAAA' };
// [꼴, 파일 이름, 파일의 글, 요청에 붙일 질의]
const SOURCE_MAP_FORMS: [string, string, string, string][] = [
	['an inline //# map', 'm.js', `export const m = 1;\n//# sourceMappingURL=data:application/json;base64,${base64(OUTSIDE_SOURCE_MAP)}\n`, ''],
	['an inline /*# */ map', 'm.js', `export const m = 1;\n/*# sourceMappingURL=data:application/json;base64,${base64(OUTSIDE_SOURCE_MAP)} */\n`, ''],
	['a //# map file outside the scene', 'm.js', `export const m = 1;\n//# sourceMappingURL=../../decks/${MAP_DIR}/m.js.map\n`, ''],
	['an inline //# map in TypeScript', 'm.ts', `export const m = 1;\n//# sourceMappingURL=data:application/json;base64,${base64(OUTSIDE_SOURCE_MAP)}\n`, ''],
	// 개발 서버는 worker 의 첫 파일을 이 질의로 부른다
	['an inline //# map in a worker file', 'w.js', `export const m = 1;\n//# sourceMappingURL=data:application/json;base64,${base64(OUTSIDE_SOURCE_MAP)}\n`, '?worker_file&type=module'],
	// 맨 svelte 질의는 vite-plugin-svelte 의 가상 스타일(?svelte&type=style&lang.css)이 아니다. Vite 가 파일을 읽는다.
	['an inline //# map with a bare ?svelte query', 'm.js', `export const m = 1;\n//# sourceMappingURL=data:application/json;base64,${base64(OUTSIDE_SOURCE_MAP)}\n`, '?svelte'],
	// 대조: JSON 을 모듈로 부를 때(?import)도 장면 밖의 글이 나가지 않는다.
	['an inline //# map in a JSON file', 'm.json', `{"m":1}\n//# sourceMappingURL=data:application/json;base64,${base64(OUTSIDE_SOURCE_MAP)}\n`, '?import'],
	// 스타일시트의 맵은 지금 Vite 가 내보내는 맵에 넣지 않는다. 주석을 지워도 스타일시트가 그대로 나가는지 함께 본다.
	['an inline /*# */ map in a stylesheet', 'm.css', `p { color: red; }\n/*# sourceMappingURL=data:application/json;base64,${base64(OUTSIDE_SOURCE_MAP)} */\n`, '']
];

// 장면 코드가 import.meta.url 로 장면 폴더 밖을 부른다. 화면에 써서 남긴다.
const DECK_NEW_URL = { line: "const u = new URL('../../decks/demo/deck.json', import.meta.url).href", markup: '<p>{u}</p>' };

const ENTRY = 'virtual:test-entry';
const ALL_SCENES =
	"import { scenes } from 'virtual:scenes';\n" +
	'export default Promise.all(scenes.flatMap((s) => [s.def(), s.component(), s.preview()]));\n';

// 진입 모듈을 가상 모듈로 넘긴다.
function entry(code: string): Plugin {
	return {
		name: 'test-entry',
		resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : null),
		load: (id) => (id === `\0${ENTRY}` ? code : null)
	};
}

function buildWith(o: { content: ContentPaths; scenes: boolean; code: string; extra?: Plugin[] }): Promise<Rolldown.RolldownOutput> {
	const plugins = [svelte(), entry(o.code), ...(o.extra ?? [])];
	if (o.scenes) plugins.push(scenesPlugin({ roots: sceneRoots(HUB_ROOT, o.content), hubRoot: HUB_ROOT }));
	return build({
		configFile: false,
		logLevel: 'silent',
		plugins,
		build: { write: false, rolldownOptions: { input: ENTRY } }
	}) as Promise<Rolldown.RolldownOutput>;
}

function buildError(o: Parameters<typeof buildWith>[0]): Promise<unknown> {
	return buildWith(o).then(
		() => undefined,
		(e: unknown) => e
	);
}

// 거절은 플러그인의 오류로만 인정한다. 바깥 메시지는 Rolldown이 앞에 무언가를 붙이므로 보지 않는다.
function pluginRejection(e: unknown): string | undefined {
	const errors = (e as { errors?: { plugin?: string; message?: string }[] }).errors ?? [];
	return errors.find((x) => x.plugin === 'presentation-hub:scenes' && x.message?.includes('장면 import 거절:'))?.message;
}

// worker 는 따로 굽히므로 그 안의 거절은 worker 플러그인의 오류 안에 [plugin presentation-hub:scenes] 로 실려 온다.
function workerRejection(e: unknown): string | undefined {
	const errors = (e as { errors?: { message?: string }[] }).errors ?? [];
	return errors.find((x) => x.message?.includes('[plugin presentation-hub:scenes]') && x.message.includes('장면 import 거절:'))?.message;
}

function outputText(out: Rolldown.RolldownOutput): string {
	return out.output.map((o) => (o.type === 'chunk' ? o.code : String(o.source))).join('\n');
}

function moduleIds(out: Rolldown.RolldownOutput): string[] {
	return out.output.flatMap((o) => (o.type === 'chunk' ? o.moduleIds : []));
}

// 이 실행이 만든 것만 적어 두고 거꾸로 지운다. 내용 뿌리는 실제 내용 리포일 수 있으므로(HUB_TEST_CONTENT)
// 있는 이름은 덮지 않고 실패한다(쓰기는 wx, 폴더는 재귀 없는 mkdir).
class Made {
	private paths: { path: string; dir: boolean }[] = [];

	async dir(path: string): Promise<string> {
		await mkdir(path);
		this.paths.push({ path, dir: true });
		return path;
	}

	async tempDir(prefix: string): Promise<string> {
		const path = await mkdtemp(prefix);
		this.paths.push({ path, dir: true });
		return path;
	}

	async file(path: string, body: string): Promise<string> {
		await writeFile(path, body, { flag: 'wx' });
		this.paths.push({ path, dir: false });
		return path;
	}

	async link(target: string, path: string): Promise<void> {
		await symlink(target, path);
		this.paths.push({ path, dir: false });
	}

	// 폴더는 빈 것만 지운다(rmdir). 남이 넣은 것이 있으면 지우지 않고 실패한다.
	async undo(): Promise<void> {
		let first: unknown;
		for (const p of this.paths.splice(0).toReversed()) {
			try {
				await (p.dir ? rmdir(p.path) : rm(p.path, { force: true }));
			} catch (e) {
				if ((e as NodeJS.ErrnoException).code !== 'ENOENT') first ??= e;
			}
		}
		if (first) throw first;
	}
}

// scene 이 있으면 Scene.svelte 를 그 글 그대로 쓴다.
type Probe = { line?: string; markup?: string; style?: string; files?: Record<string, string>; scene?: string };

// 장면 폴더 하나를 만든다. import 한 줄을 Scene.svelte 에 담고, 가져온 이름은 한 번 써서 남긴다.
// link-out 은 내용 뿌리의 linked/ 를 가리킨다.
async function writeProbe(made: Made, scenes: string, id: string, p: Probe): Promise<string> {
	const dir = await made.dir(join(scenes, id));
	await made.file(
		join(dir, 'scene.ts'),
		`import { defineScene, text } from '@presentation-hub/scene-kit';\n` +
			`export default defineScene({ id: '${id}', version: 1, name: '${id}', kind: 'slide', props: { t: text({ label: 't' }) } });\n`
	);
	const names = p.line ? /\{\s*(\w+)\s*\}/.exec(p.line)?.[1] : undefined;
	const keep = names ? `\tconst keep = [${names}];\n\tvoid keep;\n` : '';
	const script = p.line ? `<script lang="ts">\n\t${p.line};\n${keep}</script>\n\n` : '';
	const style = p.style ? `\n<style>\n\t${p.style}\n</style>\n` : '';
	await made.file(join(dir, 'Scene.svelte'), p.scene ?? `${script}${p.markup ?? `<p>${id}</p>`}\n${style}`);
	for (const [name, body] of Object.entries(p.files ?? {})) await made.file(join(dir, name), body);
	await made.link(join(scenes, '..', 'linked'), join(dir, 'link-out'));
	return join(dir, 'Scene.svelte');
}

// 내용 뿌리에 장면 뿌리 밖의 파일 둘을 둔다. 묶였는지 볼 수 있게 부수 효과를 하나 둔다.
async function writeOutside(made: Made, root: string): Promise<void> {
	const body = (name: string) => `export const ${name} = 1;\n(globalThis as Record<string, unknown>).${name} = ${name};\n`;
	await made.file(join(root, 'outside.ts'), body('outside'));
	await made.dir(join(root, 'linked'));
	await made.file(join(root, 'linked/x.ts'), body('x'));
}

async function closeAll(steps: (() => Promise<void> | undefined)[]): Promise<void> {
	let first: unknown;
	for (const step of steps) {
		try {
			await step();
		} catch (e) {
			first ??= e;
		}
	}
	if (first) throw first;
}

describe.each(['build', 'dev'] as const)('%s', (path) => {
	let fixture: FixtureContent | undefined;
	let content: ContentPaths;
	let outside: Made | undefined;
	let hub: Hub | undefined;

	beforeAll(async () => {
		fixture = await copyFixtureContent();
		content = resolveContentPaths(fixture.dir, HUB_ROOT);
		outside = new Made();
		await writeOutside(outside, content.root);
		if (path === 'dev') hub = await startHub({ content: fixture.dir });
	});

	afterAll(() => closeAll([() => hub?.close(), () => outside?.undo(), () => fixture?.cleanup()]));

	// 장면 폴더를 만들어 body 를 돌리고, 무슨 일이 있어도 만든 것을 지운다.
	async function withProbe(id: string, p: Probe, body: (scene: string) => Promise<void>): Promise<void> {
		const made = new Made();
		try {
			await body(await writeProbe(made, content.scenes, id, p));
		} finally {
			await made.undo();
		}
	}

	it('resolves @presentation-hub/scene-kit and valibot from an external scene', async () => {
		const card = join(content.scenes, 'sample-card');
		if (path === 'build') {
			const out = await buildWith({ content, scenes: true, code: ALL_SCENES });
			const chunks = out.output.filter((o): o is Rolldown.OutputChunk => o.type === 'chunk');
			const cardChunk = chunks.find((c) => c.code.includes('SAMPLE-CARD-MARKER'));
			expect(cardChunk).toBeDefined();
			const ids = chunks.flatMap((c) => c.moduleIds);
			expect(ids).toContain(join(HUB_ROOT, 'src/lib/scene-kit/index.ts'));
			expect(ids.some((id) => /[/\\]valibot[/\\]/.test(id))).toBe(true);
		} else {
			const svelteCode = (await hub!.server.transformRequest(`/@fs${card}/Scene.svelte`))?.code ?? '';
			expect(svelteCode).toContain('/src/lib/scene-kit/index.ts');
			// 개발 서버는 valibot 을 Vite 가 미리 묶은 의존성 캐시(deps)의 파일로 푼다. 패키지 폴더 밖이지만 받는다.
			expect(svelteCode).toMatch(/\/deps\/valibot\.js/);
			const defCode = (await hub!.server.transformRequest(`/@fs${card}/scene.ts`))?.code ?? '';
			expect(defCode).toContain('/src/lib/scene-kit/index.ts');
		}
	});

	it.each(ALLOWED.map(([name, p, form], i) => [name, p, form, i] as const))(
		'resolves the deep package import %s',
		async (_name, p, form, i) => {
			await withProbe(`probe-${path}-deep-${i}`, p, async (scene) => {
				if (path === 'build') {
					const out = await buildWith({ content, scenes: true, code: ALL_SCENES });
					expect(moduleIds(out).some((id) => form.test(id))).toBe(true);
				} else {
					const code = (await hub!.server.transformRequest(`/@fs${scene}`))?.code ?? '';
					expect(code).toMatch(form);
				}
			});
		}
	);

	it.each(REJECTED.map(([line, why], i) => [line, why, i] as const))('rejects %s with the plugin error', async (line, why, i) => {
		await withProbe(`probe-${path}-${i}`, { line }, async (scene) => {
			if (path === 'build') {
				const err = await buildError({ content, scenes: true, code: ALL_SCENES });
				expect(err, '빌드가 통과했다').toBeDefined();
				expect(pluginRejection(err), String(err)).toContain(why ?? '장면 import 거절:');
			} else {
				const transformed = hub!.server.transformRequest(`/@fs${scene}`);
				await expect(transformed).rejects.toThrow('장면 import 거절:');
				if (why) await expect(transformed).rejects.toThrow(why);
			}
		});
	});

	// 허용 목록 밖의 조각·질의·확장자는 import 이름으로 거절한다. 파일을 읽기 전이다.
	it.each(REFUSED_FORMS.map(([line, files, why], i) => [line, files, why, i] as const))(
		'refuses %s by name',
		async (line, files, why, i) => {
			await withProbe(`probe-${path}-form-${i}`, { line, markup: '<p>{String(x)}</p>', files }, async (scene) => {
				if (path === 'build') {
					const err = await buildError({ content, scenes: true, code: ALL_SCENES });
					expect(err, '빌드가 통과했다').toBeDefined();
					const message = pluginRejection(err);
					expect(message, String(err)).toContain(`장면 import 거절: probe-${path}-form-${i}: ${line.split("'")[1]} — `);
					expect(message).toContain(why);
				} else {
					const transformed = hub!.server.transformRequest(`/@fs${scene}`);
					await expect(transformed).rejects.toThrow(`장면 import 거절: probe-${path}-form-${i}: ${line.split("'")[1]} — `);
					await expect(transformed).rejects.toThrow(why);
				}
			});
		}
	);

	// 대조: 허용 목록의 모든 종류(코드·스타일·JSON·그림·영상·소리·글꼴, ?raw·?url·?worker·?sharedworker·?inline,
	// Svelte 의 <style>, scene-kit)는 부를 수 있다.
	it('allows every kind on the allowlist', async () => {
		await withProbe(`probe-${path}-allowed`, { scene: ALLOWED_SCENE, files: ALLOWED_FILES }, async (scene) => {
			if (path === 'build') {
				const out = await buildWith({ content, scenes: true, code: ALL_SCENES });
				expect(outputText(out)).toContain('ALLOWED-KINDS-MARKER');
				// .css?url 은 그 스타일시트를 따로 내고 그 주소를 준다
				const sheet = out.output.find((o) => o.type === 'asset' && o.fileName.endsWith('.css') && String(o.source).includes('css-url-marker'));
				expect(sheet, '.css?url 의 스타일시트가 나오지 않았다').toBeDefined();
				expect(outputText(out)).toContain(sheet!.fileName);
			} else {
				const code = (await hub!.server.transformRequest(`/@fs${scene}`))?.code ?? '';
				expect(code).toContain('?svelte&type=style&lang.css');
				const style = await hub!.server.transformRequest(`/@fs${scene}?svelte&type=style&lang.css`);
				expect(style?.code).toContain('color: blue');
			}
		});
	});

	// 대조: 장면이 부르는 보통 .css 는 질의 없이도 스타일로 본다.
	it('rejects a url() into decks/ in a plain .css the scene imports', async () => {
		await withProbe(`probe-${path}-plain-css`, { line: "import './s.css'", files: { 's.css': DECK_URL } }, async (scene) => {
			if (path === 'build') {
				const err = await buildError({ content, scenes: true, code: ALL_SCENES });
				expect(pluginRejection(err), String(err)).toContain('url(../../decks/demo/deck.json)');
			} else {
				const css = `/@fs${realpathSync(scene.replace(/Scene\.svelte$/, 's.css'))}`;
				await expect(hub!.server.transformRequest(css)).rejects.toThrow('url(../../decks/demo/deck.json)');
			}
		});
	});

	// CSS Modules 의 composes … from 은 Vite 의 CSS Modules 가 제 해석기로 그 파일을 읽어 결과에 넣는다. 장면 플러그인의
	// resolveId·load 를 거치지 않으므로, 다른 파일을 가져오는 꼴은 장면 폴더 안의 것이어도 거절한다.
	it.each([
		['an outside file', (dir: string) => `../../decks/${dir}/outside.css`],
		['a local module', () => './local.module.css']
	])('rejects CSS Modules composes from %s', async (form, from) => {
		const decks = new Made();
		try {
			const dirName = `probe-composes-${path}-${form.replaceAll(' ', '-')}`;
			const dir = await decks.dir(join(content.decks, dirName));
			await decks.file(join(dir, 'outside.css'), COMPOSED_CSS);
			const files = { 'm.module.css': `.a {\n\tcomposes: x from '${from(dirName)}';\n}\n`, 'local.module.css': COMPOSED_CSS };
			const probe = { line: "import m from './m.module.css'", markup: '<p class={m.a}>c</p>', files };
			await withProbe(`probe-${path}-${dirName}`, probe, async (scene) => {
				if (path === 'build') {
					const err = await buildError({ content, scenes: true, code: ALL_SCENES });
					expect(err, '빌드가 통과했다').toBeDefined();
					const message = pluginRejection(err);
					expect(message, String(err)).toContain(`composes: x from '${from(dirName)}'`);
					expect(message).toContain('CSS Modules');
				} else {
					const css = `/@fs${realpathSync(scene.replace(/Scene\.svelte$/, 'm.module.css'))}`;
					await expect(hub!.server.transformRequest(css)).rejects.toThrow('CSS Modules');
				}
			});
		} finally {
			await decks.undo();
		}
	});

	// 대조: 같은 파일 안의 composes 는 다른 파일을 읽지 않으므로 받는다.
	it('builds CSS Modules composes within the same file', async () => {
		const files = { 'm.module.css': '.y {\n\tfont-family: "LOCAL-COMPOSES-MARKER";\n}\n.a {\n\tcomposes: y;\n}\n' };
		const probe = { line: "import m from './m.module.css'", markup: '<p class={m.a}>c</p>', files };
		await withProbe(`probe-${path}-composes-local`, probe, async (scene) => {
			if (path === 'build') {
				const out = await buildWith({ content, scenes: true, code: ALL_SCENES });
				expect(outputText(out)).toContain('LOCAL-COMPOSES-MARKER');
			} else {
				const css = `/@fs${realpathSync(scene.replace(/Scene\.svelte$/, 'm.module.css'))}`;
				expect((await hub!.server.transformRequest(css))?.code).toContain('LOCAL-COMPOSES-MARKER');
			}
		});
	});

	it('rejects a scene style url() into decks/ with the plugin error', async () => {
		await withProbe(`probe-${path}-css`, { style: DECK_URL }, async (scene) => {
			if (path === 'build') {
				const err = await buildError({ content, scenes: true, code: ALL_SCENES });
				expect(pluginRejection(err), String(err)).toContain('url(../../decks/demo/deck.json)');
			} else {
				// 장면을 한 번 컴파일해야 그 <style> 모듈을 부를 수 있다.
				await hub!.server.transformRequest(`/@fs${scene}`);
				await expect(hub!.server.transformRequest(`/@fs${scene}?svelte&type=style&lang.css`)).rejects.toThrow(
					'장면 import 거절:'
				);
			}
		});
	});

	it('rejects new URL(…, import.meta.url) into decks/ with the plugin error', async () => {
		await withProbe(`probe-${path}-url`, DECK_NEW_URL, async (scene) => {
			if (path === 'build') {
				const err = await buildError({ content, scenes: true, code: ALL_SCENES });
				expect(pluginRejection(err), String(err)).toContain("new URL('../../decks/demo/deck.json', import.meta.url)");
			} else {
				await expect(hub!.server.transformRequest(`/@fs${scene}`)).rejects.toThrow(
					`장면 import 거절: probe-dev-url: new URL('../../decks/demo/deck.json', import.meta.url) — 장면 폴더 밖의 파일이다`
				);
			}
		});
	});

	it.each(WORKER_FORMS.flatMap(([form, p], i) => WORKER_REACHES.map(([reach, w], j) => [form, reach, p, w, i * 2 + j] as const)))(
		'rejects a worker made by %s that reaches decks/ by %s',
		async (_form, _reach, p, w, n) => {
			await withProbe(`probe-${path}-worker-${n}`, { ...p, files: { 'w.js': w } }, async (scene) => {
				if (path === 'build') {
					const err = await buildError({ content, scenes: true, code: ALL_SCENES });
					expect(workerRejection(err), String(err)).toBeDefined();
				} else {
					// 개발 서버는 worker 를 따로 굽지 않고 보통 모듈처럼 내준다. 거절의 까닭이 decks/ 여야 한다.
					const worker = scene.replace(/Scene\.svelte$/, 'w.js');
					await expect(hub!.server.transformRequest(`/@fs${worker}?worker_file&type=module`)).rejects.toThrow(
						/장면 import 거절:.*decks\/demo\/deck\.json/
					);
				}
			});
		}
	);

	if (path === 'dev') {
		// 개발 서버는 worker 의 첫 파일 앞에 Vite 의 env 모듈 import 를 넣는다. 장면이 쓴 import 가 아니다.
		it.each(WORKER_FORMS.map(([form, p], i) => [form, p, i] as const))(
			'serves a worker made by %s that imports only its own folder, scene-kit and valibot',
			async (_form, p, i) => {
				await withProbe(`probe-dev-worker-ok-${i}`, { ...p, files: WORKER_OK_FILES }, async (scene) => {
					// 브라우저처럼 HTTP 로 받는다. 허용 경로는 실제 경로로 적혀 있다.
					const worker = realpathSync(scene.replace(/Scene\.svelte$/, 'w.js'));
					const served = await fetch(new URL(`/@fs${worker}?worker_file&type=module`, hub!.url));
					const code = await served.text();
					expect(served.status, code).toBe(200);
					// worker 가 부르는 자기 폴더의 파일을 따라가 그 내용이 오는지 본다.
					const helper = /["']([^"']*\/helper\.js[^"']*)["']/.exec(code)?.[1];
					expect(helper, code).toBeDefined();
					const helperRes = await fetch(new URL(helper!, hub!.url));
					expect(helperRes.status).toBe(200);
					expect(await helperRes.text()).toContain('WORKER-OK-MARKER');
				});
			}
		);
	}

	if (path === 'dev') {
		// 개발 서버는 파일의 sourceMappingURL 을 따라 맵을 읽고, 맵이 이름 댄 원본 파일의 글을 맵에 넣어 내보낸다.
		// 그 원본이 장면 밖(decks/ 등)이어도 읽는다. 장면 파일이 단 맵 주석은 Vite 가 읽기 전에 지워야 한다.
		it.each(SOURCE_MAP_FORMS.map(([form, name, body, query], i) => [form, name, body, query, i] as const))(
			'serves a scene file with %s without the outside source text',
			async (_form, name, body, query, i) => {
				const decks = new Made();
				try {
					const dir = await decks.dir(join(content.decks, MAP_DIR));
					await decks.file(join(dir, 'secret.txt'), `${MAP_MARKER}\n`);
					await decks.file(
						join(dir, 'm.js.map'),
						JSON.stringify({ version: 3, sources: ['secret.txt'], sourcesContent: [MAP_MARKER], names: [], mappings: 'AAAA' })
					);
					await withProbe(`probe-dev-map-${i}`, { files: { [name]: body } }, async (scene) => {
						const file = realpathSync(scene.replace(/Scene\.svelte$/, name));
						const res = await fetch(new URL(`/@fs${file}${query}`, hub!.url));
						const code = await res.text();
						expect(res.status, code).toBe(200);
						expect(code).not.toContain(MAP_MARKER);
						const maps = [...code.matchAll(/sourceMappingURL=data:application\/json;(?:charset=[^;,]+;)?base64,([A-Za-z0-9+/=]+)/g)];
						for (const [, b64] of maps) expect(Buffer.from(b64!, 'base64').toString('utf8')).not.toContain(MAP_MARKER);
						const result = await hub!.server.transformRequest(`/@fs${file}${query}`);
						expect(JSON.stringify(result?.map ?? null)).not.toContain(MAP_MARKER);
					});
				} finally {
					await decks.undo();
				}
			}
		);
	}

	if (path === 'dev') {
		// import 는 이름으로 막히지만, 개발 서버에는 주소로 바로 요청할 수 있다. Vite 가 코드로 읽는 종류(.mdx, 확장자 없는
		// 파일)라도 장면이 쓰지 않는 것이면 읽기 전에 거절한다. 맵 주석이 장면 밖을 가리켜도 그 글은 나가지 않는다.
		// Vite 는 Sec-Fetch-Dest: script 나 ?import 가 붙은 요청이면 파일 이름과 상관없이 모듈로 읽는다. 허용 목록 밖의
		// 확장자(helper.gen)도 그렇게 닿으므로 거절한다.
		it.each([
			['an .mdx file', 'x.mdx', '', {}],
			['an extensionless file', 'helper', '', {}],
			['an unlisted suffix requested as a script', 'helper.gen', '', { 'Sec-Fetch-Dest': 'script' }],
			['an unlisted suffix requested as an import', 'helper.gen', '?import', {}]
		] as const)('refuses a direct request for %s in a scene folder', async (_form, name, query, headers) => {
			const decks = new Made();
			try {
				const dir = await decks.dir(join(content.decks, MAP_DIR));
				await decks.file(join(dir, 'secret.txt'), `${MAP_MARKER}\n`);
				const body = `export const m = 1;\n//# sourceMappingURL=data:application/json;base64,${base64(OUTSIDE_SOURCE_MAP)}\n`;
				await withProbe(`probe-dev-direct-${name.replace('.', '-')}${query ? '-import' : ''}`, { files: { [name]: body } }, async (scene) => {
					const file = realpathSync(scene.replace(/Scene\.svelte$/, name));
					const res = await fetch(new URL(`/@fs${file}${query}`, hub!.url), { headers });
					const text = await res.text();
					expect(res.status, text).not.toBe(200);
					expect(text).not.toContain(MAP_MARKER);
					const maps = [...text.matchAll(/sourceMappingURL=data:application\/json;(?:charset=[^;,]+;)?base64,([A-Za-z0-9+/=]+)/g)];
					for (const [, b64] of maps) expect(Buffer.from(b64!, 'base64').toString('utf8')).not.toContain(MAP_MARKER);
					await expect(hub!.server.transformRequest(`/@fs${file}${query}`)).rejects.toThrow('장면 import 거절:');
				});
			} finally {
				await decks.undo();
			}
		});

		// 컴포넌트를 컴파일하기 전에 스타일 모듈을 먼저 부르면 vite-plugin-svelte 는 CSS 를 찾지 못해 아무것도 내지 않고,
		// Vite 가 .svelte 파일을 읽어 맵 주석을 따라간다. 맵 주석이 든 컴포넌트의 스타일 모듈은 거절한다.
		it('refuses a cold Svelte style request when the component carries a map comment', async () => {
			const decks = new Made();
			try {
				const dir = await decks.dir(join(content.decks, MAP_DIR));
				await decks.file(join(dir, 'secret.txt'), `${MAP_MARKER}\n`);
				const scene =
					`<script>\n//# sourceMappingURL=data:application/json;base64,${base64(OUTSIDE_SOURCE_MAP)}\n</script>\n\n` +
					'<p>cold</p>\n\n<style>\n\tp { color: red; }\n</style>\n';
				await withProbe('probe-dev-cold-style', { scene }, async (file) => {
					const style = `/@fs${realpathSync(file)}?svelte&type=style&lang.css`;
					const res = await fetch(new URL(style, hub!.url));
					const text = await res.text();
					expect(res.status, text).not.toBe(200);
					expect(text).not.toContain(MAP_MARKER);
					await expect(hub!.server.transformRequest(style)).rejects.toThrow('장면 import 거절: probe-dev-cold-style: Scene.svelte?svelte&type=style&lang.css');
				});
			} finally {
				await decks.undo();
			}
		});
	}

	if (path === 'build') {
		// 이 플러그인이 맡는 장면 코드와 스타일은 그 글을 돌려준다. 뒤의 로더(와 Vite 의 파일 읽기)는 그 파일을 다시 읽지
		// 않는다. 다시 읽으면 두 읽기 사이에 바뀐 파일이 검사 없이 들어갈 수 있다.
		it('serves scene code and styles from its own read', async () => {
			const seen: string[] = [];
			const recorder: Plugin = {
				name: 'test-load-recorder',
				load(id) {
					if (id.startsWith(content.scenes) || id.startsWith(realpathSync(content.scenes))) seen.push(id);
					return null;
				}
			};
			const files = { 'h.ts': 'export const t = 1;\n', 'h.js': 'export const j = 2;\n', 's.css': 'p { color: red; }\n' };
			const p = { line: "import { t } from './h.ts';\n\timport { j } from './h.js';\n\timport './s.css'", markup: '<p>{t + j}</p>', files };
			await withProbe('probe-build-own-read', p, async () => {
				await buildWith({ content, scenes: true, code: ALL_SCENES, extra: [recorder] });
				expect(seen.filter((id) => /\.(?:ts|js|mjs|svelte|css)(?:\?|$)/.test(id) && !id.includes('?svelte&type=style'))).toEqual([]);
			});
		});

		// 개발 서버만 장면 폴더의 경로(dir)를 목록에 싣는다. 구운 장면 목록에는 이 기기의 경로가 남지 않는다.
		// 장면 코드의 조각은 보지 않는다. 시험 환경의 Svelte 는 개발용으로 컴파일해 파일 이름을 넣는다.
		it('keeps scene folder paths out of the built scene list', async () => {
			const code = "import { scenes } from 'virtual:scenes';\nexport default scenes.map((s) => [s.id, s.dir]);\n";
			const out = await buildWith({ content, scenes: true, code });
			const list = out.output.find((o) => o.type === 'chunk' && o.isEntry);
			const text = list?.type === 'chunk' ? list.code : '';
			expect(text).toContain('sample-card');
			expect(text).not.toContain(content.scenes);
			expect(text).not.toContain(join(HUB_ROOT, 'src', 'scenes'));
		});

		it.each(WORKER_FORMS.map(([form, p], i) => [form, p, i] as const))(
			'builds a worker made by %s that imports only its own folder, scene-kit and valibot',
			async (_form, p, i) => {
				await withProbe(`probe-build-worker-ok-${i}`, { ...p, files: WORKER_OK_FILES }, async () => {
					const out = await buildWith({ content, scenes: true, code: ALL_SCENES });
					expect(outputText(out)).toContain('WORKER-OK-MARKER');
				});
			}
		);

		it('builds new URL(…, import.meta.url) to a file in its own folder', async () => {
			const shader = 'void main() { gl_FragColor = vec4(1.0); }';
			const p = { line: "const u = new URL('./shader.glsl', import.meta.url).href", markup: '<p>{u}</p>', files: { 'shader.glsl': shader } };
			await withProbe('probe-build-url-ok', p, async () => {
				const out = await buildWith({ content, scenes: true, code: ALL_SCENES });
				const inCode = out.output.some((o) => o.type === 'chunk' && o.code.includes(Buffer.from(shader).toString('base64')));
				const asAsset = out.output.some((o) => o.type === 'asset' && o.originalFileNames.some((f) => f.endsWith('shader.glsl')));
				expect(inCode || asAsset).toBe(true);
			});
		});

		it('builds a scene style url() to a file in its own folder', async () => {
			await withProbe('probe-build-css-ok', { style: 'p { background: url(./bg.png); }', files: { 'bg.png': 'png' } }, async () => {
				const out = await buildWith({ content, scenes: true, code: ALL_SCENES });
				const css = out.output.filter((o) => o.type === 'asset' && o.fileName.endsWith('.css'));
				expect(css.map((a) => String((a as Rolldown.OutputAsset).source)).join('\n')).toContain(
					`data:image/png;base64,${Buffer.from('png').toString('base64')}`
				);
			});
		});

		it('rejects a url() into decks/ reached through @import', async () => {
			const files = { 'inner.css': DECK_URL };
			await withProbe('probe-build-css-import', { style: '@import "./inner.css";', files }, async () => {
				const err = await buildError({ content, scenes: true, code: ALL_SCENES });
				expect(pluginRejection(err), String(err)).toContain('url(../../decks/demo/deck.json)');
			});
		});

		it('leaves out a scene whose preview.json links to the deck', async () => {
			const made = new Made();
			try {
				await writeProbe(made, content.scenes, 'probe-build-preview', {});
				const deck = join(content.decks, 'demo/deck.json');
				await made.link(deck, join(content.scenes, 'probe-build-preview/preview.json'));
				const out = await buildWith({ content, scenes: true, code: ALL_SCENES });
				const ids = moduleIds(out);
				expect(ids.some((id) => id.includes('probe-build-preview'))).toBe(false);
				expect(ids.some((id) => id.endsWith('deck.json'))).toBe(false);
			} finally {
				await made.undo();
			}
		});

		it('rejects a listed file that becomes a link out after the scan', async () => {
			await withProbe('probe-build-swap', { files: { 'preview.json': '{}' } }, async () => {
				const preview = join(content.scenes, 'probe-build-swap/preview.json');
				// 목록은 configResolved 에서 만들어진다. 그 뒤 굽기가 시작될 때 파일을 덱으로 가는 링크로 바꾼다.
				const swap: Plugin = {
					name: 'test-swap',
					async buildStart() {
						await rm(preview);
						await symlink(join(content.decks, 'demo/deck.json'), preview);
					}
				};
				const err = await buildError({ content, scenes: true, code: ALL_SCENES, extra: [swap] });
				expect(pluginRejection(err), String(err)).toContain('virtual:scenes');
			});
		});
	}
});

// 대조(build 길만): 플러그인을 뺀 같은 빌드에서는 풀린다. 그래서 위 거절이 플러그인 덕이다.
describe('without scenesPlugin', () => {
	let fixture: FixtureContent | undefined;
	let content: ContentPaths;
	let outside: Made | undefined;

	beforeAll(async () => {
		fixture = await copyFixtureContent();
		content = resolveContentPaths(fixture.dir, HUB_ROOT);
		outside = new Made();
		await writeOutside(outside, content.root);
	});

	afterAll(() => closeAll([() => outside?.undo(), () => fixture?.cleanup()]));

	it.each(REJECTED.slice(0, 3).map(([line], i) => [line, i] as const))('without scenesPlugin, %s resolves', async (line, i) => {
		const made = new Made();
		try {
			let root = content;
			if (line.includes('#lib')) {
				// #lib 은 가장 가까운 package.json 이 허브의 것일 때만 풀린다(Node의 imports 규칙).
				// 허브 밖 체크아웃에서는 플러그인이 없어도 풀리지 않으므로, 기본 예제(examples/content)처럼
				// 허브 안에 있는 내용 폴더로 대조한다. .svelte-kit 은 git이 무시하는 자리다.
				const kit = join(HUB_ROOT, '.svelte-kit');
				if (!(await stat(kit).catch(() => null))) await made.dir(kit);
				const inHub = await made.tempDir(join(kit, 'ph-probe-'));
				await made.dir(join(inHub, 'scenes'));
				root = resolveContentPaths(inHub, HUB_ROOT);
			}
			const scene = await writeProbe(made, root.scenes, `probe-control-${i}`, { line });
			// 장면 뿌리 밖의 이 파일이 실제로 묶였는지 본다
			const target = [join(root.root, 'outside.ts'), join(root.root, 'linked/x.ts'), join(HUB_ROOT, 'src/lib/scene-kit/index.ts')][i];
			const out = await buildWith({ content: root, scenes: false, code: `import ${JSON.stringify(scene)};\n` });
			expect(moduleIds(out)).toContain(target);
			// 같은 자리에서 플러그인을 넣으면 거절된다
			const err = await buildError({ content: root, scenes: true, code: ALL_SCENES });
			expect(pluginRejection(err), String(err)).toBeDefined();
		} finally {
			await made.undo();
		}
	});

	it('without scenesPlugin, new URL(…, import.meta.url) into decks/ puts the deck into the build', async () => {
		const made = new Made();
		try {
			const scene = await writeProbe(made, content.scenes, 'probe-control-url', DECK_NEW_URL);
			const out = await buildWith({ content, scenes: false, code: `import ${JSON.stringify(scene)};\n` });
			const deck = (await readFile(join(content.decks, 'demo/deck.json'))).toString('base64');
			const inCode = out.output.some((o) => o.type === 'chunk' && o.code.includes(deck));
			const asAsset = out.output.some((o) => o.type === 'asset' && o.originalFileNames.some((f) => f.endsWith('deck.json')));
			expect(inCode || asAsset).toBe(true);
			const err = await buildError({ content, scenes: true, code: ALL_SCENES });
			expect(pluginRejection(err), String(err)).toBeDefined();
		} finally {
			await made.undo();
		}
	});

	it('without scenesPlugin, a style url() into decks/ puts the deck into the build', async () => {
		const made = new Made();
		try {
			const scene = await writeProbe(made, content.scenes, 'probe-control-css', { style: DECK_URL });
			const out = await buildWith({ content, scenes: false, code: `import ${JSON.stringify(scene)};\n` });
			const deck = await readFile(join(content.decks, 'demo/deck.json'));
			const assets = out.output.filter((o): o is Rolldown.OutputAsset => o.type === 'asset');
			const embedded = assets.some(
				(a) => String(a.source).includes(deck.toString('base64')) || a.originalFileNames.some((f) => f.endsWith('deck.json'))
			);
			expect(embedded).toBe(true);
			const err = await buildError({ content, scenes: true, code: ALL_SCENES });
			expect(pluginRejection(err), String(err)).toBeDefined();
		} finally {
			await made.undo();
		}
	});
});

// 허브 설정(vite.config.ts)의 worker 굽기에도 장면 플러그인이 들어간다. 플러그인이 config 훅에서 스스로 넣는다.
describe('worker builds', () => {
	it('carry presentation-hub:scenes in the hub config', async () => {
		const config = await resolveConfig({ configFile: join(HUB_ROOT, 'vite.config.ts'), logLevel: 'silent' }, 'build');
		const worker = await config.worker.plugins([]);
		expect(worker.plugins.map((p) => p.name)).toContain('presentation-hub:scenes');
	});

	it('carry presentation-hub:scenes in a config that only lists the plugin', async () => {
		const plugin = scenesPlugin({ roots: [], hubRoot: HUB_ROOT });
		const config = await resolveConfig({ configFile: false, logLevel: 'silent', plugins: [plugin] }, 'build');
		const worker = await config.worker.plugins([]);
		expect(worker.plugins.filter((p) => p.name === 'presentation-hub:scenes')).toHaveLength(1);
	});
});

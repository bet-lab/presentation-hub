/**
 * 두 커밋의 장면 코드가 같은 그림을 그리는지 묶어서 견준다. 여러 장면이 함께 쓰는 파일은 다른 장면 때문에도 바뀌므로, 장면마다 그 장면만
 * 진입점으로 묶어 닿지 않는 선언을 덜어 낸 글을 견준다. 부작용이 있는 문은 닿은 모듈의 것이면 남는다.
 *
 * 파일을 꺼내지 않고 Git 의 내용을 바로 묶는다. 패키지와 허브의 코드는 바깥으로 두고 이름만 본다. 커밋에 묶은 장면은 언제나 지금의
 * 패키지로 지으므로 그 판의 차이는 앞 모습과 새 모습을 가르지 않는다. 묶지 못하거나 무엇을 가리키는지 알 수 없는 코드는 같다고 하지 않는다.
 *
 * Vite 를 불러오므로 서버는 이 일을 따로 띄운 프로세스(build/compare-scenes.js)에 맡긴다.
 */
import { once } from 'node:events';
import { posix } from 'node:path';
import { createInterface } from 'node:readline';
import type { Plugin } from 'vite';
import { readBlobs } from '../../platform/git-blobs.server.ts';
import { scopeClass } from './drawing-style.server.ts';
import { committedScenes, type TreeFile } from './pinned-scenes.server.ts';
import { readSceneCodesRequest, type SceneCodePairJson, type SceneCodesReplyJson } from './scene-codes.wire.ts';
import { importRefs, valueRefs } from './style-refs.server.ts';
import { SCENE_COMPILER_OPTIONS } from './svelte-options.server.ts';

const CODE = /\.[cm]?[jt]sx?$/;
const TEXT = /\.(?:[cm]?[jt]sx?|svelte|css|json|svg)$/;
// 따로 변환하는 스타일. 장면이 쓰지 않는 것이라 가리지 않고 다르다고 본다
const OTHER_STYLE = /\.(?:module\.css|scss|sass|less|styl|stylus|p(?:ost)?css|sss)$/;
// Vite 가 확장자를 붙여 보는 차례
const EXTENSIONS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];
// 묶는 도구가 따라가지 않는 자리. 무엇을 부르는지 글만으로는 알 수 없다
const UNKNOWN_PLACE = /\bimport\.meta\b|\bimport\s*\((?!\s*(?:'[^']*'|"[^"]*")\s*\))/;
// 부르기만 해서는 그림이 바뀌지 않는 허브의 패키지
const QUIET = /^(?:svelte|@presentation-hub\/scene-kit)(?:\/|$)/;
const OUTSIDE = /^(?:data:|https?:|#|\/\/)/i;

// 이름 끝을 바꿔 Vite 가 확장자를 보고 제 변환을 걸지 않게 한다. 모듈의 꼴은 load 가 정한다
const MODULE = '\0scenes/';
const ASSET = '\0blob/';
const ENTRY = '\0entry/';
const END = ':module';
const idOf = (kind: string, name: string): string => kind + name + END;
const nameIn = (kind: string, id: string): string | null =>
	id.startsWith(kind) && id.endsWith(END) ? id.slice(kind.length, -END.length) : null;

const q = (text: string): string => JSON.stringify(text);

type Loaded = { code: string; moduleType: 'js' | 'json'; moduleSideEffects: boolean };
type Commit = {
	files: ReadonlyMap<string, TreeFile>;
	/** 고친 적 없는 파일은 두 커밋이 함께 쓰므로 변환한 것을 파일 이름과 내용으로 기억한다 */
	load(path: string): Promise<Loaded>;
};

/** 스타일과 그 스타일이 가리키는 파일. 붙는 것만으로 그림이 바뀌므로 부작용이 있는 문으로 적는다 */
async function sheet(css: string): Promise<{ imports: string; effect: string }> {
	const { parse } = await import('postcss');
	const refs = new Set<string>();
	parse(css).walkDecls(({ value }) => { for (const ref of valueRefs(value)) refs.add(ref); });
	const files = [...refs].filter((ref) => !OUTSIDE.test(ref));
	const names = files.map((_, index) => 'ref' + index);
	const sheets = (await importRefs(css)).filter((ref) => !OUTSIDE.test(ref));
	const local = (ref: string) => q(/^\.{0,2}\//.test(ref) ? ref : './' + ref);
	return {
		imports: [...sheets.map((ref) => `import ${local(ref)};`), ...files.map((ref, index) => `import ${names[index]} from ${local(ref)};`)].join('\n'),
		effect: `globalThis.sceneStyle(${[q(css), ...names].join(', ')});`
	};
}

async function transform(path: string, text: string): Promise<Loaded> {
	if (path.endsWith('.json')) return { code: text, moduleType: 'json', moduleSideEffects: false };
	if (path.endsWith('.css')) {
		const { imports, effect } = await sheet(text);
		return { code: [imports, effect, `export default ${q(text)};`].join('\n'), moduleType: 'js', moduleSideEffects: true };
	}
	const { transformWithOxc } = await import('vite');
	const { compile, compileModule } = await import('svelte/compiler');
	let code: string;
	let moduleSideEffects = true;
	if (path.endsWith('.svelte')) {
		const { js, css, ast } = compile(text, {
			...SCENE_COMPILER_OPTIONS, runes: true, filename: path, css: 'external', cssHash: () => scopeClass(path)
		});
		const style = css?.code ? await sheet(css.code) : { imports: '', effect: '' };
		code = [style.imports, js.code, style.effect].join('\n');
		// 컴포넌트는 그려야 그림에 나온다. 제 요소 밖에도 걸리는 스타일과 모듈 스크립트는 부르기만 해도 붙거나 돈다
		moduleSideEffects = css?.hasGlobal === true || Boolean(ast.module);
	} else {
		code = (await transformWithOxc(text, path, { sourcemap: false })).code;
		if (/\.svelte\.[cm]?[jt]s$/.test(path)) code = compileModule(code, { ...SCENE_COMPILER_OPTIONS, filename: path }).js.code;
	}
	if (UNKNOWN_PLACE.test(code)) throw new Error(`${path}: 부르는 파일을 가릴 수 없습니다.`);
	return { code, moduleType: 'js', moduleSideEffects };
}

function resolve(files: Commit['files'], from: string, ref: string): string {
	const [, name = '', query = ''] = /^([^?#]*)(.*)$/s.exec(ref) ?? [];
	const path = posix.normalize(posix.join(posix.dirname(from), name));
	const tries = [
		path, ...EXTENSIONS.map((end) => path + end), path.replace(/\.([cm]?)js$/, '.$1ts'), path.replace(/\.js$/, '.tsx'),
		...EXTENSIONS.map((end) => path + '/index' + end)
	];
	const found = files.has(path + '/package.json') ? undefined : tries.find((file) => files.has(file));
	const file = found === undefined ? undefined : files.get(found);
	if (!file || file.link || OTHER_STYLE.test(file.path)) throw new Error(`${from}: ${ref} 를 찾을 수 없습니다.`);
	const module = CODE.test(file.path) || /\.(?:svelte|json|css)$/.test(file.path);
	if (query === '?raw' || (!module && /^(?:\?(?:url|inline|no-inline))?$/.test(query))) return idOf(ASSET, file.oid);
	if (query !== '' && !(file.path.endsWith('.css') && /^\?(?:url|inline)$/.test(query))) throw new Error(`${from}: ${ref} 를 읽을 수 없습니다.`);
	return idOf(MODULE, file.path);
}

const plugin = ({ files, load }: Commit): Plugin => ({
	name: 'presentation-hub:scene-code',
	enforce: 'pre',
	resolveId(id, importer) {
		if ([MODULE, ASSET, ENTRY].some((kind) => nameIn(kind, id) !== null)) return id;
		// 나중에 부르는 모듈을 묶을 때 Vite 가 넣는 도움 모듈
		if (id.startsWith('\0')) return null;
		const from = importer === undefined ? null : nameIn(MODULE, importer);
		if (from === null || /^[/#]/.test(id)) throw new Error(`${id} 를 찾을 수 없습니다.`);
		if (!id.startsWith('.')) return { id, external: true, moduleSideEffects: !QUIET.test(id) };
		return resolve(files, from, id);
	},
	load(id) {
		const scene = nameIn(ENTRY, id);
		const asset = nameIn(ASSET, id);
		const path = nameIn(MODULE, id);
		if (scene !== null) {
			const at = (file: string) => q(idOf(MODULE, scene + '/' + file));
			// 빌더의 장면 진입 모듈과 같은 것을 부른다(resolve-plugin.server.ts)
			return [
				files.has(scene + '/Scene.svelte')
					? `import Scene from ${at('Scene.svelte')};\nexport { Scene };`
					: `export { mount } from ${at('mount.ts')};`,
				`export { default as scene } from ${at('scene.ts')};`
			].join('\n');
		}
		if (asset !== null) return { code: `export default ${q(asset)};`, moduleType: 'js', moduleSideEffects: false };
		return path === null ? null : load(path);
	}
});

/** 장면 하나에 닿는 코드만 남긴 글 */
async function sceneCode(commit: Commit, scene: string): Promise<string> {
	const { build } = await import('vite');
	const result = await build({
		configFile: false, envDir: false, publicDir: false, logLevel: 'silent', mode: 'production', plugins: [plugin(commit)],
		build: {
			write: false, minify: false, target: 'esnext', modulePreload: false,
			rollupOptions: {
				input: idOf(ENTRY, scene), preserveEntrySignatures: 'strict',
				treeshake: { propertyReadSideEffects: false, unknownGlobalSideEffects: false },
				output: { comments: false, codeSplitting: false }
			}
		}
	});
	if (!('output' in result) && !Array.isArray(result)) throw new Error('장면을 묶은 결과를 읽을 수 없습니다.');
	return [result].flat().flatMap(({ output }) => output.map((file) => (file.type === 'chunk' ? file.code : String(file.source)))).join('\n');
}

/** 커밋들의 장면 파일. 코드의 글은 한 번에 읽는다 */
async function openCommits(repository: string, names: readonly string[]): Promise<Map<string, Commit>> {
	const trees = new Map<string, Map<string, TreeFile>>();
	for (const name of names) trees.set(name, new Map((await committedScenes(repository, name))?.map((file) => [file.path, file])));
	const wanted = new Map([...trees.values()].flatMap((files) =>
		[...files.values()].flatMap((file): [string, TreeFile][] => (!file.link && TEXT.test(file.path) ? [[file.oid, file]] : []))));
	const texts = new Map<string, string>();
	for await (const batch of readBlobs(repository, [...wanted.values()])) {
		for (const [{ oid }, bytes] of batch) texts.set(oid, bytes.toString('utf8'));
	}
	const loaded = new Map<string, Promise<Loaded>>();
	return new Map([...trees].map(([name, files]) => [name, {
		files,
		load(path) {
			const file = files.get(path);
			const text = file && texts.get(file.oid);
			if (!file || text === undefined) return Promise.reject(new Error(`${path} 를 읽을 수 없습니다.`));
			const key = file.oid + ' ' + path;
			const found = loaded.get(key) ?? transform(path, text);
			loaded.set(key, found);
			return found;
		}
	}]));
}

// 묶는 일은 도구가 여러 코어를 쓴다. 한꺼번에 띄우지 않는다
const AT_ONCE = 4;

/** 짝마다 두 커밋의 장면 코드가 같은지. 묶지 못한 것은 같다고 하지 않는다 */
export async function sameSceneBundles(repository: string, pairs: readonly SceneCodePairJson[]): Promise<boolean[]> {
	const commits = await openCommits(repository, [...new Set(pairs.flatMap(({ a, b }) => [a, b]))]);
	const codes = new Map<string, Promise<string | null>>();
	const codeOf = (name: string, scene: string): Promise<string | null> => {
		const key = name + ' ' + scene;
		const commit = commits.get(name);
		const found = codes.get(key) ?? (commit ? sceneCode(commit, scene) : Promise.reject(new Error(name))).catch((error: unknown) => {
			console.error(`${scene} 의 코드를 견주지 못했습니다.`, error);
			return null;
		});
		codes.set(key, found);
		return found;
	};
	const same: boolean[] = [];
	for (let i = 0; i < pairs.length; i += AT_ONCE) {
		same.push(...await Promise.all(pairs.slice(i, i + AT_ONCE).map(async ({ scene, a, b }) => {
			const code = await codeOf(a, scene);
			return code !== null && code === await codeOf(b, scene);
		})));
	}
	return same;
}

/** 프로세스의 본체. 표준 출력에는 답 한 줄만 남긴다. 읽지 못한 요청은 종료 코드로 알린다 */
export async function compareScenesMain(stdin: NodeJS.ReadableStream, stdout: NodeJS.WritableStream): Promise<void> {
	console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args);
	const lines = createInterface({ input: stdin, crlfDelay: Infinity });
	const { value } = await lines[Symbol.asyncIterator]().next();
	lines.close();
	const request = readSceneCodesRequest(JSON.parse(value ?? ''));
	if (!request) throw new Error('장면을 견줄 요청의 꼴이 맞지 않습니다.');
	const reply: SceneCodesReplyJson = { same: await sameSceneBundles(request.repository, request.pairs) };
	if (!stdout.write(JSON.stringify(reply) + '\n')) await once(stdout, 'drain');
}

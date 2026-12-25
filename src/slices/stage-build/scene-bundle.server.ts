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
import { scopeClass } from './drawing-style.server.ts';
import { committedScenes, readFiles, type TreeFile } from './pinned-scenes.server.ts';
import { readSceneCodesRequest, type SceneCodePairJson, type SceneCodesReplyJson } from './scene-codes.wire.ts';
import { OTHER_STYLE, UNKNOWN_PLACE } from './scene-files.server.ts';
import { importRefs, valueRefs } from './style-refs.server.ts';
import { SCENE_COMPILER_OPTIONS } from './svelte-options.server.ts';

const CODE = /\.[cm]?[jt]sx?$/;
const TEXT = /\.(?:[cm]?[jt]sx?|svelte|css|json|svg)$/;
// Vite 가 확장자를 붙여 보는 차례
const EXTENSIONS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];
// 부르기만 해서는 그림이 바뀌지 않는 허브의 패키지
const QUIET = /^(?:svelte|@presentation-hub\/scene-kit)(?:\/|$)/;
const OUTSIDE = /^(?:data:|https?:|#|\/\/)/i;

// 이름 끝을 바꿔 Vite 가 확장자를 보고 제 변환을 걸지 않게 한다. 모듈의 꼴은 load 가 정한다
const MODULE = '\0scenes/';
const BODY = '\0svelte/';
const ASSET = '\0blob/';
const ENTRY = '\0entry/';
const END = ':module';
const idOf = (kind: string, name: string): string => kind + name + END;
const nameIn = (kind: string, id: string): string | null =>
	id.startsWith(kind) && id.endsWith(END) ? id.slice(kind.length, -END.length) : null;

const q = (text: string): string => JSON.stringify(text);

type Module = { code: string; moduleType: 'js' | 'json'; moduleSideEffects: boolean };
/** body 는 컴포넌트의 본체다. 컴포넌트의 파일은 본체를 그대로 내보내는 겉이 된다 */
type Loaded = Module & { body?: Module };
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

/**
 * 컴포넌트를 겉과 본체로 가른다. 그리지 않는 컴포넌트의 본체는 그림에 나오지 않지만, 스크립트가 부르는 부작용 모듈과 스타일시트는
 * 부르기만 해도 돌고 붙어 빌더가 싣는다. 그래서 겉은 부작용이 있는 모듈로 두고 부르는 문만 이름 없이 옮겨 적는다
 */
async function component(path: string, code: string, body: Module): Promise<Loaded> {
	const { parseAst } = await import('vite');
	const called = parseAst(code).body.flatMap((node) => (node.type === 'ImportDeclaration' ? [`import ${q(node.source.value)};`] : []));
	const from = q(idOf(BODY, path));
	return {
		code: [...called, `export { default } from ${from};`, `export * from ${from};`].join('\n'), moduleType: 'js', moduleSideEffects: true, body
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
	const known = (code: string): string => {
		if (UNKNOWN_PLACE.test(code)) throw new Error(`${path}: 부르는 파일을 가릴 수 없습니다.`);
		return code;
	};
	if (path.endsWith('.svelte')) {
		const { js, css, ast } = compile(text, {
			...SCENE_COMPILER_OPTIONS, runes: true, filename: path, css: 'external', cssHash: () => scopeClass(path)
		});
		const style = css?.code ? await sheet(css.code) : { imports: '', effect: '' };
		// 제 요소 밖에도 걸리는 스타일과 모듈 스크립트는 그리지 않고 부르기만 해도 붙거나 돈다
		return component(path, js.code, {
			code: known([style.imports, js.code, style.effect].join('\n')), moduleType: 'js',
			moduleSideEffects: css?.hasGlobal === true || Boolean(ast.module)
		});
	}
	const { code } = await transformWithOxc(text, path, { sourcemap: false });
	const runes = /\.svelte\.[cm]?[jt]s$/.test(path);
	return {
		code: known(runes ? compileModule(code, { ...SCENE_COMPILER_OPTIONS, filename: path }).js.code : code), moduleType: 'js', moduleSideEffects: true
	};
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
		if ([MODULE, BODY, ASSET, ENTRY].some((kind) => nameIn(kind, id) !== null)) return id;
		// 나중에 부르는 모듈을 묶을 때 Vite 가 넣는 도움 모듈
		if (id.startsWith('\0')) return null;
		const from = importer === undefined ? null : nameIn(MODULE, importer) ?? nameIn(BODY, importer);
		if (from === null || /^[/#]/.test(id)) throw new Error(`${id} 를 찾을 수 없습니다.`);
		if (!id.startsWith('.')) return { id, external: true, moduleSideEffects: !QUIET.test(id) };
		return resolve(files, from, id);
	},
	async load(id) {
		const scene = nameIn(ENTRY, id);
		const asset = nameIn(ASSET, id);
		const path = nameIn(MODULE, id);
		const drawn = nameIn(BODY, id);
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
		if (drawn !== null) return (await load(drawn)).body ?? null;
		if (path === null) return null;
		const { code, moduleType, moduleSideEffects } = await load(path);
		return { code, moduleType, moduleSideEffects };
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
	const texts = await readFiles(repository, [...wanted.values()]);
	const loaded = new Map<string, Promise<Loaded>>();
	return new Map([...trees].map(([name, files]) => [name, {
		files,
		load(path) {
			const file = files.get(path);
			const text = file && texts.get(file.oid)?.toString('utf8');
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

/** 몇 개씩 답을 구한다. over 가 울리면 남은 것을 시작하지 않고 그때까지의 답만 준다. 답하지 못한 자리는 null 이다 */
export async function answersWithin<T, A>(
	items: readonly T[], answer: (item: T) => Promise<A>, over?: AbortSignal
): Promise<(A | null)[]> {
	const answers = items.map((): A | null => null);
	const rest = items.entries();
	const work = async () => {
		for (const [index, item] of rest) {
			if (over?.aborted) return;
			answers[index] = await answer(item);
		}
	};
	const all = Promise.all(Array.from({ length: AT_ONCE }, work));
	await (over && !over.aborted ? Promise.race([all, once(over, 'abort')]) : all);
	return [...answers];
}

/** 짝마다 두 커밋의 장면 코드가 같은지. 묶지 못한 것은 같다고 하지 않는다. over 가 울릴 때까지 견주지 못한 짝은 null 이다 */
export async function sameSceneBundles(
	repository: string, pairs: readonly SceneCodePairJson[], over?: AbortSignal
): Promise<(boolean | null)[]> {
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
	return answersWithin(pairs, async ({ scene, a, b }) => {
		const code = await codeOf(a, scene);
		return code !== null && code === await codeOf(b, scene);
	}, over);
}

/** 프로세스의 본체. 표준 출력에는 답 한 줄만 남긴다. 읽지 못한 요청은 종료 코드로 알린다. 기한을 넘긴 묶기가 남을 수 있어, 답을 쓴 뒤 끝내는 일은 진입점이 한다 */
export async function compareScenesMain(stdin: NodeJS.ReadableStream, stdout: NodeJS.WritableStream): Promise<void> {
	console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args);
	const lines = createInterface({ input: stdin, crlfDelay: Infinity });
	const { value } = await lines[Symbol.asyncIterator]().next();
	lines.close();
	const request = readSceneCodesRequest(JSON.parse(value ?? ''));
	if (!request) throw new Error('장면을 견줄 요청의 꼴이 맞지 않습니다.');
	const over = AbortSignal.timeout(request.withinMs);
	const reply: SceneCodesReplyJson = { same: await sameSceneBundles(request.repository, request.pairs, over) };
	await new Promise<void>((done) => { stdout.write(JSON.stringify(reply) + '\n', () => done()); });
}

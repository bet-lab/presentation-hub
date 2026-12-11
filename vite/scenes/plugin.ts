import { readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, posix, relative, sep } from 'node:path';
import {
	isCSSRequest,
	normalizePath,
	type EnvironmentModuleNode,
	type ErrorPayload,
	type Logger,
	type Plugin,
	type ViteDevServer
} from 'vite';
import { collectScenes, scanSceneFolders, type SceneFolder, type SceneRoot } from './collect.ts';
import { cssRefusal } from './css.ts';
import { metaUrlRefusal } from './meta-url.ts';
import {
	cleanId,
	CSS_MODULE_RE,
	CSS_MODULE_WHY,
	CSS_SKIP_QUERY_RE,
	extensionRefusal,
	isSvelteStyle,
	loadedByOthers,
	moduleKind,
	nameRefusal,
	SCRIPT_SKIP_QUERY_RE
} from './module-kind.ts';
import { isInside, realFile, stripQuery } from './real-path.ts';
import { stripSourceMapComments } from './source-map.ts';

export class SceneImportError extends Error {
	override name = 'SceneImportError';
}

const VIRTUAL_ID = 'virtual:scenes';
const RESOLVED_ID = '\0virtual:scenes';
const SCENE_KIT = '@presentation-hub/scene-kit';
// Vite가 맨 이름(패키지 이름)으로 보는 꼴과 같다.
const BARE_RE = /^(?![a-zA-Z]:)[\w@](?!.*:\/\/)/;
// 그대로 넘기는 Vite 내부 주소. 머리(/@vite/·/@id/)만 보고 넘기면 '/@vite/../…' 처럼 덱 파일로 풀리는 주소가
// 실제 경로 검사를 건너뛴다. 그래서 정확한 이름만 넘기고, 그 밖의 내부 주소는 이름으로 막는다.
const VITE_INTERNAL = new Set(['/@vite/env', '/@vite/client']);
// 개발 서버가 worker 의 첫 파일을 부를 때 붙이는 질의(Vite 의 workerFileRE 를 덮는다)
const WORKER_FILE_RE = /[?&]worker_file(?:&|$)/;
const WORKER_ENTRY_WHY = 'worker 의 첫 파일은 장면 코드(.ts·.js·.mjs·.svelte)여야 한다';

export type ScenesOptions = { roots: SceneRoot[]; hubRoot: string };

// 두 장면 뿌리를 훑어 virtual:scenes 를 만들고, 장면 파일의 import 를 7.2절의 규칙으로 판정한다.
// 개발 서버와 굽기가 이 플러그인을 함께 쓴다. 장면이 만드는 worker 는 따로 굽히므로(Vite 는 그 굽기에
// worker.plugins 만 넣는다) 이 플러그인이 config 훅에서 worker.plugins 에도 자신을 넣는다.
// 그래서 이 플러그인을 넣은 설정이면 어디서든 worker 굽기에도 같은 규칙이 걸린다.
export function scenesPlugin(o: ScenesOptions): Plugin {
	return createScenesPlugin(o, false);
}

function createScenesPlugin(o: ScenesOptions, inWorker: boolean): Plugin {
	const hubPackage = join(o.hubRoot, 'package.json');
	const declared = declaredPackages(hubPackage);
	const sceneKitDir = join(o.hubRoot, 'src/lib/scene-kit');
	// 개발 서버는 worker 의 첫 파일 앞에 import '/@vite/env' 를 넣고, 별칭이 그것을 이 주소로 바꾼다.
	// 장면이 쓴 import 가 아니므로 막지 않는다.
	const viteEnvId = posix.join('/@fs/', normalizePath(createRequire(hubPackage).resolve('vite/dist/client/env.mjs')));
	const realRoots = new Map<string, string>();
	let scenes: SceneFolder[] = [];
	let dev = false;
	// load 가 읽어 낸 .svelte 의 글. transform 이 디스크를 다시 읽지 않고 이 글로 본다(그사이 파일이 바뀔 수 있다).
	// 환경(client·ssr)마다 따로 쥐고, transform 이 꺼내면 지운다.
	const loaded = new Map<string, string>();
	const loadedKey = (env: { name: string } | undefined, id: string) => `${env?.name ?? ''}\0${id}`;
	const keepLoaded = (env: { name: string } | undefined, id: string, code: string) => loaded.set(loadedKey(env, id), code);
	const takeLoaded = (env: { name: string } | undefined, id: string): string | undefined => {
		const key = loadedKey(env, id);
		const code = loaded.get(key);
		loaded.delete(key);
		return code;
	};

	// 뿌리의 실제 경로. 아직 없는 뿌리는 주어진 경로를 그대로 쓰고, 생기면 다시 구한다.
	const realRoot = (dir: string): string => {
		const known = realRoots.get(dir);
		if (known) return known;
		try {
			const real = realpathSync(dir);
			realRoots.set(dir, real);
			return real;
		} catch {
			return dir;
		}
	};

	// 선언된 패키지의 실제 폴더. pnpm 은 직접 의존성을 허브의 node_modules/<이름> 에 링크로 둔다. 없으면 null.
	const packageDir = (pkg: string): string | null => {
		try {
			return realpathSync(join(o.hubRoot, 'node_modules', pkg));
		} catch {
			return null;
		}
	};

	const inRoots = (file: string): boolean => o.roots.some((r) => isInside(r.dir, file) || isInside(realRoot(r.dir), file));

	// 파일이 든 목록의 장면 폴더. 목록의 폴더는 실제 경로다.
	const sceneAt = (file: string): SceneFolder | undefined => scenes.find((s) => isInside(s.dir, realFile(file)));

	// 장면 뿌리 안이지만 지금 목록의 어느 장면 폴더에도 들지 않는 파일인가.
	const unlisted = (file: string): boolean => inRoots(file) && !sceneAt(file);

	// 모듈들을 부르는 목록의 장면 id. importer 를 거슬러 올라가며 목록의 장면 폴더 안의 모듈을 찾는다(그 모듈 자신도 센다).
	// 장면 뿌리 밖의 모듈(허브 쪽)에서는 더 올라가지 않는다. worker 가 부르는 파일은 장면 폴더 안의 worker 첫 파일로 닿는다.
	const scenesUsing = (start: Iterable<EnvironmentModuleNode>): Set<string> => {
		const ids = new Set<string>();
		const seen = new Set<EnvironmentModuleNode>();
		const stack = [...start];
		for (let m = stack.pop(); m; m = stack.pop()) {
			if (seen.has(m)) continue;
			seen.add(m);
			if (!m.file || !inRoots(m.file)) continue;
			const scene = sceneAt(m.file);
			if (scene) ids.add(scene.id);
			stack.push(...m.importers);
		}
		return ids;
	};

	// 모듈에서 importer 를 거슬러 올라가 살아 있는 모듈에 닿는가(그 모듈 자신도 센다). 살아 있는 모듈은 파일이 없거나
	// (가상 모듈), 장면 뿌리 밖이거나, 목록의 장면 폴더 안의 것이다. 장면 뿌리 안의 공용 파일은 그것을 부르는 장면으로,
	// worker 가 부르는 파일은 장면 폴더 안의 worker 첫 파일로 닿는다.
	const reachesLive = (start: EnvironmentModuleNode): boolean => {
		const seen = new Set<EnvironmentModuleNode>();
		const stack = [start];
		for (let m = stack.pop(); m; m = stack.pop()) {
			if (seen.has(m)) continue;
			seen.add(m);
			if (!m.file || !unlisted(m.file)) return true;
			stack.push(...m.importers);
		}
		return false;
	};

	// importer 가 장면 뿌리 안의 파일이면 그 뿌리와 장면 id 를 돌려준다.
	const sceneOf = (importer: string): { root: string; id: string } | null => {
		if (importer.startsWith('\0')) return null;
		const file = stripQuery(importer);
		for (const r of o.roots) {
			const root = realRoot(r.dir);
			if (isInside(root, file)) return { root, id: relative(root, file).split(sep)[0]! };
		}
		return null;
	};

	return {
		name: 'presentation-hub:scenes',
		enforce: 'pre',

		// Vite 는 worker.plugins 를 사용자 값 뒤에 이어 붙인다. worker 굽기 안의 인스턴스는 더 넣지 않는다.
		config() {
			if (inWorker) return;
			return { worker: { plugins: () => [createScenesPlugin(o, true)] } };
		},

		configResolved(config) {
			dev = config.command === 'serve';
			// 시작할 때 겹친 id가 있으면 허브가 뜨지 않는다(7.2절).
			scenes = collectScenes(o.roots).scenes;
		},

		async resolveId(id, importer, options) {
			// 장면 목록이 부르는 파일은 장면 뿌리 안이어야 한다. 훑은 뒤 링크로 바뀐 파일을 여기서 한 번 더 막는다.
			if (importer === RESOLVED_ID) {
				if (id.startsWith('\0') || id.startsWith('/@vite/')) return null;
				const resolved = await this.resolve(id, importer, { ...options, skipSelf: true });
				if (!resolved) return null;
				const real = realFile(resolved.id);
				if (resolved.external || !o.roots.some((r) => isInside(realRoot(r.dir), real)))
					throw new SceneImportError(`장면 import 거절: ${VIRTUAL_ID}: ${id} — 장면 뿌리 밖의 파일이다: ${real}`);
				return resolved;
			}

			// worker 굽기의 첫 파일(new Worker(new URL(…)) 이 가리킨 파일)은 import 가 아니어서 importer 가 없다. Vite 는
			// 질의를 뗀 그 파일을 따로 굽는다. 장면 뿌리 안의 것이면 코드여야 한다.
			if (inWorker && !importer && options.isEntry) {
				const entry = sceneOf(id);
				if (entry && moduleKind(id) !== 'script')
					throw new SceneImportError(`장면 import 거절: ${entry.id}: ${relative(join(entry.root, entry.id), id)} — ${WORKER_ENTRY_WHY}`);
			}

			const scene = importer ? sceneOf(importer) : null;
			if (!importer || !scene) return id === VIRTUAL_ID ? RESOLVED_ID : null;

			const reject = (why: string): never => {
				throw new SceneImportError(`장면 import 거절: ${scene.id}: ${id} — ${why}`);
			};
			const resolveFrom = (from: string) => this.resolve(id, from, { ...options, skipSelf: true });

			// 0. 장면은 허브의 장면 목록을 부르지 않는다. 장면끼리는 서로 모른다.
			const plain = stripQuery(id).replace(/^\/@id\//, '').replace(/^__x00__/, '\0');
			if (plain === VIRTUAL_ID || plain === RESOLVED_ID) reject(`허브의 장면 목록(${VIRTUAL_ID})은 부르지 않는다`);

			// 1. 플러그인의 가상 모듈과 Vite 내부 주소(정확한 이름)는 그대로 넘긴다.
			if (id.startsWith('\0') || VITE_INTERNAL.has(id) || id === viteEnvId) return null;

			// 2. 이름으로 막는다.
			if (id.startsWith('#')) reject(`허브 내부 이름(#)은 부르지 않는다. ${SCENE_KIT} 을 쓴다`);
			if (id.startsWith('$lib') || id.startsWith('$app')) reject('SvelteKit 별칭($lib·$app)은 부르지 않는다');
			if (id.startsWith('/@fs/')) reject('/@fs/ 주소는 부르지 않는다');
			if (id.startsWith('/@vite/') || id.startsWith('/@id/')) reject('Vite 내부 주소(/@vite/·/@id/)는 부르지 않는다');
			// 조각(#)은 쓰지 않고, 질의는 허용 목록의 것만 그 꼴 그대로 쓴다(module-kind.ts). Vite 는 질의로 그 파일을 무엇으로
			// 읽을지 정하므로(?x.css 는 스타일, ?import&raw 는 글) 목록 밖의 질의는 아래 검사가 본 꼴과 다른 처리로 이어진다.
			// vite-plugin-svelte 가 .svelte 의 컴파일 결과에 넣는 그 파일 자신의 스타일 모듈은 받는다.
			const nameWhy = nameRefusal(id, importer);
			if (nameWhy) reject(nameWhy);

			// 3. 맨 이름은 허브 package.json 에 선언된 패키지여야 하고, 허브 뿌리에서 푼다. 풀린 실제 경로는 그 패키지의
			//    실제 폴더 안이어야 한다(scene-kit 은 src/lib/scene-kit). exports 가 없는 패키지는 'pngjs/../../AGENTS.md'
			//    처럼 그 패키지 밖의 허브 파일로 풀리고, 굽기에는 fs.deny 가 없어 그 파일이 구운 파일에 들어간다. 그래서
			//    패키지 이름 뒤의 경로에 . 이나 .. 마디가 있으면 풀기 전에 막고, 풀린 경로도 패키지 폴더로 묶는다.
			const pkg = packageName(id);
			if (pkg !== null) {
				if (!declared.has(pkg)) reject('허브 package.json 에 선언된 패키지가 아니다');
				if (subPathSegments(id, pkg).some((s) => s === '.' || s === '..'))
					reject('패키지 이름 뒤의 경로에 . 이나 .. 마디를 쓰지 않는다');
				const resolved = await resolveFrom(hubPackage);
				if (!resolved) return reject('허브 뿌리에서 풀리지 않는다');
				// 서버 쪽에서 바깥 모듈로 남긴 패키지는 경로 없이 이름으로 온다.
				if (resolved.external && !isAbsolute(stripQuery(resolved.id))) return resolved;
				const real = realFile(resolved.id);
				if (!isInside(o.hubRoot, real)) reject(`허브 뿌리 밖으로 풀렸다: ${real}`);
				if (pkg === SCENE_KIT) {
					if (!isInside(sceneKitDir, real)) reject(`src/lib/scene-kit 밖으로 풀렸다: ${real}`);
				} else {
					// 개발 서버는 맨 이름을 Vite 가 미리 묶은 의존성 캐시의 파일로 풀기도 한다. 그 캐시는 개발 서버에서만 받는다.
					const home = packageDir(pkg);
					const inPackage = home !== null && isInside(home, real);
					if (!inPackage && !(dev && isInside(depsDir(this.environment), real))) reject(`패키지 ${pkg} 의 폴더 밖으로 풀렸다: ${real}`);
				}
				return resolved;
			}

			// 4. 그 밖(상대 경로, 절대 경로, 별칭이 바꾼 경로)은 실제 경로가 그 장면 뿌리 안이어야 하고, 그 파일의 확장자가
			//    허용 목록에 있어야 한다(확장자가 없는 파일은 받지 않는다).
			const resolved = await resolveFrom(importer);
			if (!resolved) return null;
			if (resolved.external) reject('바깥 주소는 부르지 않는다');
			const real = realFile(resolved.id);
			if (!isInside(scene.root, real)) reject(`장면 뿌리 밖의 파일이다: ${real}`);
			const kindWhy = extensionRefusal(stripQuery(resolved.id)) ?? extensionRefusal(real);
			if (kindWhy) reject(kindWhy);
			return resolved;
		},

		// 장면 스타일(Scene.svelte 의 <style>, 장면이 부르는 .css)의 url()·@import 와
		// 장면 코드(.ts·.js·.mjs·.svelte)의 new URL(<주소>, import.meta.url)·import.meta.glob 을 본다.
		// 부르는 파일은 그 장면 폴더 안의 것만이다. 코드인지는 질의와 조각을 뗀 파일로 정한다(module-kind.ts).
		// 스타일로는 그 파일이 스타일인 것에 더해, Vite 의 css 플러그인처럼 id 전체가 스타일인 것(helper.js?x.css)도 본다.
		// Vite 의 css·asset 플러그인이 풀기 전에 본다(enforce: 'pre').
		async transform(code, id) {
			if (id.startsWith('\0')) return null;
			const scene = sceneOf(id);
			if (!scene) return null;
			const kind = moduleKind(id);
			const asCss = (kind === 'style' || isCSSRequest(id)) && !CSS_SKIP_QUERY_RE.test(id);
			const asScript = kind === 'script' && !SCRIPT_SKIP_QUERY_RE.test(id);
			const svelteSource = takeLoaded(this.environment, id);
			if (!asCss && !asScript) return null;
			const file = realFile(cleanId(id));
			const hashResolves = async (value: string, from: string) => {
				try {
					return (await this.resolve(value, from, { skipSelf: true })) !== null;
				} catch {
					// 패키지 imports 에 없는 이름이다(Vite 도 이때 그대로 둔다).
					return false;
				}
			};
			const folder = join(scene.root, scene.id);
			const found =
				(asCss ? await cssRefusal(code, file, folder, hashResolves) : null) ??
				(asScript ? await metaUrlRefusal(code, file, folder, hashResolves, svelteSource) : null);
			if (found) throw new SceneImportError(`장면 import 거절: ${scene.id}: ${found.ref} — ${found.why}`);
			return null;
		},

		// 장면의 코드와 스타일 파일은 이 플러그인이 읽어 낸다. 읽은 글을 그대로 내므로 Vite 가 파일을 다시 읽지 않고,
		// 위 transform 이 본 글과 컴파일되는 글이 같다(.svelte 는 읽은 글을 transform 까지 쥐고 있다). 그 글에서 원본 맵
		// 주석(sourceMappingURL)은 지운다. Vite 는 파일을 읽으며 그 주석을 따라 맵 파일을 읽고, 맵이 이름 댄 원본 파일의
		// 글을 내보내는 맵에 넣는다. 그 파일이 장면 밖(decks/ 등)이어도 읽는다(패키지 밖을 막는 검사는 node_modules 안의
		// 파일에만 건다). 질의가 붙은 id 도 낸다(worker 의 첫 파일은 ?worker_file 로 오고, ?t= 는 개발 서버의 갱신이다).
		// 다른 로더가 코드를 내는 id(loadedByOthers)와 그 밖의 파일(그림·JSON 등)은 건드리지 않는다.
		// Vite 가 코드나 스타일로 읽지만 장면이 쓰지 않는 종류(.mdx, 확장자 없는 파일 등)는 거절한다. import 는 resolveId 가
		// 막지만, 개발 서버에 주소로 바로 한 요청과 new Worker(new URL()) 의 첫 파일은 resolveId 를 거치지 않는다.
		load(id) {
			if (id === RESOLVED_ID) return sceneModule(scenes, dev);
			if (id.startsWith('\0')) return null;
			const file = cleanId(id);
			const scene = sceneOf(file);
			if (!scene) return null;
			const refuse = (why: string): never => {
				throw new SceneImportError(`장면 import 거절: ${scene.id}: ${relative(join(scene.root, scene.id), id)} — ${why}`);
			};
			// .svelte 의 스타일 모듈은 vite-plugin-svelte 가 컴파일한 CSS 로 낸다. 컴포넌트를 컴파일하기 전이면 그 플러그인은
			// 아무것도 내지 않고, Vite 가 .svelte 파일을 읽으며 맵 주석을 따라간다. 장면의 .svelte 는 맵 주석을 달지 않으므로
			// 맵 주석이 있으면 거절한다.
			if (isSvelteStyle(id)) {
				const text = readText(file);
				if (text !== null && stripSourceMapComments(text) !== text)
					refuse('.svelte 파일에 원본 맵 주석(sourceMappingURL)이 있다. 장면의 .svelte 는 맵 주석을 달지 않는다');
				return null;
			}
			// 허용 목록 밖의 확장자는 거절한다. Vite 는 Sec-Fetch-Dest: script 나 ?import 가 붙은 요청이면 파일 이름과
			// 상관없이 모듈로 읽고, 그 파일의 맵 주석을 따라간다. 목록의 그림·영상·소리·글꼴·JSON 은 Vite 의 로더에 맡긴다.
			// CSS Modules 는 Vite 가 질의까지 본 id 전체로 정하므로(helper.js?x.module.css) id 전체로도 본다.
			const kindWhy = CSS_MODULE_RE.test(id) ? CSS_MODULE_WHY : extensionRefusal(file);
			if (kindWhy) return refuse(kindWhy);
			const kind = moduleKind(id);
			// worker 의 첫 파일은 코드여야 한다. 개발 서버는 그 파일을 ?worker_file 로 부른다(굽기는 resolveId 에서 본다).
			if (WORKER_FILE_RE.test(id) && kind !== 'script') return refuse(WORKER_ENTRY_WHY);
			if (loadedByOthers(id) || (kind !== 'script' && kind !== 'style')) return null;
			const text = readText(file);
			if (text === null) return null;
			const code = stripSourceMapComments(text);
			if (file.endsWith('.svelte')) keepLoaded(this.environment, id, code);
			return { code, map: null };
		},

		// 목록에서 빠진 장면의 모듈은 어디서도 부르지 않는 채로 모듈 그래프에 남는다. 그 파일의 알림이 목록을 다시
		// 만든 뒤에 오면 Vite 는 받아 줄 곳 없는 모듈로 보고 페이지를 통째로 다시 불러온다. 리눅스의 chokidar 는
		// 폴더가 지워졌다는 알림을 먼저 내고 그 안 파일의 알림은 100ms 늦게 내므로, 장면 폴더의 이름을 바꾸거나
		// 지우면 이 차례가 된다. 그래서 살아 있는 모듈에 닿지 않는 모듈만 갱신에서 뺀다. 목록은 watchRoots 가 따로
		// 다시 보낸다. 폴더만 보면 장면이 부르는 공용 파일을 빼고, import 로 닿는지만 보면 worker 를 뺀다(worker
		// 주소는 import 가 아닌 글자다). 그래서 둘을 함께 본다.
		hotUpdate(options) {
			if (!inRoots(options.file)) return;
			const kept = options.modules.filter(reachesLive);
			const graph = this.environment.moduleGraph;
			// 지운 파일을 부르던 모듈은 Vite 가 변환 결과를 그대로 두고 import 주소만 새로 쓴다(soft invalidation).
			// 그러면 브라우저는 지워진 파일을 404 로 받고 오류는 어디에도 알려지지 않아, 장면의 칸이 앞 코드로 남는다.
			// 그 모듈을 다시 변환하게 해 import 를 풀지 못했다는 오류가 vite:error 로 그 장면의 칸에 닿게 한다.
			if (options.type === 'delete') for (const m of kept) for (const importer of m.importers) graph.invalidateModule(importer);
			else if (this.environment.name === 'client') {
				// 장면 폴더 밖의 파일(공용 파일 등)이 바뀌면 그것을 부르는 장면에도 ph:scene-changed 를 보낸다. 그래야
				// 그 파일 때문에 실패한 칸이 다시 불러온다. 파일이 든 폴더의 장면에는 watchRoots 가 보낸다.
				const own = sceneAt(options.file)?.id;
				const ids = [...scenesUsing(kept)].filter((id) => id !== own);
				if (ids.length) {
					// 다시 불러오는 칸이 받는 장면 코드가 이 파일을 새 주소(?t=)로 부르도록, 알리기 전에 이 갱신의 시각을
					// 매긴다. 앞 주소는 브라우저가 실패로 기억하고 있다. Vite 도 같은 시각을 매기지만 뒤의 hotUpdate 가 다
					// 끝난 다음이고, .svelte 파일이면 vite-plugin-svelte 의 hotUpdate 가 컴파일을 기다리는 사이에 칸이
					// 먼저 다시 불러올 수 있다.
					for (const m of kept) graph.invalidateModule(m, new Set(), options.timestamp, true);
					for (const id of ids) this.environment.hot.send({ type: 'custom', event: 'ph:scene-changed', data: { id } });
				}
			}
			return kept.length === options.modules.length ? undefined : kept;
		},

		configureServer(server) {
			const current = () => scenes;
			const replace = (next: SceneFolder[]) => {
				scenes = next;
				reloadSceneList(server);
			};
			watchRoots(server, o.roots, inRoots, current, replace);
			tagErrors(server, inRoots, (file) => scenesUsing(server.environments.client.moduleGraph.getModulesByFile(file) ?? []));
		}
	};
}

// virtual:scenes 의 코드. 장면 코드는 부를 때 불러온다.
// 개발 서버에서는 component(bust) 가 주소에 ?t=<bust> 를 붙여 브라우저의 실패 기록을 비켜 간다.
// 개발 서버에서만 dir(장면 폴더의 실제 경로)을 넣는다. 오류 알림의 파일이 어느 장면 것인지 브라우저가 가린다.
function sceneModule(list: SceneFolder[], dev: boolean): string {
	const q = (s: string) => JSON.stringify(s);
	const rows = list.map((s) => {
		const load = (file: string) => `import(${q(file)}).then((m) => m.default)`;
		const component = dev
			? `(bust) => (bust === undefined ? import(${q(s.component)}) : import(/* @vite-ignore */ ${q(`${fsUrl(s.component)}?t=`)} + bust)).then((m) => m.default)`
			: `() => ${load(s.component)}`;
		const preview = s.preview ? `() => ${load(s.preview)}` : '() => Promise.resolve(null)';
		const dir = dev ? `, dir: ${q(normalizePath(s.dir))}` : '';
		return `\t{ id: ${q(s.id)}, origin: ${q(s.origin)}, def: () => ${load(s.def)}, component: ${component}, preview: ${preview}${dir} }`;
	});
	return `export const scenes = [\n${rows.join(',\n')}\n];\n`;
}

// 개발 서버에서 파일을 부르는 /@fs 주소. 경로의 # 와 ? 도 가려 주소의 조각이나 질의로 읽히지 않게 한다(encodeURI 는
// 둘을 그대로 둔다). 다만 Vite 8 의 개발 서버는 이렇게 가린 주소도 그 파일로 풀지 못한다(요청 주소를 decodeURI 로 풀어
// %23·%3F 가 그대로 남는다). 경로에 # 나 ? 가 든 내용 폴더는 개발 서버에서 쓸 수 없고, 여기서는 주소의 꼴만 바로 둔다.
export function fsUrl(file: string): string {
	return `/@fs${encodeURI(file).replace(/[?#]/g, encodeURIComponent)}`;
}

// chokidar 는 fs.watch 로 볼 때(리눅스의 inotify 등) 한 파일의 change 를 알린 뒤 50ms 안에 온 change 를 버리고,
// 나중에도 알리지 않는다. 그 사이에 같은 파일을 다시 쓰면(저장한 뒤 곧바로 서식을 맞추는 편집기 등) 나중 내용이
// 개발 서버에 닿지 않는다. 그래서 장면 뿌리 안 파일의 change·add 마다 그 창이 지난 뒤 파일을 다시 보고, 그사이
// 바뀌었으면 change 를 대신 알린다.
const RECHECK_MS = 75;

// 파일의 지금 상태. 없거나 볼 수 없으면 null. 타이머 안에서도 부르므로 던지지 않는다(던지면 개발 서버가 죽는다).
function fileState(file: string): string | null {
	try {
		const s = statSync(file, { throwIfNoEntry: false });
		return s ? `${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}` : null;
	} catch {
		return null;
	}
}

// 장면 뿌리 둘을 감시한다. 장면 폴더나 scene.ts·Scene.svelte 가 생기거나 지워지면 목록을 다시 만들고,
// 장면 파일의 내용이 바뀌면 보통의 HMR에 맡기면서 ph:scene-changed 를 보낸다.
function watchRoots(
	server: ViteDevServer,
	roots: SceneRoot[],
	inRoots: (file: string) => boolean,
	current: () => SceneFolder[],
	replace: (next: SceneFolder[]) => void
): void {
	const logger = server.config.logger;
	const reported = new Set<string>();
	const watcher = server.watcher;
	watcher.add(roots.map((r) => r.dir));

	// 파일마다 하나의 다시 보기만 둔다. 새 알림이 오면 그때부터 다시 잰다.
	const rechecks = new Map<string, ReturnType<typeof setTimeout>>();
	const recheck = (file: string) => {
		clearTimeout(rechecks.get(file));
		const seen = fileState(file);
		const timer = setTimeout(() => {
			rechecks.delete(file);
			// 닫힌 감시자로는 알리지 않는다(chokidar 는 close 를 부르면 closed 를 바로 세운다).
			if ((watcher as { closed?: boolean }).closed) return;
			const now = fileState(file);
			if (now === null || now === seen) return;
			// chokidar 가 알리는 꼴 그대로: 그 이벤트와 'all'
			watcher.emit('change', file);
			watcher.emit('all', 'change', file);
		}, RECHECK_MS);
		timer.unref();
		rechecks.set(file, timer);
	};

	watcher.on('all', (event, file) => {
		if (!inRoots(file)) return;
		// 감시자 안에서 던지면 개발 서버가 죽는다. 훑기가 실패하면 알리고 지금 목록을 유지한다.
		try {
			if (event === 'change' || event === 'add') recheck(file);
			const next = settleDuplicates(roots, current(), logger, reported);
			if (!sameList(current(), next)) replace(next);

			if (event === 'change' || event === 'add') {
				const scene = current().find((s) => isInside(s.dir, file));
				if (scene) server.environments.client.hot.send({ type: 'custom', event: 'ph:scene-changed', data: { id: scene.id } });
			}
		} catch (e) {
			logger.error(`장면 목록을 다시 만들지 못했다: ${errorText(e)}`, { timestamp: true });
		}
	});
}

// 실행 중에 겹친 id가 생기면 오류를 알리고 먼저 있던 장면을 유지한다. 같은 겹침은 한 번만 알린다.
function settleDuplicates(roots: SceneRoot[], earlier: SceneFolder[], logger: Logger, reported: Set<string>): SceneFolder[] {
	const byId = new Map<string, SceneFolder>();
	const seen = new Set<string>();
	for (const f of scanSceneFolders(roots).folders) {
		const first = byId.get(f.id);
		if (!first) {
			byId.set(f.id, f);
			continue;
		}
		const keep = earlier.some((s) => s.id === f.id && s.dir === f.dir) ? f : first;
		const drop = keep === f ? first : f;
		byId.set(f.id, keep);
		const key = `${f.id}\0${keep.dir}\0${drop.dir}`;
		seen.add(key);
		if (!reported.has(key))
			logger.error(`장면 id 가 두 곳에 있다: ${f.id}\n  쓰는 장면: ${keep.dir}\n  쓰지 않는 장면: ${drop.dir}`, {
				timestamp: true
			});
	}
	reported.clear();
	for (const key of seen) reported.add(key);
	return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function sameList(a: SceneFolder[], b: SceneFolder[]): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

// virtual:scenes 를 무효로 하고 다시 불러오게 한다. 브라우저 쪽은 HMR로, 서버 쪽은 다음 불러오기에서 새로 만든다.
function reloadSceneList(server: ViteDevServer): void {
	for (const env of Object.values(server.environments)) {
		const mod = env.moduleGraph.getModuleById(RESOLVED_ID);
		if (!mod) continue;
		if (env.name === 'client')
			env.reloadModule(mod).catch((e: unknown) =>
				server.config.logger.error(`장면 목록을 다시 보내지 못했다: ${errorText(e)}`)
			);
		else env.moduleGraph.invalidateModule(mod);
	}
}

// 브라우저로 가는 오류 가운데 장면 뿌리 안 파일의 것에, 그 파일을 부르는 목록의 장면 id 를 err.sceneIds 로 붙인다.
// 장면 폴더 밖의 공용 파일이 깨져도 그것을 부르는 장면의 칸이 실패를 안다(SceneView 의 vite:error). Vite 는 오류를
// 내보내는 자리에 훅을 두지 않는다. 요청을 변환하다 난 오류와 HMR 을 처리하다 난 오류가 모두 이 채널의 send 로
// 나가므로 send 를 감싼다. 붙이는 것만 하고 오류 자체는 그대로 보낸다(클라이언트가 없을 때 Vite 가 미뤄 두는 것도 같다).
function tagErrors(server: ViteDevServer, inRoots: (file: string) => boolean, scenesUsing: (file: string) => Set<string>): void {
	const hot = server.environments.client.hot;
	const send = hot.send.bind(hot) as (...args: unknown[]) => void;
	const isError = (p: unknown): p is ErrorPayload => typeof p === 'object' && p !== null && (p as { type?: unknown }).type === 'error';
	hot.send = ((...args: unknown[]) => {
		const [payload] = args;
		if (isError(payload) && typeof payload.err.id === 'string') {
			const file = normalizePath(stripQuery(payload.err.id));
			const sceneIds = inRoots(file) ? [...scenesUsing(file)] : [];
			if (sceneIds.length) return send({ ...payload, err: { ...payload.err, sceneIds } });
		}
		return send(...args);
	}) as typeof hot.send;
}

// 파일의 글. 읽을 수 없으면(없는 파일, 폴더) null 이고, 그때는 Vite 가 제 오류를 낸다.
function readText(file: string): string | null {
	try {
		return readFileSync(file, 'utf8');
	} catch {
		return null;
	}
}

// 로그에 남길 오류 글. 어디서 났는지 알 수 있게 스택을 함께 싣는다(스택의 첫 줄이 메시지다).
function errorText(e: unknown): string {
	return e instanceof Error ? (e.stack ?? e.message) : String(e);
}

function declaredPackages(packageJson: string): Set<string> {
	const pkg = JSON.parse(readFileSync(packageJson, 'utf8')) as {
		dependencies?: Record<string, string>;
		devDependencies?: Record<string, string>;
	};
	return new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]);
}

// 맨 이름에서 패키지 이름 뒤의 경로 마디. 질의는 뗀다.
function subPathSegments(id: string, pkg: string): string[] {
	return stripQuery(id).split('/').slice(pkg.split('/').length);
}

// Vite 가 미리 묶은 의존성을 두는 폴더의 실제 경로. Vite 의 getDepsCacheDir 와 같게 환경마다 정한다.
function depsDir(env: { name: string; config: { cacheDir: string } }): string {
	return realFile(join(env.config.cacheDir, env.name === 'client' ? 'deps' : `deps_${env.name}`));
}

// 맨 이름이면 패키지 이름('@scope/name' 또는 'name')을, 아니면 null 을 돌려준다.
function packageName(id: string): string | null {
	if (!BARE_RE.test(id)) return null;
	const parts = stripQuery(id).split('/');
	return id.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
}

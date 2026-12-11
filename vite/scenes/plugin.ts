import { readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { Logger, Plugin, ViteDevServer } from 'vite';
import { collectScenes, scanSceneFolders, type SceneFolder, type SceneRoot } from './collect.ts';

export class SceneImportError extends Error {
	override name = 'SceneImportError';
}

const VIRTUAL_ID = 'virtual:scenes';
const RESOLVED_ID = '\0virtual:scenes';
const SCENE_KIT = '@presentation-hub/scene-kit';
// Vite가 맨 이름(패키지 이름)으로 보는 꼴과 같다.
const BARE_RE = /^(?![a-zA-Z]:)[\w@](?!.*:\/\/)/;

// 두 장면 뿌리를 훑어 virtual:scenes 를 만들고, 장면 파일의 import 를 7.2절의 규칙으로 판정한다.
// 개발 서버와 굽기가 이 플러그인을 함께 쓴다.
export function scenesPlugin(o: { roots: SceneRoot[]; hubRoot: string }): Plugin {
	const hubPackage = join(o.hubRoot, 'package.json');
	const declared = declaredPackages(hubPackage);
	const sceneKitDir = join(o.hubRoot, 'src/lib/scene-kit');
	const realRoots = new Map<string, string>();
	let scenes: SceneFolder[] = [];
	let dev = false;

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

		configResolved(config) {
			dev = config.command === 'serve';
			// 시작할 때 겹친 id가 있으면 허브가 뜨지 않는다(7.2절).
			scenes = collectScenes(o.roots).scenes;
		},

		async resolveId(id, importer, options) {
			if (id === VIRTUAL_ID) return RESOLVED_ID;
			const scene = importer ? sceneOf(importer) : null;
			if (!importer || !scene) return null;

			const reject = (why: string): never => {
				throw new SceneImportError(`장면 import 거절: ${scene.id}: ${id} — ${why}`);
			};
			const resolveFrom = (from: string) => this.resolve(id, from, { ...options, skipSelf: true });

			// 1. 플러그인의 가상 모듈과 Vite 내부 주소는 그대로 넘긴다.
			if (id.startsWith('\0') || id.startsWith('/@vite/') || id.startsWith('/@id/')) return null;

			// 2. 이름으로 막는다.
			if (id.startsWith('#')) reject(`허브 내부 이름(#)은 부르지 않는다. ${SCENE_KIT} 을 쓴다`);
			if (id.startsWith('$lib') || id.startsWith('$app')) reject('SvelteKit 별칭($lib·$app)은 부르지 않는다');
			if (id.startsWith('/@fs/')) reject('/@fs/ 주소는 부르지 않는다');

			// 3. 맨 이름은 허브 package.json 에 선언된 패키지여야 하고, 허브 뿌리에서 푼다.
			const pkg = packageName(id);
			if (pkg !== null) {
				if (!declared.has(pkg)) reject('허브 package.json 에 선언된 패키지가 아니다');
				const resolved = await resolveFrom(hubPackage);
				if (!resolved) return reject('허브 뿌리에서 풀리지 않는다');
				// 서버 쪽에서 바깥 모듈로 남긴 패키지는 경로 없이 이름으로 온다.
				if (resolved.external && !isAbsolute(stripQuery(resolved.id))) return resolved;
				const real = realFile(resolved.id);
				if (!isInside(o.hubRoot, real)) reject(`허브 뿌리 밖으로 풀렸다: ${real}`);
				if (pkg === SCENE_KIT && !isInside(sceneKitDir, real)) reject(`src/lib/scene-kit 밖으로 풀렸다: ${real}`);
				return resolved;
			}

			// 4. 그 밖(상대 경로, 절대 경로, 별칭이 바꾼 경로)은 실제 경로가 그 장면 뿌리 안이어야 한다.
			const resolved = await resolveFrom(importer);
			if (!resolved) return null;
			if (resolved.external) reject('바깥 주소는 부르지 않는다');
			const real = realFile(resolved.id);
			if (!isInside(scene.root, real)) reject(`장면 뿌리 밖의 파일이다: ${real}`);
			return resolved;
		},

		load(id) {
			if (id === RESOLVED_ID) return sceneModule(scenes, dev);
		},

		configureServer(server) {
			const current = () => scenes;
			const replace = (next: SceneFolder[]) => {
				scenes = next;
				reloadSceneList(server);
			};
			watchRoots(server, o.roots, realRoot, current, replace);
		}
	};
}

// virtual:scenes 의 코드. 장면 코드는 부를 때 불러온다.
// 개발 서버에서는 component(bust) 가 주소에 ?t=<bust> 를 붙여 브라우저의 실패 기록을 비켜 간다.
function sceneModule(list: SceneFolder[], dev: boolean): string {
	const q = (s: string) => JSON.stringify(s);
	const rows = list.map((s) => {
		const load = (file: string) => `import(${q(file)}).then((m) => m.default)`;
		const component = dev
			? `(bust) => (bust === undefined ? import(${q(s.component)}) : import(/* @vite-ignore */ ${q(`/@fs${encodeURI(s.component)}?t=`)} + bust)).then((m) => m.default)`
			: `() => ${load(s.component)}`;
		const preview = s.preview ? `() => ${load(s.preview)}` : '() => Promise.resolve(null)';
		return `\t{ id: ${q(s.id)}, origin: ${q(s.origin)}, def: () => ${load(s.def)}, component: ${component}, preview: ${preview} }`;
	});
	return `export const scenes = [\n${rows.join(',\n')}\n];\n`;
}

// 장면 뿌리 둘을 감시한다. 장면 폴더나 scene.ts·Scene.svelte 가 생기거나 지워지면 목록을 다시 만들고,
// 장면 파일의 내용이 바뀌면 보통의 HMR에 맡기면서 ph:scene-changed 를 보낸다.
function watchRoots(
	server: ViteDevServer,
	roots: SceneRoot[],
	realRoot: (dir: string) => string,
	current: () => SceneFolder[],
	replace: (next: SceneFolder[]) => void
): void {
	const logger = server.config.logger;
	const reported = new Set<string>();
	server.watcher.add(roots.map((r) => r.dir));

	server.watcher.on('all', (event, file) => {
		if (!roots.some((r) => isInside(r.dir, file) || isInside(realRoot(r.dir), file))) return;

		const next = settleDuplicates(roots, current(), logger, reported);
		if (!sameList(current(), next)) replace(next);

		if (event === 'change' || event === 'add') {
			const scene = current().find((s) => isInside(s.dir, file));
			if (scene) server.environments.client.hot.send({ type: 'custom', event: 'ph:scene-changed', data: { id: scene.id } });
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
		if (env.name === 'client') void env.reloadModule(mod);
		else env.moduleGraph.invalidateModule(mod);
	}
}

function declaredPackages(packageJson: string): Set<string> {
	const pkg = JSON.parse(readFileSync(packageJson, 'utf8')) as {
		dependencies?: Record<string, string>;
		devDependencies?: Record<string, string>;
	};
	return new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]);
}

// 맨 이름이면 패키지 이름('@scope/name' 또는 'name')을, 아니면 null 을 돌려준다.
function packageName(id: string): string | null {
	if (!BARE_RE.test(id)) return null;
	const parts = stripQuery(id).split('/');
	return id.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
}

function stripQuery(id: string): string {
	return id.split('?', 1)[0]!;
}

// 질의를 뗀 실제 경로. 파일이 아직 없으면(예: 최적화 중인 의존성) 있는 가장 가까운 조상의 실제 경로에 잇는다.
function realFile(id: string): string {
	const file = stripQuery(id);
	if (!isAbsolute(file)) return file;
	const rest: string[] = [];
	let cur = file;
	for (;;) {
		try {
			return join(realpathSync(cur), ...rest.toReversed());
		} catch {
			const parent = dirname(cur);
			if (parent === cur) return file;
			rest.push(basename(cur));
			cur = parent;
		}
	}
}

// file 이 dir 안의 절대 경로인가. 가상 모듈 id 처럼 경로가 아닌 것은 밖으로 본다.
function isInside(dir: string, file: string): boolean {
	if (!isAbsolute(file)) return false;
	const rel = relative(dir, file);
	return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { Plugin } from 'vite';
import {
	ForbiddenApi,
	HubInternalImport,
	HubPlaces,
	ImportOutsideSceneRoot,
	ResolveFrom,
	SceneImporter,
	type Rejection
} from './build.model.ts';
import { ApiName, FsPath, ImportSpec, InvalidPath, SceneName, SourcePath } from './generation.values.ts';
import { judgePackageTarget, judgeTarget, routeImport } from './import-rule.decide.ts';
import { CODE_FILE, scanCodeFile } from './scene-source.server.ts';

// 장면 진입 가상 모듈을 만들고, 장면 파일의 import 를 설계 7.2절의 규칙(import-rule.decide.ts)으로 푼다.
// Vite 의 해석보다 먼저 본다(enforce: 'pre'). 판정할 수 없는 것은 받지 않는다.

const SCENE_PREFIX = 'ph-scene:';
const SINGLE_ID = 'ph-single-entry';
const SCENE_KIT = '@presentation-hub/scene-kit';
// 장면 파일에 Vite 가 넣는 도움 모듈. 동적 import 를 묶을 때 쓴다
const VITE_HELPERS = new Set(['\0vite/preload-helper.js', '\0vite/dynamic-import-helper.js']);

export type SceneEntryJson = { id: string; dir: string; entry: 'svelte' | 'module' };
/** 장면 뿌리와 그 의존성을 푸는 패키지 폴더, 그 설치 폴더. 모두 실제 경로다 */
export type SceneRootJson = { sceneRoot: string; packageDir: string; install: string };

export type ResolvePluginOptions = {
	/** 허브 뿌리, src, 허브 패키지가 닿아도 되는 설치 폴더와 scene-kit 폴더(실제 경로) */
	hub: { root: string; src: string; install: string; sceneKit: string };
	roots: SceneRootJson[];
	scenes: SceneEntryJson[];
	/** 굽기: 셸의 boot 를 부르는 진입점 하나로 묶는다 */
	single?: { entry: string; sceneIds: string[] };
	/** 거절한 것을 모은다. 빌드가 실패한 뒤 이것으로 까닭을 가린다 */
	rejected: Rejection[];
};

/** 장면 id 의 진입 모듈 이름. 세대 빌드의 입력으로 쓴다 */
export const sceneEntryId = (id: string): string => `${SCENE_PREFIX}${id}`;
export const SINGLE_ENTRY = SINGLE_ID;
/** 출력 청크의 facadeModuleId 에서 장면 id 를 읽는다 */
export const sceneIdOfFacade = (facade: string | null): string | null =>
	facade !== null && facade.startsWith(`\0${SCENE_PREFIX}`) ? facade.slice(SCENE_PREFIX.length + 1) : null;

const q = (s: string): string => JSON.stringify(s);

// 플레이어가 장면을 쓰는 법은 한 가지다: mount, scene, configureMedia.
// configureMedia 는 그 장면 청크가 실제로 묶인 scene-kit 인스턴스의 것이다.
const sceneModule = (scene: SceneEntryJson): string => {
	const lines =
		scene.entry === 'svelte'
			? [
					`import { svelteScene } from ${q(SCENE_KIT)};`,
					`import Scene from ${q(join(scene.dir, 'Scene.svelte'))};`,
					'export const mount = svelteScene(Scene);'
				]
			: [`export { mount } from ${q(join(scene.dir, 'mount.ts'))};`];
	return [
		...lines,
		`export { default as scene } from ${q(join(scene.dir, 'scene.ts'))};`,
		`export { configureMedia } from ${q(SCENE_KIT)};`,
		''
	].join('\n');
};

const singleModule = (single: { entry: string; sceneIds: string[] }): string => {
	const imports = single.sceneIds.map((id, n) => `import * as s${n} from ${q(sceneEntryId(id))};`);
	const table = single.sceneIds.map((id, n) => `\t${q(id)}: s${n}`).join(',\n');
	return [`import { boot } from ${q(single.entry)};`, ...imports, `boot({\n${table}\n});`, ''].join('\n');
};

// 모듈 id 의 파일 부분. 물음표 뒤(?raw 등)와 # 뒤를 뗀다
const fileOf = (id: string): string => id.split(/[?#]/, 1)[0] ?? id;

const isInside = (dir: string, file: string): boolean => {
	const rel = relative(dir, file);
	return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

// 링크를 푼 실제 경로. 없는 파일이면 null 이다
const realOrNull = (file: string): string | null => {
	try {
		return realpathSync(file);
	} catch {
		return null;
	}
};

const fsPath = (raw: string): FsPath | null => {
	const parsed = FsPath.parse(raw);
	return parsed instanceof InvalidPath ? null : parsed;
};

const rejectionText = (rejection: HubInternalImport | ImportOutsideSceneRoot | ForbiddenApi): string => {
	if (rejection instanceof ForbiddenApi) {
		return `장면 파일 거절: ${rejection.scene.text}: ${rejection.file.text} — 금지한 API ${rejection.api.text} 를 쓴다`;
	}
	const why =
		rejection instanceof HubInternalImport ? '허브 내부 모듈은 부르지 않는다' : '장면 뿌리 밖이거나 검사하지 않는 자리의 파일이다';
	return `장면 import 거절: ${rejection.scene.text}: ${rejection.importPath.text} — ${why}`;
};

export function resolvePlugin(o: ResolvePluginOptions): Plugin {
	const place = (raw: string): FsPath => {
		const parsed = fsPath(raw);
		if (parsed === null) throw new Error(`허브나 장면 뿌리의 경로가 절대 경로가 아니다: ${raw}`);
		return parsed;
	};
	const hub = new HubPlaces(place(o.hub.root), place(o.hub.src), place(o.hub.install), place(o.hub.sceneKit));
	const roots = o.roots.map((root) => ({
		dir: root.sceneRoot,
		sceneRoot: place(root.sceneRoot),
		packageDir: place(root.packageDir),
		install: place(root.install)
	}));
	const byId = new Map(o.scenes.map((s) => [s.id, s]));
	// 한 빌드 안에서 같은 파일은 한 번만 검사한다(Svelte 파일은 스타일 모듈로 다시 불린다)
	const scanned = new Map<string, Promise<ForbiddenApi[]>>();

	// 장면 뿌리 안의 파일이면 그 장면과 뿌리. 링크를 푼 실제 경로로 본다. 실제 경로를 못 얻으면 적힌 경로로 본다
	const sceneFileOf = (file: string): { importer: SceneImporter; real: string | null } | null => {
		if (!isAbsolute(file)) return null;
		const real = realOrNull(file);
		for (const root of roots) {
			if (!isInside(root.dir, real ?? file)) continue;
			const scene = relative(root.dir, real ?? file).split(sep)[0] ?? '';
			return { importer: new SceneImporter(SceneName.of(scene), root.sceneRoot, root.packageDir, root.install), real };
		}
		return null;
	};

	const scanOnce = (importer: SceneImporter, real: string): Promise<ForbiddenApi[]> => {
		let found = scanned.get(real);
		if (found === undefined) {
			found = (async () => {
				const rel = relative(importer.sceneRoot.text, real).split(sep).join('/');
				const result = await scanCodeFile(real, await readFile(real, 'utf8'));
				// 읽지 못한 Svelte 파일은 컴파일러가 알린다
				if ('unreadable' in result) return [];
				return result.apis.map((api) => new ForbiddenApi(importer.scene, SourcePath.of(rel), ApiName.of(api)));
			})();
			scanned.set(real, found);
		}
		return found;
	};

	return {
		name: 'presentation-hub:stage-build',
		enforce: 'pre',

		async resolveId(id, importer, options) {
			if (id.startsWith(SCENE_PREFIX) && byId.has(id.slice(SCENE_PREFIX.length))) return `\0${id}`;
			if (id === SINGLE_ID && o.single !== undefined) return `\0${id}`;
			if (importer === undefined) return null;
			// 가상 진입 모듈이 부르는 scene-kit 은 허브의 것이다
			if (importer.startsWith(`\0${SCENE_PREFIX}`) && id === SCENE_KIT) {
				return this.resolve(id, join(o.hub.root, 'package.json'), { ...options, skipSelf: true });
			}
			if (importer.startsWith('\0')) return null;
			const from = sceneFileOf(fileOf(importer))?.importer ?? null;
			if (from === null) return null;

			const spec = ImportSpec.of(id);
			const reject = (rejection: HubInternalImport | ImportOutsideSceneRoot): never => {
				o.rejected.push(rejection);
				return this.error(rejectionText(rejection));
			};
			// 다른 플러그인의 가상 모듈은 장면 뿌리의 파일이 아니다
			if (id.startsWith('\0')) return VITE_HELPERS.has(id) ? null : reject(new ImportOutsideSceneRoot(from.scene, spec));

			const route = routeImport(spec, from, hub);
			if (route instanceof HubInternalImport || route instanceof ImportOutsideSceneRoot) return reject(route);
			const resolved =
				route instanceof ResolveFrom
					? await this.resolve(id, join(route.dir.text, 'package.json'), { ...options, skipSelf: true })
					: await this.resolve(id, importer, { ...options, skipSelf: true });
			// 풀리지 않으면 Vite 가 빌드를 멈춘다
			if (resolved === null) return null;
			// 묶이지 않는 것(바깥 모듈), 가상 모듈, 실제 파일이 없는 것은 판정할 수 없다
			const real = resolved.external === false && !resolved.id.startsWith('\0') ? realOrNull(fileOf(resolved.id)) : null;
			const target = real === null ? null : fsPath(real);
			if (target === null) return reject(new ImportOutsideSceneRoot(from.scene, spec));
			const judged =
				route instanceof ResolveFrom ? judgePackageTarget(target, spec, from, hub) : judgeTarget(target, spec, from, hub);
			if (judged instanceof HubInternalImport || judged instanceof ImportOutsideSceneRoot) return reject(judged);
			return resolved;
		},

		// 묶이는 장면 뿌리의 파일은 모두 여기를 지난다. 어떤 길로 들어왔든 세대 id 가 보는 자리이고 금지 API 검사를 거쳐야 한다
		async load(id) {
			if (id === `\0${SINGLE_ID}` && o.single !== undefined) return singleModule(o.single);
			const sceneId = sceneIdOfFacade(id);
			const scene = sceneId === null ? undefined : byId.get(sceneId);
			if (scene !== undefined) return sceneModule(scene);
			if (id.startsWith('\0')) return null;

			const file = fileOf(id);
			const found = sceneFileOf(file);
			if (found === null) return null;
			const reject = (rejection: ImportOutsideSceneRoot | ForbiddenApi): never => {
				o.rejected.push(rejection);
				return this.error(rejectionText(rejection));
			};
			const target = found.real === null ? null : fsPath(found.real);
			const asSpec = ImportSpec.of(relative(found.importer.sceneRoot.text, file).split(sep).join('/'));
			if (found.real === null || target === null || target.isSkippedBelow(found.importer.sceneRoot)) {
				return reject(new ImportOutsideSceneRoot(found.importer.scene, asSpec));
			}
			if (CODE_FILE.test(found.real)) {
				const [first, ...rest] = await scanOnce(found.importer, found.real);
				if (first !== undefined) {
					o.rejected.push(...rest);
					return reject(first);
				}
			}
			return null;
		}
	};
}

import { realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { Plugin } from 'vite';
import {
	HubInternalImport,
	HubPlaces,
	ImportOutsideSceneRoot,
	ResolveAsPath,
	ResolveFrom,
	SceneImporter,
	type Rejection
} from './build.model.ts';
import { FsPath, ImportSpec, InvalidPath, SceneName } from './generation.values.ts';
import { judgeTarget, routeImport } from './import-rule.decide.ts';

// 장면 진입 가상 모듈을 만들고, 장면 파일의 import 를 설계 7.2절의 규칙(import-rule.decide.ts)으로 푼다.
// Vite 의 해석보다 먼저 본다(enforce: 'pre').

const SCENE_PREFIX = 'ph-scene:';
const SINGLE_ID = 'ph-single-entry';
const SCENE_KIT = '@presentation-hub/scene-kit';

export type SceneEntryJson = { id: string; dir: string; entry: 'svelte' | 'module' };
export type SceneRootJson = { sceneRoot: string; packageDir: string };

export type ResolvePluginOptions = {
	hub: { root: string; src: string };
	/** 두 장면 뿌리. 실제 경로다 */
	roots: SceneRootJson[];
	scenes: SceneEntryJson[];
	/** 굽기: 셸의 boot 를 부르는 진입점 하나로 묶는다 */
	single?: { entry: string; sceneIds: string[] };
	/** 거절한 import 를 모은다. 빌드가 실패한 뒤 이것으로 까닭을 가린다 */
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

const stripQuery = (id: string): string => id.split('?', 1)[0] ?? id;

const isInside = (dir: string, file: string): boolean => {
	const rel = relative(dir, file);
	return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

// 링크를 푼 실제 경로. 아직 없는 파일(가상 모듈의 자리 등)은 주어진 경로를 그대로 쓴다.
const realOrSame = (file: string): string => {
	try {
		return realpathSync(file);
	} catch {
		return file;
	}
};

const fsPath = (raw: string): FsPath | null => {
	const parsed = FsPath.parse(raw);
	return parsed instanceof InvalidPath ? null : parsed;
};

const rejectionText = (rejection: HubInternalImport | ImportOutsideSceneRoot): string => {
	const why =
		rejection instanceof HubInternalImport ? '허브 내부 모듈은 부르지 않는다' : '장면 뿌리 밖의 파일이다';
	return `장면 import 거절: ${rejection.scene.text}: ${rejection.importPath.text} — ${why}`;
};

export function resolvePlugin(o: ResolvePluginOptions): Plugin {
	const hubRoot = fsPath(o.hub.root);
	const hubSrc = fsPath(o.hub.src);
	if (hubRoot === null || hubSrc === null) throw new Error('허브 경로가 절대 경로가 아니다');
	const hub = new HubPlaces(hubRoot, hubSrc);
	const byId = new Map(o.scenes.map((s) => [s.id, s]));

	// 장면 뿌리 안의 파일이면 그 장면의 import 자리. 설치 폴더 안(장면이 쓰는 패키지의 파일)은 장면 파일이 아니다.
	const importerOf = (importer: string): SceneImporter | null => {
		if (importer.startsWith('\0')) return null;
		const file = stripQuery(importer);
		if (!isAbsolute(file) || file.split(/[/\\]/).includes('node_modules')) return null;
		for (const root of o.roots) {
			if (!isInside(root.sceneRoot, file)) continue;
			const scene = relative(root.sceneRoot, file).split(sep)[0] ?? '';
			const sceneRoot = fsPath(root.sceneRoot);
			const packageDir = fsPath(root.packageDir);
			if (sceneRoot === null || packageDir === null) return null;
			return new SceneImporter(SceneName.of(scene), sceneRoot, packageDir);
		}
		return null;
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
			if (id.startsWith('\0')) return null;
			const from = importerOf(importer);
			if (from === null) return null;

			const spec = ImportSpec.of(id);
			const reject = (rejection: HubInternalImport | ImportOutsideSceneRoot): never => {
				o.rejected.push(rejection);
				return this.error(rejectionText(rejection));
			};
			const route = routeImport(spec, from, hub);
			if (route instanceof HubInternalImport || route instanceof ImportOutsideSceneRoot) return reject(route);
			if (route instanceof ResolveFrom) {
				return this.resolve(id, join(route.dir.text, 'package.json'), { ...options, skipSelf: true });
			}
			if (route instanceof ResolveAsPath) {
				const resolved = await this.resolve(id, importer, { ...options, skipSelf: true });
				if (resolved === null) return null;
				const target = resolved.external === false ? fsPath(realOrSame(stripQuery(resolved.id))) : null;
				if (target === null) return reject(new ImportOutsideSceneRoot(from.scene, spec));
				const judged = judgeTarget(target, spec, from, hub);
				if (judged instanceof HubInternalImport || judged instanceof ImportOutsideSceneRoot) return reject(judged);
				return resolved;
			}
			const unreachable: never = route;
			return unreachable;
		},

		load(id) {
			if (id === `\0${SINGLE_ID}` && o.single !== undefined) return singleModule(o.single);
			const sceneId = sceneIdOfFacade(id);
			const scene = sceneId === null ? undefined : byId.get(sceneId);
			return scene === undefined ? null : sceneModule(scene);
		}
	};
}

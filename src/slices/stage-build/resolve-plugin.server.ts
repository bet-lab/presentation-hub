import { readFileSync, realpathSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { InlineConfig, Plugin, Rolldown } from 'vite';
import {
	Accepted,
	ForbiddenApi,
	HubInternalImport,
	HubPlaces,
	ImportOutsideSceneRoot,
	PackageImporter,
	ResolveFrom,
	SceneImporter,
	type Rejection
} from './build.model.ts';
import { ApiName, FsPath, ImportSpec, InvalidPath, PackageName, SceneName, SourcePath } from './generation.values.ts';
import {
	judgeDependencyTarget,
	judgePackageTarget,
	judgeTarget,
	judgeUntracedFile,
	routeDependencyImport,
	routeImport
} from './import-rule.decide.ts';
import { CODE_FILE, scanCodeFile } from './scene-source.server.ts';
import { composesSource, importSource, refCandidates, valueRefs } from './style-refs.server.ts';

// 장면 진입 가상 모듈을 만들고, 장면 쪽 빌드가 읽는 파일을 모두 설계 7.2절의 규칙(import-rule.decide.ts)으로 판정한다.
// 판정하는 길은 셋이다: 장면 파일과 내용 패키지의 import(resolveId·load), CSS 의 @import·url()·image-set()·composes(PostCSS 플러그인).
// 판정을 지난 파일의 실제 경로를 모두 적어 두고, 빌드 끝에 묶인 모듈과 세대에 나가는 자산이 모두 그 가운데 하나(또는 허브의 것)인지 본다.
// 그래서 Vite 가 다른 길로 디스크의 파일을 읽어도 세대에 실리기 전에 거절된다. 판정할 수 없는 것은 받지 않는다.

const SCENE_PREFIX = 'ph-scene:';
const SINGLE_ID = 'ph-single-entry';
const SCENE_KIT = '@presentation-hub/scene-kit';
// 장면 파일에 Vite 가 넣는 도움 모듈. 동적 import 를 묶을 때 쓴다
const VITE_HELPERS = new Set(['\0vite/preload-helper.js', '\0vite/dynamic-import-helper.js']);
// 패키지가 Node 내장 모듈을 부르면 Vite 가 빈 대리 모듈로 바꾼다. 디스크의 코드가 아니다
const BROWSER_EXTERNAL = '__vite-browser-external';

export type SceneEntryJson = { id: string; dir: string; entry: 'svelte' | 'module' };
/** 장면 뿌리와 그 의존성을 푸는 패키지 폴더, 그 설치 폴더(모두 실제 경로), 그 package.json 에 적은 패키지 */
export type SceneRootJson = { sceneRoot: string; packageDir: string; install: string; declared: string[] };

export type SceneGuardOptions = {
	/** 허브 뿌리, src, 허브 패키지가 닿아도 되는 설치 폴더와 scene-kit 폴더(실제 경로) */
	hub: { root: string; src: string; install: string; sceneKit: string };
	roots: SceneRootJson[];
	scenes: SceneEntryJson[];
	/** 굽기: 셸의 boot 를 부르는 진입점 하나로 묶는다 */
	single?: { entry: string; sceneIds: string[] };
	/** 거절한 것을 모은다. 빌드가 실패한 뒤 이것으로 까닭을 가린다 */
	rejected: Rejection[];
};

type PostcssOptions = Exclude<NonNullable<InlineConfig['css']>['postcss'], string | undefined>;
type PostcssPlugin = Extract<NonNullable<PostcssOptions['plugins']>[number], { postcssPlugin: string }>;
/** Vite 의 build.assetsInlineLimit 꼴 */
type InlineLimit = (file: string, content: Buffer) => boolean | undefined;

export type SceneGuard = {
	/** 장면 진입 모듈, import 판정. 다른 플러그인보다 앞에 둔다 */
	vite: Plugin;
	/** 묶은 결과의 확인. 다른 플러그인보다 뒤에 둔다 */
	output: Plugin;
	/** CSS 가 읽는 파일의 판정 */
	postcss: PostcssPlugin;
	/** 판정을 지나지 않은 파일은 데이터 주소로 묶지 않는다. 파일로 나가 output 의 확인에 걸린다 */
	inlineLimit: InlineLimit;
};

/** 장면 진입 모듈 이름. 세대 빌드의 입력으로 쓴다 */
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

// 링크를 푼 실제 파일. 폴더이거나 없으면 null 이다
const realFile = (file: string): string | null => {
	const real = realOrNull(file);
	try {
		return real !== null && statSync(real).isFile() ? real : null;
	} catch {
		return null;
	}
};

const fsPath = (raw: string): FsPath | null => {
	const parsed = FsPath.parse(raw);
	return parsed instanceof InvalidPath ? null : parsed;
};

/**
 * CSS 의 맨 이름을 dir/node_modules 에서 푼다. Vite 의 CSS 해석처럼 하위 경로는 그 파일(없으면 .css 를 붙여),
 * 패키지 이름만이면 package.json 의 style 이다. Vite 가 다른 파일을 고르면 그 파일은 판정을 지나지 않았으므로 빌드 끝 확인에 걸린다.
 */
const resolveBare = (dir: string, text: string): string | null => {
	const name = text.startsWith('@') ? text.split('/').slice(0, 2).join('/') : (text.split('/')[0] ?? text);
	const pkgDir = join(dir, 'node_modules', name);
	const sub = text.slice(name.length).replace(/^\/+/, '');
	if (sub !== '') return realFile(join(pkgDir, sub)) ?? realFile(`${join(pkgDir, sub)}.css`);
	try {
		const pkg: unknown = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
		const style = typeof pkg === 'object' && pkg !== null && 'style' in pkg ? pkg.style : null;
		return typeof style === 'string' ? realFile(join(pkgDir, style)) : null;
	} catch {
		return null;
	}
};

// 패키지 안의 맨 이름은 Node 처럼 위 폴더의 node_modules 로 올라가며 찾는다
const resolveBareUp = (dir: string, text: string): string | null => {
	for (let current = dir; ; current = dirname(current)) {
		const found = resolveBare(current, text);
		if (found !== null || dirname(current) === current) return found;
	}
};

type Judged = Accepted | HubInternalImport | ImportOutsideSceneRoot;
type Refused = HubInternalImport | ImportOutsideSceneRoot;

const refused = (value: unknown): value is Refused =>
	value instanceof HubInternalImport || value instanceof ImportOutsideSceneRoot;

const rejectionText = (rejection: Refused | ForbiddenApi): string => {
	if (rejection instanceof ForbiddenApi) {
		return `장면 파일 거절: ${rejection.scene.text}: ${rejection.file.text} — 금지한 API ${rejection.api.text} 를 쓴다`;
	}
	const why =
		rejection instanceof HubInternalImport
			? '허브 내부 모듈은 부르지 않는다'
			: '장면 뿌리 밖이거나, 검사하지 않는 자리이거나, package.json 에 적지 않은 패키지이거나, 판정을 지나지 않은 파일이다';
	return `장면 import 거절: ${rejection.scene.text}: ${rejection.importPath.text} — ${why}`;
};

type ModuleInfoLike = { importers: readonly string[]; dynamicImporters: readonly string[] } | null;

/** CSS 파일 하나의 주인. 장면 파일이면 그 뿌리의 규칙, 내용 패키지의 파일이면 그 설치의 규칙을 따른다 */
type StyleFrom = { kind: 'scene'; importer: SceneImporter } | { kind: 'package'; importer: PackageImporter };

export function sceneGuard(o: SceneGuardOptions): SceneGuard {
	const place = (raw: string): FsPath => {
		const parsed = fsPath(raw);
		if (parsed === null) throw new Error(`허브나 장면 뿌리의 경로가 절대 경로가 아니다: ${raw}`);
		return parsed;
	};
	const hub = new HubPlaces(place(o.hub.root), place(o.hub.src), place(o.hub.install), place(o.hub.sceneKit));
	const roots = o.roots.map((root) => ({
		dir: root.sceneRoot,
		installDir: root.install,
		sceneRoot: place(root.sceneRoot),
		packageDir: place(root.packageDir),
		install: place(root.install),
		declared: root.declared.map((name) => PackageName.of(name)),
		// 허브의 설치는 허브의 것이다. 내용 뿌리의 설치 안 패키지만 패키지 import 를 판정한다
		ownInstall: root.install !== o.hub.install
	}));
	type Root = (typeof roots)[number];
	const byId = new Map(o.scenes.map((s) => [s.id, s]));
	// 한 빌드 안에서 같은 파일은 한 번만 검사한다(Svelte 파일은 스타일 모듈로 다시 불린다)
	const scanned = new Map<string, Promise<ForbiddenApi[]>>();
	// CSS 의 주인을 찾을 때 모듈 그래프를 거슬러 오른다. 빌드가 시작될 때 잡는다
	let moduleInfo: (id: string) => ModuleInfoLike = () => null;
	// 받은 import 가 닿은 모듈과 거기까지 온 장면. 빌드 중에는 모듈 그래프의 importers 가 아직 다 차지 않아 직접 적는다
	const reachedBy = new Map<string, SceneName>();
	// 판정을 지난 파일의 실제 경로. 빌드 끝의 확인은 묶인 것이 모두 여기 있는지 본다
	const judged = new Set<string>();
	// 플레이어 HTML 의 폴더(Vite 의 root). 자산의 originalFileNames 는 이 폴더 기준이다
	let playerRoot = '';

	const importerIn = (root: Root, scene: SceneName): SceneImporter =>
		new SceneImporter(scene, root.sceneRoot, root.packageDir, root.install, root.declared);

	// 장면 뿌리 안의 파일이면 그 장면과 뿌리. 링크를 푼 실제 경로로 본다. 실제 경로를 못 얻으면 적힌 경로로 본다
	const sceneFileOf = (file: string): { importer: SceneImporter; real: string | null } | null => {
		if (!isAbsolute(file)) return null;
		const real = realOrNull(file);
		for (const root of roots) {
			if (!isInside(root.dir, real ?? file)) continue;
			const scene = relative(root.dir, real ?? file).split(sep)[0] ?? '';
			return { importer: importerIn(root, SceneName.of(scene)), real };
		}
		return null;
	};

	// 내용 뿌리의 설치 안 파일이면 그 뿌리
	const installRootOf = (file: string): Root | null => {
		if (!isAbsolute(file)) return null;
		const real = realOrNull(file) ?? file;
		return roots.find((root) => root.ownInstall && isInside(root.installDir, real)) ?? null;
	};

	// 모듈까지 import 를 따라 온 장면. 장면 진입 모듈이나 장면 파일을 만날 때까지 거슬러 오른다
	const sceneOfModule = (id: string): SceneName => {
		const reached = reachedBy.get(id) ?? reachedBy.get(fileOf(id));
		if (reached !== undefined) return reached;
		const seen = new Set([id]);
		const queue = [id];
		for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
			const sceneId = sceneIdOfFacade(current);
			if (sceneId !== null) return SceneName.of(sceneId);
			const file = sceneFileOf(fileOf(current));
			if (file !== null) return file.importer.scene;
			const info = moduleInfo(current);
			for (const next of [...(info?.importers ?? []), ...(info?.dynamicImporters ?? [])]) {
				if (seen.has(next)) continue;
				seen.add(next);
				queue.push(next);
			}
		}
		return SceneName.of('');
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

	// 판정을 지나지 않은 실제 파일. 허브의 설치와 scene-kit, 플레이어 자신의 파일만 받는다
	const judgeUntraced = (real: string, shown: string, scene: SceneName): Judged => {
		if (judged.has(real)) return new Accepted();
		if (playerRoot !== '' && isInside(playerRoot, real)) return new Accepted();
		const target = fsPath(real);
		const spec = ImportSpec.of(shown);
		return target === null ? new ImportOutsideSceneRoot(scene, spec) : judgeUntracedFile(target, spec, scene, hub);
	};

	// CSS 파일의 주인. 허브의 것(플레이어, scene-kit, 허브 설치의 패키지)은 null 이다
	const styleFrom = (file: string, scene: SceneName): StyleFrom | null => {
		const sceneFile = sceneFileOf(file);
		if (sceneFile !== null) return { kind: 'scene', importer: sceneFile.importer };
		const root = installRootOf(file);
		return root === null ? null : { kind: 'package', importer: new PackageImporter(scene, root.install) };
	};

	/**
	 * CSS 가 적은 주소 하나(@import, url(), image-set(), composes). JS 의 import 와 같은 판정을 지난다.
	 * 상대 경로로 있는 파일이면 상대 경로의 규칙, 없으면 Vite 처럼 맨 이름으로 다시 풀어 맨 이름의 규칙이다.
	 * data: 와 문서 안 조각(#…)은 파일이 아니다. 바깥 주소와 / 로 시작하는 주소는 장면 뿌리 밖이다.
	 */
	const judgeStyleRef = (ref: string, cssFile: string, from: StyleFrom): { judged: Judged; files: string[] } => {
		const scene = from.importer.scene;
		const spec = ImportSpec.of(ref);
		const outside = { judged: new ImportOutsideSceneRoot(scene, spec), files: [] };
		if (ref === '' || ref.startsWith('data:') || ref.startsWith('#')) return { judged: new Accepted(), files: [] };
		if (/^[a-zA-Z][\w+.-]*:/.test(ref) || ref.startsWith('/') || ref.startsWith('\\')) return outside;
		const candidates = refCandidates(ref);
		const reals = [...new Set(candidates.map((c) => realOrNull(resolve(dirname(cssFile), c))).filter((r) => r !== null))];
		const judgeAt = (real: string, judge: (target: FsPath) => Judged): Judged => {
			const target = fsPath(real);
			return target === null ? outside.judged : judge(target);
		};
		if (reals.length > 0) {
			for (const real of reals) {
				const result = judgeAt(real, (target) =>
					from.kind === 'scene'
						? judgeTarget(target, spec, from.importer, hub)
						: judgeDependencyTarget(target, spec, from.importer, hub)
				);
				if (refused(result)) return { judged: result, files: [] };
			}
			return { judged: new Accepted(), files: reals };
		}
		const bareText = candidates[0] ?? ref;
		const bare = ImportSpec.of(bareText);
		if (!bare.isBare()) return outside;
		let real: string | null;
		if (from.kind === 'scene') {
			const route = routeImport(bare, from.importer, hub);
			if (refused(route)) return { judged: route, files: [] };
			if (!(route instanceof ResolveFrom)) return outside;
			real = resolveBare(route.dir.text, bareText);
		} else {
			const route = routeDependencyImport(bare, hub);
			real = route instanceof ResolveFrom ? resolveBare(route.dir.text, bareText) : resolveBareUp(dirname(cssFile), bareText);
		}
		if (real === null) return outside;
		const found = real;
		const result = judgeAt(found, (target) =>
			from.kind === 'scene'
				? judgePackageTarget(target, bare, from.importer, hub)
				: judgeDependencyTarget(target, bare, from.importer, hub)
		);
		return refused(result) ? { judged: result, files: [] } : { judged: result, files: [found] };
	};

	const vite: Plugin = {
		name: 'presentation-hub:stage-build',
		enforce: 'pre',

		buildStart() {
			moduleInfo = (id) => this.getModuleInfo(id);
		},

		async resolveId(id, importer, options) {
			if (id.startsWith(SCENE_PREFIX) && byId.has(id.slice(SCENE_PREFIX.length))) return `\0${id}`;
			if (id === SINGLE_ID && o.single !== undefined) return `\0${id}`;
			if (importer === undefined) return null;
			// 가상 진입 모듈이 부르는 scene-kit 은 허브의 것이다
			if (importer.startsWith(`\0${SCENE_PREFIX}`) && id === SCENE_KIT) {
				return this.resolve(id, join(o.hub.root, 'package.json'), { ...options, skipSelf: true });
			}
			if (importer.startsWith('\0')) return null;

			const spec = ImportSpec.of(id);
			const reject = (rejection: Refused): never => {
				o.rejected.push(rejection);
				return this.error(rejectionText(rejection));
			};
			// 풀린 것의 실제 경로. 묶이지 않는 것(바깥 모듈), 가상 모듈, 실제 파일이 없는 것은 null 이다
			const targetOf = (resolvedId: string, external: unknown): FsPath | null => {
				const real = external === false && !resolvedId.startsWith('\0') ? realOrNull(fileOf(resolvedId)) : null;
				return real === null ? null : fsPath(real);
			};

			const from = sceneFileOf(fileOf(importer))?.importer ?? null;
			if (from !== null) {
				// 다른 플러그인의 가상 모듈은 장면 뿌리의 파일이 아니다
				if (id.startsWith('\0')) return VITE_HELPERS.has(id) ? null : reject(new ImportOutsideSceneRoot(from.scene, spec));
				const route = routeImport(spec, from, hub);
				if (refused(route)) return reject(route);
				const resolved =
					route instanceof ResolveFrom
						? await this.resolve(id, join(route.dir.text, 'package.json'), { ...options, skipSelf: true })
						: await this.resolve(id, importer, { ...options, skipSelf: true });
				// 풀리지 않으면 Vite 가 빌드를 멈춘다
				if (resolved === null) return null;
				const target = targetOf(resolved.id, resolved.external);
				if (target === null) return reject(new ImportOutsideSceneRoot(from.scene, spec));
				const result =
					route instanceof ResolveFrom ? judgePackageTarget(target, spec, from, hub) : judgeTarget(target, spec, from, hub);
				if (refused(result)) return reject(result);
				judged.add(target.text);
				reachedBy.set(resolved.id, from.scene);
				return resolved;
			}

			// 내용 패키지 안의 import. 패키지의 코드도 장면 청크에 묶이므로 같은 규칙을 지난다
			const installRoot = installRootOf(fileOf(importer));
			if (installRoot === null) return null;
			const owner = new PackageImporter(sceneOfModule(importer), installRoot.install);
			if (id.startsWith('\0')) return VITE_HELPERS.has(id) ? null : reject(new ImportOutsideSceneRoot(owner.scene, spec));
			const route = routeDependencyImport(spec, hub);
			const resolved =
				route instanceof ResolveFrom
					? await this.resolve(id, join(route.dir.text, 'package.json'), { ...options, skipSelf: true })
					: await this.resolve(id, importer, { ...options, skipSelf: true });
			if (resolved === null) return null;
			if (resolved.id.startsWith(BROWSER_EXTERNAL)) return resolved;
			const target = targetOf(resolved.id, resolved.external);
			if (target === null) return reject(new ImportOutsideSceneRoot(owner.scene, spec));
			const result = judgeDependencyTarget(target, spec, owner, hub);
			if (refused(result)) return reject(result);
			judged.add(target.text);
			reachedBy.set(resolved.id, owner.scene);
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
			if (target === null || target.isSkippedBelow(found.importer.sceneRoot)) {
				return reject(new ImportOutsideSceneRoot(found.importer.scene, asSpec));
			}
			if (CODE_FILE.test(target.text)) {
				const [first, ...rest] = await scanOnce(found.importer, target.text);
				if (first !== undefined) {
					o.rejected.push(...rest);
					return reject(first);
				}
			}
			judged.add(target.text);
			return null;
		},

		// 장면 진입점에서 닿는 모듈이 모두 판정을 지났는지 본다. 지나지 않은 것은 허브의 것만 받는다
		generateBundle() {
			const failures: Refused[] = [];
			for (const scene of o.scenes) {
				const start = `\0${sceneEntryId(scene.id)}`;
				const name = SceneName.of(scene.id);
				const seen = new Set([start]);
				const queue = [start];
				for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
					const info = this.getModuleInfo(current);
					for (const next of [...(info?.importedIds ?? []), ...(info?.dynamicallyImportedIds ?? [])]) {
						if (seen.has(next)) continue;
						seen.add(next);
						queue.push(next);
					}
					if (current === start || current.startsWith('\0') || current.startsWith(BROWSER_EXTERNAL)) continue;
					const file = fileOf(current);
					const real = isAbsolute(file) ? realOrNull(file) : null;
					const result =
						real === null ? new ImportOutsideSceneRoot(name, ImportSpec.of(current)) : judgeUntraced(real, file, name);
					if (refused(result)) failures.push(result);
				}
			}
			const [first] = failures;
			if (first === undefined) return;
			o.rejected.push(...failures);
			this.error(rejectionText(first));
		}
	};

	// 자산을 부른 장면. 장면 청크와 그 청크가 부르는 청크의 자산·CSS 에서 찾는다
	const sceneOfAsset = (bundle: Rolldown.OutputBundle, fileName: string): SceneName => {
		for (const item of Object.values(bundle)) {
			if (item.type !== 'chunk') continue;
			const sceneId = sceneIdOfFacade(item.facadeModuleId);
			if (sceneId === null) continue;
			const seen = new Set<string>();
			const queue = [item.fileName];
			for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
				const chunk = bundle[current];
				if (seen.has(current) || chunk === undefined || chunk.type !== 'chunk') continue;
				seen.add(current);
				const meta = chunk.viteMetadata;
				if (meta?.importedAssets.has(fileName) === true || meta?.importedCss.has(fileName) === true) {
					return SceneName.of(sceneId);
				}
				queue.push(...chunk.imports, ...chunk.dynamicImports);
			}
		}
		return SceneName.of('');
	};

	// 보증: 세대에 나가는 자산은 모두 판정을 지난 파일에서 왔다. Vite 가 어떤 길로 디스크를 읽었든
	// (new URL(…, import.meta.url), 워커 묶음, 앞으로 생길 길) 판정 밖의 파일이면 세대를 쓰지 않는다
	const output: Plugin = {
		name: 'presentation-hub:stage-output',
		enforce: 'post',

		configResolved(config) {
			playerRoot = realOrNull(config.root) ?? config.root;
		},

		generateBundle(_options, bundle) {
			// 청크의 CSS 는 묶인 모듈에서 만든 것이다. 그 모듈은 위 generateBundle 과 PostCSS 판정이 본다
			const moduleCss = new Set<string>();
			for (const item of Object.values(bundle)) {
				if (item.type === 'chunk') for (const css of item.viteMetadata?.importedCss ?? []) moduleCss.add(css);
			}
			const failures: Refused[] = [];
			for (const item of Object.values(bundle)) {
				if (item.type === 'chunk' || moduleCss.has(item.fileName)) continue;
				const scene = sceneOfAsset(bundle, item.fileName);
				// 어디서 왔는지 모르는 자산(워커 묶음 등)은 받지 않는다
				if (item.originalFileNames.length === 0) failures.push(new ImportOutsideSceneRoot(scene, ImportSpec.of(item.fileName)));
				for (const name of item.originalFileNames) {
					const real = realOrNull(resolve(playerRoot, name));
					// 장면 뿌리 안이면 그 뿌리 기준으로 보인다. originalFileNames 는 플레이어 폴더 기준이라 읽기 어렵다
					const inScene = real === null ? null : sceneFileOf(real);
					const shown =
						real === null ? name : inScene === null ? real : relative(inScene.importer.sceneRoot.text, real).split(sep).join('/');
					const result =
						real === null ? new ImportOutsideSceneRoot(scene, ImportSpec.of(shown)) : judgeUntraced(real, shown, scene);
					if (refused(result)) failures.push(result);
				}
			}
			const [first] = failures;
			if (first === undefined) return;
			o.rejected.push(...failures);
			this.error(rejectionText(first));
		}
	};

	// CSS 가 읽는 파일(@import 로 끌어넣는 CSS, composes 의 CSS, url()·image-set() 의 자산)은 resolveId·load 를 지나지 않는다.
	// 그래서 CSS 를 처리한 뒤에 처음 적힌 글(원본과 끌어넣은 파일들)을 다시 읽어 적힌 주소를 모두 판정하고,
	// Vite 가 실제로 끌어넣은 파일과 남은 @import 가 그 판정과 맞는지 본다
	const postcss: PostcssPlugin = {
		postcssPlugin: 'presentation-hub:scene-style',
		OnceExit(root, helpers) {
			const origin = helpers.result.opts.from;
			if (origin === undefined) return;
			const originFile = fileOf(origin);
			const start = styleFrom(originFile, sceneOfModule(origin));
			if (start === null) return;
			const scene = start.importer.scene;
			const fail = (rejection: Refused): never => {
				o.rejected.push(rejection);
				throw new Error(rejectionText(rejection));
			};
			// 이 스타일시트에 글이 들어간 CSS 파일(실제 경로)
			const sheetFiles = new Set<string>();
			const originReal = realOrNull(originFile);
			if (originReal !== null) sheetFiles.add(originReal);

			const audit = (cssFile: string, text: string, from: StyleFrom): void => {
				const sheet = helpers.parse(text, { from: cssFile });
				const judgeRef = (ref: string): string[] => {
					const { judged: result, files } = judgeStyleRef(ref, cssFile, from);
					if (refused(result)) return fail(result);
					for (const file of files) judged.add(file);
					return files;
				};
				// 끌어넣는 CSS 는 그 글도 같은 판정을 지난다
				const follow = (ref: string): void => {
					for (const file of judgeRef(ref)) {
						if (sheetFiles.has(file)) continue;
						sheetFiles.add(file);
						const next = styleFrom(file, scene);
						if (next !== null) audit(file, readFileSync(file, 'utf8'), next);
					}
				};
				sheet.walkAtRules(/^import$/i, (rule) => {
					const source = importSource(rule.params);
					if (source === null) return fail(new ImportOutsideSceneRoot(scene, ImportSpec.of(rule.params)));
					follow(source);
				});
				sheet.walkDecls((decl) => {
					if (/^compose(?:s|-with)$/i.test(decl.prop)) {
						const source = composesSource(decl.value);
						if (source !== null) follow(source);
					}
					for (const ref of valueRefs(decl.value)) judgeRef(ref);
				});
			};
			audit(fileOf(root.source?.input.file ?? origin), root.source?.input.css ?? '', start);

			// Vite 가 끌어넣은 파일은 모두 위에서 판정한 것이어야 한다
			const traced = (file: string): void => {
				const real = realOrNull(fileOf(file));
				if (real !== null && sheetFiles.has(real)) return;
				const result = real === null ? new ImportOutsideSceneRoot(scene, ImportSpec.of(file)) : judgeUntraced(real, file, scene);
				if (refused(result)) fail(result);
			};
			for (const message of helpers.result.messages) {
				const file: unknown = message['file'];
				if (message.type === 'dependency' && typeof file === 'string') traced(file);
			}
			root.walk((node) => {
				const file = node.source?.input.file;
				if (file !== undefined) traced(file);
			});
			// 끌어넣지 않고 남은 @import 는 실행 중에 바깥 스타일시트를 부른다(설계 10.1절)
			root.walkAtRules(/^import$/i, (rule) => fail(new ImportOutsideSceneRoot(scene, ImportSpec.of(rule.params))));
		}
	};

	// 판정을 지난 파일과 허브의 것만 데이터 주소로 묶는다. 나머지는 파일로 나가 output 의 확인에 걸린다
	const inlineLimit: InlineLimit = (file) => {
		const real = realOrNull(file);
		return real !== null && !refused(judgeUntraced(real, file, SceneName.of(''))) ? undefined : false;
	};

	return { vite, output, postcss, inlineLimit };
}

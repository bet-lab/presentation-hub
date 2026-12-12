import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { InlineConfig, Plugin } from 'vite';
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
	judgeBundledFile,
	judgeDependencyTarget,
	judgePackageTarget,
	judgeTarget,
	routeDependencyImport,
	routeImport
} from './import-rule.decide.ts';
import { CODE_FILE, scanCodeFile } from './scene-source.server.ts';

// 장면 진입 가상 모듈을 만들고, 장면 쪽 빌드가 읽는 파일을 모두 설계 7.2절의 규칙(import-rule.decide.ts)으로 판정한다.
// 길은 넷이다: 장면 파일의 import(resolveId), 내용 패키지 안의 import(resolveId), CSS 의 @import·url()(PostCSS 플러그인),
// 그리고 빌드를 마친 뒤 장면 진입점에서 닿는 모든 모듈(generateBundle). 마지막 것이 앞의 길이 놓친 것을 막는 보증이다.
// 판정할 수 없는 것은 받지 않는다.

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

const fsPath = (raw: string): FsPath | null => {
	const parsed = FsPath.parse(raw);
	return parsed instanceof InvalidPath ? null : parsed;
};

const decodeOrSame = (text: string): string => {
	try {
		return decodeURI(text);
	} catch {
		return text;
	}
};

// CSS 값 안의 주소. Vite 가 CSS 에서 자산으로 바꾸는 꼴(url(), image-set() 의 글)과 같은 식을 쓴다
const CSS_URL = /(?<=^|[^\w\-\u0080-￿])url\((\s*('[^']+'|"[^"]+")\s*|(?:\\.|[^'")\\])+)\)/g;
const CSS_IMAGE_SET = /(?<=image-set\()((?:[\w-]{1,256}\([^)]*\)|[^)])*)(?=\))/g;
const QUOTED = /'([^']*)'|"([^"]*)"/g;

const unquote = (text: string): string => {
	const trimmed = text.trim();
	const quoted = /^(['"])(.*)\1$/.exec(trimmed);
	return quoted?.[2] ?? trimmed;
};

const styleRefs = (value: string): string[] => {
	const refs: string[] = [];
	for (const match of value.matchAll(CSS_URL)) refs.push(unquote(match[1] ?? ''));
	for (const match of value.matchAll(CSS_IMAGE_SET)) {
		for (const quoted of (match[1] ?? '').matchAll(QUOTED)) refs.push(quoted[1] ?? quoted[2] ?? '');
	}
	return refs;
};

type Judged = Accepted | HubInternalImport | ImportOutsideSceneRoot;

const rejectionText = (rejection: HubInternalImport | ImportOutsideSceneRoot | ForbiddenApi): string => {
	if (rejection instanceof ForbiddenApi) {
		return `장면 파일 거절: ${rejection.scene.text}: ${rejection.file.text} — 금지한 API ${rejection.api.text} 를 쓴다`;
	}
	const why =
		rejection instanceof HubInternalImport
			? '허브 내부 모듈은 부르지 않는다'
			: '장면 뿌리 밖이거나, 검사하지 않는 자리이거나, package.json 에 적지 않은 패키지다';
	return `장면 import 거절: ${rejection.scene.text}: ${rejection.importPath.text} — ${why}`;
};

type ModuleInfoLike = { importers: readonly string[]; dynamicImporters: readonly string[] } | null;

export function sceneGuard(o: SceneGuardOptions): { vite: Plugin; postcss: PostcssPlugin } {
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

	// 디스크의 파일 하나를 넷 가운데 한 곳인지 본다. 실제 파일이 없으면 받지 않는다
	const judgeFile = (file: string, shown: string, owner: SceneImporter): Judged => {
		const real = realOrNull(file);
		const target = real === null ? null : fsPath(real);
		const spec = ImportSpec.of(shown);
		return target === null ? new ImportOutsideSceneRoot(owner.scene, spec) : judgeBundledFile(target, spec, owner, hub);
	};

	// CSS 의 url() 하나. Vite 와 같이 주소를 그 CSS 파일 기준의 상대 경로로 푼다.
	// data: 와 문서 안 조각(#…)은 파일이 아니다. 바깥 주소와 / 로 시작하는 주소는 장면 뿌리 밖이다
	const judgeStyleRef = (ref: string, cssFile: string, owner: SceneImporter): Judged => {
		if (ref === '' || ref.startsWith('data:') || ref.startsWith('#')) return new Accepted();
		if (/^[a-zA-Z][\w+.-]*:/.test(ref) || ref.startsWith('/') || ref.startsWith('\\')) {
			return new ImportOutsideSceneRoot(owner.scene, ImportSpec.of(ref));
		}
		const path = decodeOrSame(ref.split(/[?#]/, 1)[0] ?? ref);
		return judgeFile(resolve(dirname(cssFile), path), ref, owner);
	};

	// CSS 모듈의 주인. 장면 파일이면 그 장면, 내용 패키지의 파일이면 거기까지 따라 온 장면이다. 허브의 CSS(플레이어)는 null
	const styleOwner = (origin: string): SceneImporter | null => {
		const file = fileOf(origin);
		const sceneFile = sceneFileOf(file);
		if (sceneFile !== null) return sceneFile.importer;
		const root = installRootOf(file);
		return root === null ? null : importerIn(root, sceneOfModule(origin));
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
			const reject = (rejection: HubInternalImport | ImportOutsideSceneRoot): never => {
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
				if (route instanceof HubInternalImport || route instanceof ImportOutsideSceneRoot) return reject(route);
				const resolved =
					route instanceof ResolveFrom
						? await this.resolve(id, join(route.dir.text, 'package.json'), { ...options, skipSelf: true })
						: await this.resolve(id, importer, { ...options, skipSelf: true });
				// 풀리지 않으면 Vite 가 빌드를 멈춘다
				if (resolved === null) return null;
				const target = targetOf(resolved.id, resolved.external);
				if (target === null) return reject(new ImportOutsideSceneRoot(from.scene, spec));
				const judged =
					route instanceof ResolveFrom ? judgePackageTarget(target, spec, from, hub) : judgeTarget(target, spec, from, hub);
				if (judged instanceof HubInternalImport || judged instanceof ImportOutsideSceneRoot) return reject(judged);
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
			const judged = judgeDependencyTarget(target, spec, owner, hub);
			if (judged instanceof HubInternalImport || judged instanceof ImportOutsideSceneRoot) return reject(judged);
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
		},

		// 보증: 장면 진입점에서 닿는 모든 모듈을 다시 판정한다. 어느 길로 들어왔든 넷 가운데 한 곳이 아니면 세대를 쓰지 않는다
		generateBundle() {
			const failures: (HubInternalImport | ImportOutsideSceneRoot)[] = [];
			for (const scene of o.scenes) {
				const sceneDir = realOrNull(scene.dir) ?? scene.dir;
				const root = roots.find((r) => isInside(r.dir, sceneDir));
				if (root === undefined) continue;
				const owner = importerIn(root, SceneName.of(scene.id));
				const start = `\0${sceneEntryId(scene.id)}`;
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
					const judged = isAbsolute(file)
						? judgeFile(file, file, owner)
						: new ImportOutsideSceneRoot(owner.scene, ImportSpec.of(current));
					if (judged instanceof HubInternalImport || judged instanceof ImportOutsideSceneRoot) failures.push(judged);
				}
			}
			const [first] = failures;
			if (first === undefined) return;
			o.rejected.push(...failures);
			this.error(rejectionText(first));
		}
	};

	// CSS 가 @import 로 끌어넣은 파일과 url() 의 자산은 resolveId·load 를 지나지 않는다(Vite 가 디스크에서 바로 읽는다).
	// Vite 의 @import 인라인 뒤, 주소 바꾸기 앞에 돌아 그 둘을 같은 규칙으로 판정한다
	const postcss: PostcssPlugin = {
		postcssPlugin: 'presentation-hub:scene-style',
		OnceExit(root, { result }) {
			const origin = result.opts.from;
			if (origin === undefined) return;
			const owner = styleOwner(origin);
			if (owner === null) return;
			const fail = (judged: Judged): void => {
				if (judged instanceof Accepted) return;
				o.rejected.push(judged);
				throw new Error(rejectionText(judged));
			};
			for (const message of result.messages) {
				const file: unknown = message['file'];
				if (message.type === 'dependency' && typeof file === 'string') fail(judgeFile(file, file, owner));
			}
			root.walkDecls((decl) => {
				const cssFile = fileOf(decl.source?.input.file ?? origin);
				for (const ref of styleRefs(decl.value)) fail(judgeStyleRef(ref, cssFile, owner));
			});
		}
	};

	return { vite, postcss };
}

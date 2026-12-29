import { realpathSync, statSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, matchesGlob, relative, resolve, sep } from 'node:path';
import type { Environment, InlineConfig, Plugin, Rolldown } from 'vite';
import {
	Accepted,
	CompileFailed,
	ForbiddenApi,
	HubInternalImport,
	HubPlaces,
	ImportOutsideSceneRoot,
	PackageImporter,
	ResolveFrom,
	SceneImporter,
	type Rejection
} from './build.model.ts';
import { ApiName, Detail, FsPath, ImportSpec, InvalidPath, PackageName, SceneName, SourcePath } from './generation.values.ts';
import {
	judgeDependencyTarget,
	judgePackageTarget,
	judgeTarget,
	judgeUntracedFile,
	routeDependencyImport,
	routeImport
} from './import-rule.decide.ts';
import { pinOf } from './pinned-scene.values.ts';
import { scopeSceneLayers } from './scene-css.server.ts';
import { CODE_FILE, dynamicPaths, scanCodeFile, sceneOfFile, workerQuery } from './scene-source.server.ts';
import { composesSource, decodeSvgText, importRefs, importSource, inlineSvgText, refCandidates, valueRefs } from './style-refs.server.ts';

// 장면 코드와 CSS 가 부르는 파일의 실제 경로를 설계 7.2절의 규칙으로 판정한다.
// 빌드 끝에는 장면 모듈과 별도 파일로 나가는 자산의 출처를 다시 본다.
// 청크나 CSS 안에 들어간 바이트는 이때 출처가 남지 않으므로 묶기 전에 찾아야 한다.

const SCENE_PREFIX = 'ph-scene:';
const SINGLE_ID = 'ph-single-entry';
const THEME_SLOT = 'ph-single-theme.css';
const SCENE_KIT = '@presentation-hub/scene-kit';
// scene-kit 의 Svelte 없는 면. 메타 묶음의 진입 모듈이 sceneMeta 를 여기서 부른다
const SCENE_KIT_CORE = `${SCENE_KIT}/core`;
// 장면 파일에 Vite 가 넣는 도움 모듈. 동적 import 를 묶을 때 쓴다
const VITE_HELPERS = new Set([
	'\0vite/preload-helper.js',
	'\0vite/dynamic-import-helper.js',
	'\0rolldown_dynamic_import_helper.js'
]);
// 패키지가 Node 내장 모듈을 부르면 Vite 가 빈 대리 모듈로 바꾼다. 디스크의 코드가 아니다
const BROWSER_EXTERNAL = '__vite-browser-external';
// 글이나 주소로만 읽는 시트. 문서에 스타일로 들어가지 않는다. Vite 8.4.4 는 ?url 로 부른 시트를 ?transform-only 로 바꿔 다시 부른다
const READ_SHEET = /[?&](?:raw|inline|url|transform-only)(?:[&=]|$)/;
// 클래스 이름에 파일마다 다른 꼬리가 붙는 시트. :global 로 적은 것만 문서 전체에 닿는다
const MODULE_SHEET = /\.module\.[a-z]+$/;

// Vite 8.4.2 dist/node/chunks/node.js assetImportMetaUrlPlugin 의 assetImportMetaUrlRE.
// 첫 인자가 변수이면 Vite 도 파일을 읽지 않는다. 식이 들어간 템플릿은 glob 으로 바뀌므로 따로 거절한다.
const ASSET_URL = /\bnew\s+URL\s*\(\s*('[^']+'|"[^"]+"|`[^`]+`)\s*,\s*import\.meta\.url\s*(?:,\s*)?\)/dg;

export type SceneEntryJson = { id: string; dir: string; entry: 'svelte' | 'module' };
export type SingleEntry = { entry: string; sceneIds: string[]; themeSlot?: string };
/** 장면 뿌리와 그 의존성을 푸는 패키지 폴더, 그 설치 폴더(모두 실제 경로), 그 package.json 에 적은 패키지 */
export type SceneRootJson = { sceneRoot: string; packageDir: string; original: string; install: string; declared: string[] };

export type SceneGuardOptions = {
	/** 허브 뿌리, src, 허브 패키지가 닿아도 되는 설치 폴더와 scene-kit 폴더(실제 경로) */
	hub: { root: string; src: string; install: string; sceneKit: string };
	roots: SceneRootJson[];
	/** 스냅샷의 실제 경로별 원문. 이 목록에 없는 장면 파일은 읽지 않는다. */
	sources: ReadonlyMap<string, Buffer>;
	/** 세대 빌드에서만 실제 장면 파일과 glob 기준 폴더에 닿은 모든 진입점을 모은다. */
	modules?: Map<string, Set<string>> | undefined;
	/** 장면마다 문서 전체에 닿게 부르는 스타일 시트와 그 시트가 다시 부르는 시트·자산. modules 와 함께 줄 때만 채운다 */
	styles?: Map<string, Set<string>> | undefined;
	scenes: SceneEntryJson[];
	/** 굽기: 셸의 boot 를 부르는 진입점 하나로 묶는다 */
	single?: SingleEntry;
	/** 메타 묶음: 장면 진입 모듈이 mount 대신 scene.ts 의 선언을 옮긴 장면 메타만 내보낸다 */
	meta?: boolean;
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
	/** Svelte·TypeScript 변환 뒤, vite:asset-import-meta-url 앞에서 모든 모듈의 파일 주소를 검사한다. */
	urls: Plugin;
	/** 묶은 결과의 확인. 다른 플러그인보다 뒤에 둔다 */
	output: Plugin;
	/** CSS 가 읽는 파일의 판정 */
	postcss: PostcssPlugin;
	/** Vite 가 크기 한도를 묻는 경우 판정 전 파일을 별도 파일로 내보내 출처를 확인한다. */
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
	const file = q(join(scene.dir, 'scene.ts'));
	return [
		...lines,
		// 커밋에 묶은 장면은 선언의 이름이 지금 장면과 같다. 플레이어가 둘을 가르게 부른 이름을 준다
		...(pinOf(scene.id) === null
			? [`export { default as scene } from ${file};`]
			: [`import declared from ${file};`, `export const scene = { ...declared, id: ${q(scene.id)} };`]),
		`export { configureMedia } from ${q(SCENE_KIT)};`,
		''
	].join('\n');
};

// 메타 묶음의 진입 모듈. scene.ts 의 선언을 Node 에서 평가해 JSON 으로 옮길 수 있는 부분만 내보낸다.
// 그리는 코드(Scene.svelte, mount.ts)는 부르지 않으므로 이 모듈은 DOM 없이 불러올 수 있다.
const metaModule = (scene: SceneEntryJson): string =>
	[
		`import { sceneMeta } from ${q(SCENE_KIT_CORE)};`,
		`import scene from ${q(join(scene.dir, 'scene.ts'))};`,
		pinOf(scene.id) === null ? 'export default sceneMeta(scene);' : `export default { ...sceneMeta(scene), id: ${q(scene.id)} };`,
		''
	].join('\n');

const singleModule = (single: SingleEntry): string => {
	// 발표 문서와 같은 차례로 플레이어와 장면 사이에 테마 자리를 둔다.
	const theme = single.themeSlot ? [`import ${q(THEME_SLOT)};`] : [];
	const imports = single.sceneIds.map((id, n) => `import * as s${n} from ${q(sceneEntryId(id))};`);
	const table = single.sceneIds.map((id, n) => `\t${q(id)}: s${n}`).join(',\n');
	return [`import { boot } from ${q(single.entry)};`, ...theme, ...imports, `boot({\n${table}\n});`, ''].join('\n');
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

/** Vite 8.4.2 의 createCSSResolvers().css, cssPlugin 과 assetImportMetaUrlPlugin 의 서로 다른 해석 조건. */
async function fileResolvers(environment: Environment) {
	const { createIdResolver, isCSSRequest } = await import('vite');
	const config = environment.getTopLevelConfig();
	const sheet = createIdResolver(config, {
		extensions: ['.css'],
		mainFields: ['style'],
		conditions: ['style', 'development|production'],
		tryIndex: false,
		preferRelative: true,
		noExternal: [/./]
	});
	const asset = createIdResolver(config, { extensions: [], tryIndex: false, preferRelative: true });
	const url = createIdResolver(config, { extensions: [], mainFields: [], tryIndex: false, preferRelative: true });
	return {
		isCSSRequest,
		sheet: (id: string, file: string) => sheet(environment, id, file),
		asset: (id: string, file: string) => asset(environment, id, file),
		url: (id: string, file: string) => url(environment, id, file)
	};
}

type Judged = Accepted | HubInternalImport | ImportOutsideSceneRoot;
type Refused = HubInternalImport | ImportOutsideSceneRoot;

const refused = (value: unknown): value is Refused =>
	value instanceof HubInternalImport || value instanceof ImportOutsideSceneRoot;

/** 해석이 끝난 경우 진단에는 상위 폴더를 거슬러 가는 원래 이름 대신 실제 도착지를 넘긴다. */
const atTarget = (error: Refused, target: FsPath): Refused => {
	const path = ImportSpec.of(target.text);
	return error instanceof HubInternalImport
		? new HubInternalImport(error.scene, path)
		: new ImportOutsideSceneRoot(error.scene, path);
};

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

/** 빌드마다 별도 판정 기록을 공유하는 Vite·PostCSS 플러그인을 만든다. 거절은 o.rejected 에 남긴다. */
export function sceneGuard(o: SceneGuardOptions): SceneGuard {
	const place = (raw: string): FsPath => {
		const parsed = fsPath(raw);
		if (parsed === null) throw new Error(`허브나 장면 뿌리의 경로가 절대 경로가 아니다: ${raw}`);
		return parsed;
	};
	const hub = new HubPlaces(place(o.hub.root), place(o.hub.src), place(o.hub.install), place(o.hub.sceneKit));
	const roots = o.roots.map((root) => ({
		dir: root.sceneRoot,
		original: root.original,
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
	// PostCSS 가 직접 읽은 시트와 자산은 모듈 그래프에 없다. 진단용 장면 이름은 공유 파일의
	// 모든 사용자를 나타내지 않으므로 실제 파일끼리 연결하고, 묶기가 끝난 뒤 진입점마다 따라간다.
	const extraInputs = new Map<string, Set<string>>();
	// 그 가운데 스타일이 부른 것만
	const styleInputs = new Map<string, Set<string>>();
	const linkInput = (real: string | null, target: string, into = [extraInputs]): void => {
		if (!o.modules || !real || real === target) return;
		for (const links of into) links.set(real, (links.get(real) ?? new Set<string>()).add(target));
	};
	const linkStyle = (real: string | null, target: string): void => linkInput(real, target, [extraInputs, styleInputs]);
	/** 문서 전체에 닿는 시트와 그 시트가 부르는 시트·자산. 끌어온 시트는 부른 쪽이 모듈이면 함께 모듈이 된다 */
	const documentStyles = (ids: Iterable<string>): Set<string> => {
		const [found, seen] = [new Set<string>(), new Set<string>()];
		const follow = (file: string, inModule: boolean): void => {
			const key = `${inModule} ${file}`;
			if (seen.has(key)) return;
			seen.add(key);
			const counts = !inModule || (o.sources.get(file)?.includes(':global') ?? false);
			if (counts) found.add(file);
			for (const next of styleInputs.get(file) ?? []) {
				if (resolvers.isCSSRequest(next)) follow(next, inModule);
				else if (counts) found.add(next);
			}
		};
		for (const id of ids) {
			if (READ_SHEET.test(id)) continue;
			const real = isAbsolute(fileOf(id)) ? realOrNull(fileOf(id)) : null;
			if (real === null || !o.sources.has(real)) continue;
			if (resolvers.isCSSRequest(real)) follow(real, MODULE_SHEET.test(real));
			// 컴포넌트의 <style> 은 범위가 붙지만, 거기서 @import 한 시트에는 붙지 않는다
			else for (const next of styleInputs.get(real) ?? []) if (resolvers.isCSSRequest(next)) follow(next, false);
		}
		return found;
	};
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
			const scene = sceneOfFile(o.scenes, real ?? file) ?? SceneName.of('');
			return { importer: importerIn(root, scene), real };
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

	const scanOnce = (importer: SceneImporter, real: string, bytes: Buffer): Promise<ForbiddenApi[]> => {
		let found = scanned.get(real);
		if (found === undefined) {
			found = (async () => {
				const rel = relative(importer.packageDir.text, real).split(sep).join('/');
				const result = await scanCodeFile(real, bytes.toString('utf8'));
				if ('unreadable' in result) return stopBuild(new CompileFailed(Detail.of(`${real}: ${result.unreadable}`), sceneOfFile(o.scenes, real)));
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

	let resolvers: Awaited<ReturnType<typeof fileResolvers>>;

	/** 해석을 거치지 않는 URL 이나 CSS 의 거절을 빌더에 남기고 해당 빌드를 멈춘다. */
	const stopBuild = (rejection: Refused | CompileFailed | ForbiddenApi): never => {
		o.rejected.push(rejection);
		throw new Error(rejection instanceof CompileFailed ? rejection.detail.text : rejectionText(rejection));
	};

	/** 허용한 동적 경로의 새 파일을 감시할 폴더를 기록한다. 거절한 경로는 원래 패키지에서 진단용 이름만 찾고 빌드를 멈춘다. */
	const checkDynamicPaths = async (file: string, code: string): Promise<void> => {
		const source = sceneFileOf(file);
		if (!source) return;
		const from = source.importer;
		for (const { pattern, base } of await dynamicPaths(code)) {
			if (!pattern.startsWith('.')) continue;
			const path = place(resolve(dirname(file), fileOf(pattern)));
			const decision = judgeTarget(path, ImportSpec.of(pattern), from, hub);
			if (!refused(decision)) {
				if (!o.modules) continue;
				// glob 이나 동적 import 에 새로 들어올 파일은 모듈 그래프에 아직 없다.
				// 패턴의 첫 가변 마디 앞까지를 기준으로 삼는다. 실제 파일은 묶기가 푼 경로로 기록한다.
				const prefix = pattern.split('/');
				prefix.pop();
				const variable = prefix.findIndex((part) => /[*?{[(]/.test(part));
				if (variable >= 0) prefix.length = variable;
				// Vite는 /로 시작하는 base를 플레이어 폴더에서 푼다.
				const dir = join(base.startsWith('/') ? playerRoot : dirname(file), base, ...prefix);
				// 고정 경로가 장면 뿌리보다 위여도 새 파일은 이 장면이 읽을 수 있는 뿌리 안에서만 찾는다.
				const sceneRoot = from.sceneRoot.text;
				if (dir === sceneRoot || isInside(dir, sceneRoot)) {
					linkInput(source.real, sceneRoot);
				} else if (isInside(sceneRoot, dir)) {
					linkInput(source.real, dir);
					const real = realOrNull(dir);
					if (real && real !== dir) linkInput(source.real, real);
				}
				continue;
			}
			const root = roots.find((r) => r.dir === from.sceneRoot.text);
			if (!root) return stopBuild(decision);
			const dir = realOrNull(resolve(root.original, relative(root.packageDir.text, dirname(path.text))));
			if (!dir || !isInside(root.original, dir)) return stopBuild(decision);
			const names = await readdir(dir).catch(() => []);
			const name = names.toSorted().find((name) => matchesGlob(name, basename(path.text)));
			const target = name ? place(join(dirname(path.text), name)) : path;
			return stopBuild(atTarget(decision, target));
		}
	};

	// Vite 의 normalPlugins 는 Svelte·Oxc 뒤, workerImportMetaUrlPlugin 과 assetImportMetaUrlPlugin 앞이다.
	// 이미 JS 로 변환된 코드에서 Vite 와 같은 stripLiteral 과 위치를 써서 주석·문자열 속 예문은 빼고 본다.
	const urls: Plugin = {
		name: 'presentation-hub:asset-urls',
		async transform(code, id) {
			if (/\bimport\s*(?:\(|\.meta\.glob)/.test(code) && CODE_FILE.test(fileOf(id)) && !resolvers.isCSSRequest(id)) {
				await checkDynamicPaths(fileOf(id), code);
			}
			if (!code.includes('import.meta.url') || !code.includes('URL')) return;
			const { stripLiteral } = await import('strip-literal');
			for (const match of stripLiteral(code).matchAll(ASSET_URL)) {
				const range = match.indices?.[1];
				if (range === undefined) throw new Error('자산 주소의 위치를 읽을 수 없다.');
				if (/\/\*\s*@vite-ignore\s*\*\//.test(code.slice(match.index, range[0]))) continue;
				const literal = code.slice(range[0], range[1]);
				const ref = literal.slice(1, -1);
				const file = fileOf(id);
				const source = sceneFileOf(file);
				if (source !== null) {
					return stopBuild(new ForbiddenApi(source.importer.scene, SourcePath.of(file), ApiName.of('import.meta.url')));
				}
				const scene = sceneOfModule(id);
				const outside = new ImportOutsideSceneRoot(scene, ImportSpec.of(file));
				if (literal.startsWith('`') && literal.includes('${')) return stopBuild(outside);
				if (/^\s*data:/i.test(ref)) continue;
				if (!isAbsolute(file) || isAbsolute(ref) || /^[a-z][\w+.-]*:/i.test(ref)) return stopBuild(outside);
				// 점으로 시작하면 Vite 는 tryFsResolve 를 쓴다. 파일이 명확하지 않으면 확장자나 index 를 추측하지 않는다.
				const resolved = ref.startsWith('.') ? undefined : await resolvers.url(ref, id).catch(() => stopBuild(outside));
				const real = realFile(fileOf(resolved ?? resolve(dirname(id), ref)));
				const target = real === null ? null : fsPath(real);
				if (target === null) return stopBuild(outside);
				const root = installRootOf(file);
				const spec = ImportSpec.of(target.text);
				const result = root !== null
					? judgeDependencyTarget(target, spec, new PackageImporter(scene, root.install), hub)
					: isInside(playerRoot, file) && isInside(playerRoot, target.text)
						? new Accepted()
						: judgeUntracedFile(target, spec, scene, hub);
				if (refused(result)) return stopBuild(result);
				judged.add(target.text);
			}
		}
	};

	/**
	 * CSS 파일에서 찾은 모든 실제 경로를 JS 와 같은 규칙으로 판정한다.
	 * 상대 파일을 우선하되 맨 이름이면 선언과 실제 설치 위치를 모두 확인한다.
	 * SVG 본문에서만 찾은 주소는 경계를 검사한 뒤에도 파일이 없으면 글로 남긴다.
	 */
	const checkStyleRef = async (
		ref: string,
		cssFile: string,
		from: StyleFrom,
		usage: 'sheet' | 'asset' | 'svg'
	): Promise<string[]> => {
		const scene = from.importer.scene;
		const spec = ImportSpec.of(ref);
		const outside = new ImportOutsideSceneRoot(scene, spec);
		if (ref === '' || ref.startsWith('data:') || ref.startsWith('#')) return [];
		if (/^[a-zA-Z][\w+.-]*:/.test(ref) || ref.startsWith('/') || ref.startsWith('\\')) return stopBuild(outside);
		const candidates = refCandidates(ref);
		const files = new Set<string>();
		const source = o.modules && from.kind === 'scene' ? realOrNull(fileOf(cssFile)) : null;
		for (const candidate of candidates) {
			const path = resolve(dirname(cssFile), candidate);
			// 스냅샷에서 빠진 파일도 경계 밖을 가리키면 파일 누락보다 먼저 그 이유를 알린다.
			if (from.kind === 'scene') {
				const lexical = place(path);
				const decision = judgeTarget(lexical, spec, from.importer, hub);
				if (refused(decision)) return stopBuild(atTarget(decision, lexical));
			}
			const local = realFile(path) ?? (usage === 'sheet' ? realFile(`${path}.css`) : null);
			const bare = ImportSpec.of(candidate);
			// Vite 의 cssPlugin 은 ./ 가 없어도 먼저 상대 파일을 찾는다. url() 이 패키지로
			// 풀리지도 않았다면 자산을 찾지 못한 것이지 패키지의 CSS 내보내기 오류가 아니다.
			// SVG 에서만 누락을 허용하므로 해석기 자체의 오류를 누락으로 바꾸지 않는다.
			const resolved = usage === 'svg'
				? await resolvers.asset(candidate, cssFile)
				: await resolvers[usage](candidate, cssFile).catch(() => undefined);
			const actual = resolved === undefined ? null : realFile(fileOf(resolved));
			const byName = local === null && bare.isBare() && (usage === 'sheet' || actual !== null);
			// SVG 안에서만 본 주소는 파일이 없어도 빌드된다. 패키지로 풀린 이름도 다음에는 상대 파일이 앞설 수 있다.
			if (source && local === null && (usage === 'svg' || byName)) linkStyle(source, path);
			if (byName && from.kind === 'scene') {
				const route = routeImport(bare, from.importer, hub);
				if (refused(route)) return stopBuild(route);
			}
			if (actual === null && byName && usage === 'sheet') {
				return stopBuild(new CompileFailed(Detail.of(`패키지 ${candidate}의 CSS 내보내기 경로를 해석할 수 없다.`), sceneOfFile(o.scenes, cssFile)));
			}
			for (const real of new Set([local, actual])) {
				if (real === null) continue;
				const target = fsPath(real);
				if (target === null) return stopBuild(outside);
				const result = from.kind === 'package'
					? judgeDependencyTarget(target, bare, from.importer, hub)
					: byName
						? judgePackageTarget(target, bare, from.importer, hub)
						: judgeTarget(target, spec, from.importer, hub);
				if (refused(result)) return stopBuild(atTarget(result, target));
				files.add(real);
			}
		}
		if (files.size === 0 && usage === 'svg') return [];
		if (files.size === 0 && usage === 'asset') {
			return stopBuild(new CompileFailed(Detail.of(`${cssFile}에서 참조한 자산을 찾을 수 없다. ${ref}`), sceneOfFile(o.scenes, cssFile)));
		}
		if (files.size === 0) return stopBuild(outside);
		for (const file of files) {
			judged.add(file);
			if (o.sources.has(file)) linkStyle(source, file);
		}
		return [...files];
	};

	/**
	 * Vite 8.4.2 UrlRewritePostcssPlugin 은 url() 변환 결과에서 다시 image-set() 을 읽는다.
	 * CSS 가 직접 부른 주소를 먼저 검사한 뒤, SVG 를 넣어 새로 드러나는 주소도 같은 CSS 파일
	 * 기준으로 검사한다. 같은 주소는 한 번만 풀어 순환을 끊고 원래 선언은 고치지 않는다.
	 */
	const checkValues = async (values: ReadonlySet<string>, cssFile: string, from: StyleFrom): Promise<void> => {
		const checked = new Set<string>();
		const inline = new Map<string, string>();
		const svgValues = new Set<string>();
		/** 주소마다 한 번만 검사하고, 텍스트로 들어갈 수 있는 SVG 는 다음 검사 대상에 더한다. */
		const check = async (ref: string, usage: 'asset' | 'svg'): Promise<void> => {
			if (checked.has(ref)) return;
			checked.add(ref);
			for (const file of await checkStyleRef(ref, cssFile, from, usage)) {
				if (!file.endsWith('.svg')) continue;
				// ?inline 은 크기 한도를 건너뛴다. 크기로 대상에서 빼지 않는다.
				const svg = await readFile(file, 'utf8');
				const data = inlineSvgText(svg);
				if (data === null) continue;
				inline.set(ref, data);
				// 문서 조각은 XML 로 읽고, Vite 가 다시 읽는 데이터 주소는 문자 참조를 풀지 않고 따로 본다.
				svgValues.add(decodeSvgText(svg));
				if (data.includes('image-set(')) svgValues.add(data);
			}
		};
		for (const value of values) {
			for (const ref of valueRefs(value)) await check(ref, 'asset');
			// 같은 선언을 다시 읽을 때 checked 에 없는 주소는 SVG 를 넣으면서 드러난 것이다.
			if (inline.size && value.includes('image-set(')) svgValues.add(value);
		}
		for (const value of svgValues) {
			for (const ref of valueRefs(value, inline)) await check(ref, 'svg');
		}
	};

	/**
	 * postcss-import 가 먼저 실패하면 OnceExit 까지 오지 않는다. 원문의 @import 는 그 전에 재귀적으로
	 * 해석해 선언한 패키지의 CSS 내보내기 오류와 장면 경계 위반을 구분한다.
	 */
	const checkImports = async (file: string, text: string, from: StyleFrom, seen: Set<string>): Promise<void> => {
		for (const ref of await importRefs(text)) {
			for (const target of await checkStyleRef(ref, file, from, 'sheet')) {
				if (seen.has(target)) continue;
				seen.add(target);
				const next = styleFrom(target, from.importer.scene);
				if (next !== null) await checkImports(target, await readFile(target, 'utf8'), next, seen);
			}
		}
	};

	const vite: Plugin = {
		name: 'presentation-hub:stage-build',
		enforce: 'pre',

		async buildStart() {
			moduleInfo = (id) => this.getModuleInfo(id);
			resolvers = await fileResolvers(this.environment);
		},

		async transform(code, id) {
			if (!resolvers.isCSSRequest(id) || !/@import|:import\(|compose(?:s|-with)/i.test(code)) return;
			const file = fileOf(id);
			const from = styleFrom(file, sceneOfModule(id));
			if (from !== null) await checkImports(file, code, from, new Set([file]));
		},

		async resolveId(id, importer, options) {
			const reject = (rejection: Refused | ForbiddenApi): never => {
				o.rejected.push(rejection);
				return this.error(rejectionText(rejection));
			};
			// glob 과 동적 import 가 만든 쿼리도 본다. 패키지·가상 모듈 등 호출자에 따른 분기보다 먼저 거절한다.
			const worker = workerQuery(id);
			if (worker !== null) {
				const source = importer ?? id;
				const file = fileOf(source);
				const from = sceneFileOf(file)?.importer;
				const scene = from?.scene ?? sceneOfModule(source);
				const base = from?.packageDir.text ?? installRootOf(file)?.packageDir.text;
				const shown = base === undefined ? basename(file) : relative(base, file);
				return reject(new ForbiddenApi(scene, SourcePath.of(shown), ApiName.of(worker)));
			}
			if (id.startsWith(SCENE_PREFIX) && byId.has(id.slice(SCENE_PREFIX.length))) return `\0${id}`;
			if (id === SINGLE_ID && o.single !== undefined) return `\0${id}`;
			if (id === THEME_SLOT && importer === `\0${SINGLE_ID}` && o.single?.themeSlot) return `\0${id}`;
			if (importer === undefined) return null;
			// 가상 진입 모듈이 부르는 scene-kit 은 허브의 것이다
			if (importer.startsWith(`\0${SCENE_PREFIX}`) && (id === SCENE_KIT || id === SCENE_KIT_CORE)) {
				return this.resolve(id, join(o.hub.root, 'package.json'), { ...options, skipSelf: true });
			}
			if (importer.startsWith('\0')) return null;

			const spec = ImportSpec.of(id);
			// 풀린 것의 실제 경로. 묶이지 않는 것(바깥 모듈), 가상 모듈, 실제 파일이 없는 것은 null 이다
			const targetOf = (resolvedId: string, external: unknown): FsPath | null => {
				const real = external === false && !resolvedId.startsWith('\0') ? realOrNull(fileOf(resolvedId)) : null;
				return real === null ? null : fsPath(real);
			};

			const source = sceneFileOf(fileOf(importer));
			if (source !== null) {
				const from = source.importer;
				// 다른 플러그인의 가상 모듈은 장면 뿌리의 파일이 아니다
				if (id.startsWith('\0')) return VITE_HELPERS.has(id) ? null : reject(new ImportOutsideSceneRoot(from.scene, spec));
				const route = routeImport(spec, from, hub);
				if (refused(route)) return reject(route);
				const resolved =
					route instanceof ResolveFrom
						? await this.resolve(id, join(route.dir.text, 'package.json'), { ...options, skipSelf: true })
						: await this.resolve(id, importer, { ...options, skipSelf: true });
				// 링크 대상이 뿌리 밖이거나 추적하지 않는 파일이면 스냅샷에 없다. 다른 로더로 넘기지 않는다.
				if (resolved === null) {
					if (route instanceof ResolveFrom) return null;
					return reject(new ImportOutsideSceneRoot(from.scene, spec));
				}
				const target = targetOf(resolved.id, resolved.external);
				if (target === null) return reject(new ImportOutsideSceneRoot(from.scene, spec));
				const result =
					route instanceof ResolveFrom ? judgePackageTarget(target, spec, from, hub) : judgeTarget(target, spec, from, hub);
				if (refused(result)) return reject(atTarget(result, target));
				judged.add(target.text);
				if (o.sources.has(target.text)) linkInput(source.real, target.text);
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
			if (refused(result)) return reject(atTarget(result, target));
			judged.add(target.text);
			reachedBy.set(resolved.id, owner.scene);
			return resolved;
		},

		// 묶이는 장면 뿌리의 파일은 모두 여기를 지난다. 어떤 길로 들어왔든 세대 id 가 보는 자리이고 금지 API 검사를 거쳐야 한다
		async load(id) {
			if (id === `\0${SINGLE_ID}` && o.single !== undefined) return singleModule(o.single);
			if (id === `\0${THEME_SLOT}` && o.single?.themeSlot) return o.single.themeSlot;
			const sceneId = sceneIdOfFacade(id);
			const scene = sceneId === null ? undefined : byId.get(sceneId);
			if (scene !== undefined) return o.meta === true ? metaModule(scene) : sceneModule(scene);
			if (id.startsWith('\0')) return null;

			const file = fileOf(id);
			const found = sceneFileOf(file);
			if (found === null) return null;
			const reject = (rejection: ImportOutsideSceneRoot | ForbiddenApi): never => {
				o.rejected.push(rejection);
				return this.error(rejectionText(rejection));
			};
			const target = found.real === null ? null : fsPath(found.real);
			const asSpec = ImportSpec.of(relative(found.importer.packageDir.text, file).split(sep).join('/'));
			if (target === null || target.isSkippedBelow(found.importer.sceneRoot)) {
				return reject(new ImportOutsideSceneRoot(found.importer.scene, asSpec));
			}
			const bytes = o.sources.get(target.text);
			if (!bytes) return reject(new ImportOutsideSceneRoot(found.importer.scene, asSpec));
			if (CODE_FILE.test(target.text)) {
				const [first, ...rest] = await scanOnce(found.importer, target.text, bytes);
				if (first !== undefined) {
					o.rejected.push(...rest);
					return reject(first);
				}
			}
			judged.add(target.text);
			// CSS 전용 Svelte 가상 모듈과 자산 변환은 각 플러그인이 스냅샷 폴더에서 읽는다.
			if (/[?&]raw(?:&|$)/.test(id)) return `export default ${q(bytes.toString('utf8'))};`;
			if (id === file && (CODE_FILE.test(file) || resolvers.isCSSRequest(id) || file.endsWith('.json'))) {
				return bytes.toString('utf8');
			}
			return null;
		},

		// 장면 진입점에서 닿는 모듈이 모두 판정을 지났는지 본다. 지나지 않은 것은 허브의 것만 받는다
		generateBundle() {
			const failures: Refused[] = [];
			for (const scene of o.scenes) {
				const start = `\0${sceneEntryId(scene.id)}`;
				const name = SceneName.of(scene.id);
				const seen = new Set([start]);
				const sources = new Set<string>();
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
					if (o.modules && real && o.sources.has(real)) sources.add(real);
					const result =
						real === null ? new ImportOutsideSceneRoot(name, ImportSpec.of(current)) : judgeUntraced(real, file, name);
					if (refused(result)) failures.push(result);
				}
				if (!o.modules) continue;
				// 순회 중 더한 중첩 시트도 한 번씩만 본다. Svelte 가상 스타일의 실제 파일은 컴포넌트다.
				for (const file of sources) {
					for (const next of extraInputs.get(file) ?? []) sources.add(next);
					const owners = o.modules.get(file) ?? new Set<string>();
					owners.add(scene.id);
					o.modules.set(file, owners);
				}
				o.styles?.set(scene.id, documentStyles(seen));
			}
			// 검사기가 실제로 읽었지만 어느 진입점에도 연결되지 않은 입력만 같은 장면 뿌리 전체로 넓힌다.
			if (o.modules) {
				for (const file of judged) {
					if (!o.sources.has(file) || o.modules.has(file)) continue;
					const root = roots.find((r) => isInside(r.dir, file));
					if (!root) continue;
					o.modules.set(file, new Set(o.scenes.filter((s) => isInside(root.dir, s.dir)).map((s) => s.id)));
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

	// 별도 파일로 나가는 자산의 출처를 확인한다. 청크나 CSS 안에 이미 들어간 데이터는 여기서 볼 수 없다.
	const output: Plugin = {
		name: 'presentation-hub:stage-output',
		enforce: 'post',

		configResolved(config) {
			playerRoot = realOrNull(config.root) ?? config.root;
		},

		generateBundle(_options, bundle) {
			// 청크의 CSS 와 소스맵은 묶인 모듈에서 만든 것이다. 그 모듈은 위 generateBundle 과 PostCSS 판정이 본다
			const fromModules = new Set<string>();
			for (const item of Object.values(bundle)) {
				if (item.type !== 'chunk') continue;
				for (const css of item.viteMetadata?.importedCss ?? []) fromModules.add(css);
				if (item.sourcemapFileName) fromModules.add(item.sourcemapFileName);
			}
			const failures: Refused[] = [];
			for (const item of Object.values(bundle)) {
				if (item.type === 'chunk' || fromModules.has(item.fileName)) continue;
				const scene = sceneOfAsset(bundle, item.fileName);
				// 어디서 왔는지 모르는 자산(워커 묶음 등)은 받지 않는다
				if (item.originalFileNames.length === 0) failures.push(new ImportOutsideSceneRoot(scene, ImportSpec.of(item.fileName)));
				for (const name of item.originalFileNames) {
					const real = realOrNull(resolve(playerRoot, name));
					const shown = real ?? name;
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
		async OnceExit(root, helpers) {
			const origin = helpers.result.opts.from;
			if (origin === undefined) return;
			const originFile = fileOf(origin);
			const start = styleFrom(originFile, sceneOfModule(origin));
			if (start === null) return;
			const scene = start.importer.scene;
			// 이 스타일시트에 글이 들어간 CSS 파일(실제 경로)
			const sheetFiles = new Set<string>();
			const originReal = realOrNull(originFile);
			if (originReal !== null) sheetFiles.add(originReal);

			// Vite 8.4.2 chunks/node.js 의 UrlRewritePostcssPlugin.OnceExit 도 walkDecls 로 선언 값만 본다.
			const finalValues = new Map<string, Set<string>>();
			root.walkDecls((decl) => {
				const file = fileOf(decl.source?.input.file ?? origin);
				const values = finalValues.get(file) ?? new Set<string>();
				values.add(decl.value);
				finalValues.set(file, values);
			});

			/** CSS 원문과 PostCSS 가 정리한 값 양쪽을 본다. 각 참조는 그 글을 적은 파일 기준으로 푼다. */
			const audit = async (cssFile: string, text: string, from: StyleFrom): Promise<void> => {
				const sheet = helpers.parse(text, { from: cssFile });
				const values = new Set(finalValues.get(cssFile));
				const imports = new Set<string>();
				sheet.walkAtRules(/^import$/i, (rule) => {
					const source = importSource(rule.params);
					if (source === null) return stopBuild(new ImportOutsideSceneRoot(scene, ImportSpec.of(rule.params)));
					imports.add(source);
				});
				sheet.walkDecls((decl) => {
					values.add(decl.value);
					if (!/^compose(?:s|-with)$/i.test(decl.prop)) return;
					const source = composesSource(decl.value);
					if (source !== null) imports.add(source);
				});
				await checkValues(values, cssFile, from);
				for (const ref of imports) {
					for (const file of await checkStyleRef(ref, cssFile, from, 'sheet')) {
						if (sheetFiles.has(file)) continue;
						sheetFiles.add(file);
						const next = styleFrom(file, scene);
						if (next !== null) await audit(file, await readFile(file, 'utf8'), next);
					}
				}
			};
			await audit(fileOf(root.source?.input.file ?? origin), root.source?.input.css ?? '', start);

			// Vite 가 끌어넣은 파일은 모두 위에서 판정한 것이어야 한다
			const traced = (file: string): void => {
				const real = realOrNull(fileOf(file));
				if (real !== null && o.sources.has(real)) linkStyle(originReal, real);
				if (real !== null && sheetFiles.has(real)) return;
				const result = real === null ? new ImportOutsideSceneRoot(scene, ImportSpec.of(file)) : judgeUntraced(real, file, scene);
				if (refused(result)) stopBuild(result);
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
			root.walkAtRules(/^import$/i, (rule) => stopBuild(new ImportOutsideSceneRoot(scene, ImportSpec.of(rule.params))));
			// @import가 풀린 뒤 한 장면이 소유한 스타일에만 건다. 공용 파일과 패키지의 독립 진입점은 소유 장면이 없다.
			if (start.kind === 'scene' && scene.text !== '') scopeSceneLayers(root, scene);
		}
	};

	// Vite 가 한도를 묻는 자산만 이 설정을 거친다. ?inline 은 한도를 건너뛰므로 앞에서 별도로 판정한다.
	const inlineLimit: InlineLimit = (file) => {
		const real = realOrNull(file);
		return real !== null && !refused(judgeUntraced(real, file, SceneName.of(''))) ? undefined : false;
	};

	return { vite, urls, output, postcss, inlineLimit };
}

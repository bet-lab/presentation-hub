import type {
	ApiName,
	Detail,
	DrawingSignatures,
	FsPath,
	GenerationId,
	ImportSpec,
	Manifest,
	PackageName,
	SceneName,
	SourcePath,
	ThemeName
} from './generation.values.ts';
import type { SceneCssProblem } from './scene-css.model.ts';

// ---------- 다 만든 세대 ----------

export class Generation {
	declare private readonly nominal: void;
	constructor(
		readonly id: GenerationId,
		readonly dir: FsPath,
		readonly manifest: Manifest
	) {}
}

export class Built {
	declare private readonly nominal: void;
	constructor(readonly generation: Generation, readonly drawing?: DrawingSignatures) {}
}

// ---------- 거절. 경우마다 클래스다 ----------

/** 실제 경로가 장면 뿌리 밖이다 */
export class ImportOutsideSceneRoot {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly importPath: ImportSpec
	) {}
}

/** 허브 내부 모듈을 부른다 */
export class HubInternalImport {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly importPath: ImportSpec
	) {}
}

/** 금지한 시계·난수 API 를 쓴다 */
export class ForbiddenApi {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly file: SourcePath,
		readonly api: ApiName
	) {}
}

/** 내용 package.json 이 허브의 것(svelte, scene-kit)을 적었다 */
export class ContentDeclaresHubPackage {
	declare private readonly nominal: void;
	constructor(readonly packageName: PackageName) {}
}

/** scene.ts 의 id 가 폴더 이름과 다르다 */
export class SceneIdMismatch {
	declare private readonly nominal: void;
	constructor(readonly scene: SceneName) {}
}

/** scene.ts 를 평가하지 못했거나, 평가해 얻은 선언의 꼴이 틀렸다 */
export class SceneDefinitionInvalid {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly detail: Detail
	) {}
}

/** 두 테마 뿌리에 같은 id 가 있다 */
export class DuplicateThemeId {
	declare private readonly nominal: void;
	constructor(readonly theme: ThemeName) {}
}

/** 동적 청크가 불러온 CSS 는 플레이어가 장면 교체 때 걷어낼 수 없다. */
export class AsyncCss {
	declare private readonly nominal: void;
	constructor(readonly scene: SceneName) {}
}

/** 감시하는 테마 뿌리에서 벗어나거나 대상을 확인할 수 없는 링크다. */
export class ThemeOutsideRoot {
	declare private readonly nominal: void;
	constructor(readonly theme: ThemeName) {}
}

export class InstallFailed {
	declare private readonly nominal: void;
	constructor(readonly detail: Detail) {}
}

export class MachineFailure {
	declare private readonly nominal: void;
	constructor(readonly detail: Detail) {}
}

export class InstallNetworkFailure extends MachineFailure {
	declare private readonly network: void;
}

export class SceneMetaTimeout extends MachineFailure {
	declare private readonly timeout: void;
}

export class SceneMetaProcessFailure extends MachineFailure {
	declare private readonly process: void;
}

export class CompileFailed {
	declare private readonly nominal: void;
	constructor(readonly detail: Detail, readonly scene?: SceneName) {}
}

/** 장면 목록이 거절됐다(겹친 id 등) */
export class CatalogInvalid {
	declare private readonly nominal: void;
	constructor(readonly detail: Detail, readonly scene?: SceneName) {}
}

export type Rejection =
	| ImportOutsideSceneRoot
	| HubInternalImport
	| ForbiddenApi
	| ContentDeclaresHubPackage
	| SceneIdMismatch
	| SceneDefinitionInvalid
	| DuplicateThemeId
	| ThemeOutsideRoot
	| AsyncCss
	| InstallFailed
	| MachineFailure
	| CompileFailed
	| CatalogInvalid
	| SceneCssProblem;

/** 거절을 모두 담는다. 하나만 고치고 다시 돌리는 일을 줄인다. */
export class BuildRejected {
	declare private readonly nominal: void;
	constructor(readonly rejections: readonly Rejection[]) {}
}

export type BuildOutcome = Built | BuildRejected;

// ---------- import 해석 ----------

/**
 * 허브의 자리. 허브 패키지(svelte, scene-kit)는 root 에서 풀고, src 안은 허브 내부다.
 * install 과 sceneKit 은 허브 패키지가 풀려 닿아도 되는 실제 경로다(허브의 node_modules, scene-kit 폴더).
 */
export class HubPlaces {
	declare private readonly nominal: void;
	constructor(
		readonly root: FsPath,
		readonly src: FsPath,
		readonly install: FsPath,
		readonly sceneKit: FsPath
	) {}
}

/**
 * import 를 적은 장면 파일이 속한 곳. packageDir 는 그 장면 뿌리의 의존성을 푸는 패키지 폴더이고,
 * install 은 그 의존성이 풀려 닿아도 되는 실제 경로(그 패키지의 node_modules)다. declared 는 그 package.json 에 적은 패키지다.
 */
export class SceneImporter {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly sceneRoot: FsPath,
		readonly packageDir: FsPath,
		readonly install: FsPath,
		readonly declared: readonly PackageName[]
	) {}
}

/** 내용 뿌리의 설치 안에 있는 패키지 파일. scene 은 그 파일까지 import 를 따라 온 장면이다 */
export class PackageImporter {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly install: FsPath
	) {}
}

/** 맨 이름을 이 패키지 폴더에서 푼다 */
export class ResolveFrom {
	declare private readonly nominal: void;
	constructor(readonly dir: FsPath) {}
}

/** 상대·절대 경로는 보통대로 푼 뒤 실제 경로를 본다 */
export class ResolveAsPath {
	declare private readonly nominal: void;
}

export class Accepted {
	declare private readonly nominal: void;
}

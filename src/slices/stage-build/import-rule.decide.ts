// 장면의 import 해석 규칙 넷(설계 7.2절). 적힌 이름으로 어디서 풀지 정하고, 풀린 실제 경로를 판정한다.
// JS 의 import 와 CSS 의 @import·url()·composes 가 같은 함수를 지난다. 장면 파일의 상대 경로는 judgeTarget,
// 맨 이름은 routeImport 와 judgePackageTarget, 내용 패키지 안의 것은 judgeDependencyTarget 이다.
import {
	Accepted,
	HubInternalImport,
	ImportOutsideSceneRoot,
	ResolveAsPath,
	ResolveFrom,
	type HubPlaces,
	type PackageImporter,
	type SceneImporter
} from './build.model.ts';
import { ApiName, type FsPath, type ImportSpec, type SceneName } from './generation.values.ts';

/**
 * 장면이 부를 수 없는 허브 패키지의 모듈. svelte/motion(tweened, spring)은 장면이 직접 도는 시계이고,
 * svelte/transition·svelte/animate 의 움직임은 element.animate() 가 만든 Animation 이라 엔진이 기준 시각에 맞추지 못한다.
 */
const FORBIDDEN_MODULES = ['svelte/motion', 'svelte/transition', 'svelte/animate'];

/** 적힌 이름이 금지한 모듈이면 그 이름. 이름 전체가 같아야 한다 */
export function forbiddenModule(spec: ImportSpec): ApiName | null {
	return FORBIDDEN_MODULES.includes(spec.text) ? ApiName.of(spec.text) : null;
}

/** 풀기 전에 적힌 이름만 본다 */
export function routeImport(
	spec: ImportSpec,
	importer: SceneImporter,
	hub: HubPlaces
): ResolveFrom | ResolveAsPath | HubInternalImport | ImportOutsideSceneRoot {
	// 허브 내부 모듈은 부를 수 없다. 내부 경로에 기대면 허브를 고칠 때마다 장면이 깨진다
	if (spec.isHubInternalName()) return new HubInternalImport(importer.scene, spec);
	// 바깥 주소는 장면 뿌리 밖이다
	if (spec.isUrl()) return new ImportOutsideSceneRoot(importer.scene, spec);
	if (spec.isBare()) {
		// 패키지 이름 뒤의 . 이나 .. 마디는 그 패키지 밖의 파일로 풀릴 수 있다
		if (spec.hasDotSegments()) return new ImportOutsideSceneRoot(importer.scene, spec);
		// svelte 와 scene-kit 은 허브의 것 하나다
		if (spec.isHubPackage()) return new ResolveFrom(hub.root);
		// 그 밖의 패키지는 장면이 속한 뿌리의 package.json 에 적은 의존성이다. 설치 폴더에 있다는 것만으로는 받지 않는다
		if (!spec.isDeclaredIn(importer.declared)) return new ImportOutsideSceneRoot(importer.scene, spec);
		return new ResolveFrom(importer.packageDir);
	}
	return new ResolveAsPath();
}

/**
 * 상대·절대 경로가 풀린 실제 경로. 그 장면 뿌리 안이어야 한다.
 * 뿌리 안이어도 . 으로 시작하는 폴더나 node_modules 아래는 받지 않는다. 세대 id 와 금지 API 검사가 보지 않는 자리라서,
 * 받으면 검사하지 않은 코드가 묶이고 고쳐도 앞 세대가 그대로 쓰인다.
 */
export function judgeTarget(
	target: FsPath,
	spec: ImportSpec,
	importer: SceneImporter,
	hub: HubPlaces
): Accepted | ImportOutsideSceneRoot | HubInternalImport {
	if (target.isInside(importer.sceneRoot)) {
		return target.isSkippedBelow(importer.sceneRoot) ? new ImportOutsideSceneRoot(importer.scene, spec) : new Accepted();
	}
	if (target.isInside(hub.src)) return new HubInternalImport(importer.scene, spec);
	return new ImportOutsideSceneRoot(importer.scene, spec);
}

/**
 * 맨 이름이 풀린 실제 경로. Node 의 해석은 부모 폴더의 node_modules 로 올라가고 link: 의존성은 아무 데나 가리킬 수 있어,
 * 적힌 이름만으로는 그 장면 뿌리의 의존성인지 알 수 없다(설계 7.2절 규칙 2).
 * 허브 패키지는 허브의 설치나 scene-kit 폴더 안, 그 밖의 패키지는 그 장면 뿌리의 설치 안이어야 한다.
 */
export function judgePackageTarget(
	target: FsPath,
	spec: ImportSpec,
	importer: SceneImporter,
	hub: HubPlaces
): Accepted | ImportOutsideSceneRoot | HubInternalImport {
	const places = spec.isHubPackage() ? [hub.install, hub.sceneKit] : [importer.install];
	if (places.some((place) => target.isInside(place))) return new Accepted();
	if (target.isInside(hub.src)) return new HubInternalImport(importer.scene, spec);
	return new ImportOutsideSceneRoot(importer.scene, spec);
}

/** 내용 패키지 안의 import. 그 패키지의 의존성은 보통대로 풀되, svelte 와 scene-kit 은 장면과 같이 허브의 것 하나로 푼다 */
export function routeDependencyImport(spec: ImportSpec, hub: HubPlaces): ResolveFrom | ResolveAsPath {
	return spec.isBare() && spec.isHubPackage() ? new ResolveFrom(hub.root) : new ResolveAsPath();
}

/**
 * 내용 패키지 안의 import 가 풀린 실제 경로. 패키지의 코드는 그 설치 안에 머문다(설계 7.2절 규칙 4).
 * 밖으로 나가도 되는 것은 허브의 svelte 와 scene-kit 뿐이다.
 */
export function judgeDependencyTarget(
	target: FsPath,
	spec: ImportSpec,
	importer: PackageImporter,
	hub: HubPlaces
): Accepted | ImportOutsideSceneRoot | HubInternalImport {
	if (target.isInside(importer.install)) return new Accepted();
	if (spec.isHubPackage() && (target.isInside(hub.install) || target.isInside(hub.sceneKit))) return new Accepted();
	if (target.isInside(hub.src)) return new HubInternalImport(importer.scene, spec);
	return new ImportOutsideSceneRoot(importer.scene, spec);
}

/**
 * 빌드가 읽었는데 위 판정을 지난 적이 없는 파일(장면이 묶은 모듈이나 세대에 나가는 자산).
 * 받는 것은 허브의 것뿐이다: 허브의 설치(svelte 의 안쪽과 Vite 가 넣는 도움 코드)와 scene-kit 폴더. 허브 판이 덮는다.
 * 장면 뿌리와 내용 설치의 파일도 판정 없이 들어왔으면 받지 않는다. 어떤 길로 들어왔는지 모르면 규칙을 적용할 수 없다.
 */
export function judgeUntracedFile(
	target: FsPath,
	spec: ImportSpec,
	scene: SceneName,
	hub: HubPlaces
): Accepted | ImportOutsideSceneRoot | HubInternalImport {
	if (target.isInside(hub.install) || target.isInside(hub.sceneKit)) return new Accepted();
	if (target.isInside(hub.src)) return new HubInternalImport(scene, spec);
	return new ImportOutsideSceneRoot(scene, spec);
}

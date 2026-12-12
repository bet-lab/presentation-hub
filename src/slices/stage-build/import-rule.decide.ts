// 장면의 import 해석 규칙 넷(설계 7.2절). 적힌 이름으로 어디서 풀지 정하고, 풀린 실제 경로를 판정한다.
import {
	Accepted,
	HubInternalImport,
	ImportOutsideSceneRoot,
	ResolveAsPath,
	ResolveFrom,
	type HubPlaces,
	type SceneImporter
} from './build.model.ts';
import type { FsPath, ImportSpec } from './generation.values.ts';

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
		// svelte 와 scene-kit 은 허브의 것 하나다. 그 밖의 패키지는 장면이 속한 뿌리의 의존성이다
		return new ResolveFrom(spec.isHubPackage() ? hub.root : importer.packageDir);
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

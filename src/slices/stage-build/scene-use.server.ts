/** 라이브와 실험의 세대에서 바뀐 경로를 쓰는 장면을 찾는다. 지운 파일은 라이브의 세대만, 새 파일은 실험의 세대만 안다. */
import type { GenerationsJson } from './generation.wire.ts';
import { sourceSceneOf } from './pinned-scene.values.ts';
import { scenePathKey } from './scene-source.server.ts';

/**
 * 커밋에 묶은 장면은 원래 장면의 이름으로 센다. 처음에 준 세대가 라이브의 것이고 마지막에 준 세대가 실험의 것이다. 어느 세대도 모르는
 * 장면의 파일이면 그 자리가 null이다.
 * settled가 거짓이면 아직 없거나 옛 파일로 지은 세대라 장면을 잘못 가릴 수 있다. 빌드가 실패한 쪽은 기다려도 달라지지 않는다.
 */
export function sceneUse(paths: readonly string[], ...snapshots: readonly (GenerationsJson & { settled: boolean })[]) {
	const manifests = snapshots.flatMap(({ generation }) => generation?.manifest.sceneInputs ? [generation.manifest] : []);
	const known = new Set(manifests.flatMap(({ scenes }) => Object.keys(scenes).map(sourceSceneOf)));
	const inputs = manifests.map(({ sceneInputs }) => new Map(sceneInputs));
	const scenes = paths.map((path) => {
		// macOS는 한글 이름을 Git과 다른 정규화로 돌려줄 수 있다.
		const names = [path, path.normalize('NFC'), path.normalize('NFD')];
		const found = new Set(names.flatMap((name) => inputs.flatMap((index) => index.get(scenePathKey('content', name)) ?? [])).map(sourceSceneOf));
		return found.size || known.has(path.split('/')[1]) ? [...found].sort() : null;
	});
	const settled = snapshots.every(({ generation, lastBuild, settled }) => lastBuild?.ok === false || (generation !== null && settled));
	const id = (snapshot?: GenerationsJson) => snapshot?.generation?.manifest.id ?? '';
	const built = { now: id(snapshots.at(0)), next: id(snapshots.at(-1)) };
	return { failed: snapshots.at(-1)?.lastBuild?.ok === false, settled, built, scenes };
}

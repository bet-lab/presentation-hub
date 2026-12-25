/** 라이브와 실험의 세대에서 바뀐 경로를 쓰는 장면을 찾는다. 지운 파일은 라이브의 세대만, 새 파일은 실험의 세대만 안다. */
import type { GenerationsJson } from './generation.wire.ts';
import { scenePathKey } from './scene-source.server.ts';

/** 마지막에 준 세대가 실험의 것이다. 어느 세대도 모르는 장면의 파일이면 그 자리가 null이다. */
export function sceneUse(paths: readonly string[], ...snapshots: readonly GenerationsJson[]) {
	const manifests = snapshots.flatMap(({ generation }) => generation?.manifest.sceneInputs ? [generation.manifest] : []);
	const known = new Set(manifests.flatMap(({ scenes }) => Object.keys(scenes)));
	const inputs = manifests.map(({ sceneInputs }) => new Map(sceneInputs));
	const scenes = paths.map((path) => {
		// macOS는 한글 이름을 Git과 다른 정규화로 돌려줄 수 있다.
		const names = [path, path.normalize('NFC'), path.normalize('NFD')];
		const found = new Set(names.flatMap((name) => inputs.flatMap((index) => index.get(scenePathKey('content', name)) ?? [])));
		return found.size || known.has(path.split('/')[1]) ? [...found].sort() : null;
	});
	return { failed: snapshots.at(-1)?.lastBuild?.ok === false, scenes };
}

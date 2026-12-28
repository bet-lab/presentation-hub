/** 장면마다, 그것을 그리려면 있어야 하는 다른 장면을 지금 세대에서 읽는다. 쓰지 않는 장면을 가리고 삭제할 때 쓴다. */
import { sceneMetasOf, type GenerationsJson } from './generation.wire.ts';
import { pinOf } from './pinned-scene.values.ts';
import { scenePathKey } from './scene-source.server.ts';

type SceneLinkJson = { id: string; name: string; needs: string[] };

/**
 * paths는 내용 저장소의 장면 폴더에 든 파일이다. 변형은 원본이, 다른 장면의 파일을 불러 쓰는 장면은 그 장면이 있어야 한다. 커밋에 묶은
 * 장면은 그 커밋의 파일로 그리므로 싣지 않는다. 세대가 아직 지금 파일의 것이 아니거나 마지막 빌드가 실패했으면 가릴 수 없어 null이다.
 */
export function sceneLinks(paths: readonly string[], current: GenerationsJson & { settled: boolean }): SceneLinkJson[] | null {
	const { generation, lastBuild, settled } = current;
	const { sceneInputs } = generation?.manifest ?? {};
	if (!sceneInputs || !settled || lastBuild?.ok === false) return null;
	const inputs = new Map(sceneInputs);
	const scenes = new Map(sceneMetasOf(current).scenes.flatMap(({ id, name, variantOf }) =>
		pinOf(id) === null ? [[id, { id, name, needs: new Set(variantOf === null ? [] : [variantOf]) }] as const] : []));
	for (const path of paths) {
		const owner = path.split('/')[1];
		// macOS는 한글 이름을 Git과 다른 정규화로 돌려줄 수 있다.
		for (const name of new Set([path, path.normalize('NFC'), path.normalize('NFD')])) {
			for (const user of inputs.get(scenePathKey('content', name)) ?? []) if (user !== owner) scenes.get(user)?.needs.add(owner);
		}
	}
	return [...scenes.values()].map(({ id, name, needs }) => ({ id, name, needs: [...needs].sort() }));
}

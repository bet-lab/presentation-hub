import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
	GENERATION_ROUTE, isJsonValue, sceneMetasOf, sceneUrls, themeUrls,
	type GenerationsJson, type SceneMetaJson, type ScreenSceneJson, type StageScreenJson
} from './generation.wire.ts';
import { withoutPins } from './pinned-scene.values.ts';
import type { CheckPreview } from './ports.ts';
import type { JsonValue } from './generation.values.ts';

type Preview = { meta: SceneMetaJson; props: JsonValue; error: string | null };

// 변형의 단독 미리보기가 틀려도 원본의 입력으로 비교할 수 있다. 두 쪽에 같은 멈춤점을 건다.
function comparison(meta: SceneMetaJson, previews: Map<string, Preview>, check: CheckPreview): ScreenSceneJson['comparison'] {
	if (meta.variantOf === null) return null;
	const original = previews.get(meta.variantOf);
	if (!original) return { ok: false, reason: `원본 컴포넌트 ${meta.variantOf}가 없습니다.` };
	if (original.error) return { ok: false, reason: `원본 ${meta.variantOf}의 미리보기 오류. ${original.error}` };
	const error = check(meta, original.props, original.meta.beats ?? []);
	return error ? { ok: false, reason: `${meta.id}에 원본 내용을 적용할 수 없다. ${error}` } : { ok: true };
}

/** 허브에 든 기본 장면인지. 장면 id 는 두 장면 뿌리를 통틀어 하나라 허브의 폴더만 보면 된다 */
export const baseSceneIn = (hubRoot: string) => (id: string): boolean => existsSync(join(hubRoot, 'src/scenes', id, 'scene.ts'));

/** 사람이 고르는 장면의 화면. 커밋에 묶은 장면은 그것을 적은 덱만 쓰므로 싣지 않는다 */
export function stageScreen(current: GenerationsJson, check: CheckPreview, base: (id: string) => boolean = () => false): StageScreenJson {
	const generation = current.generation;
	if (generation === null) return { generation: null, lastBuild: current.lastBuild };
	const { id, player, themes } = generation.manifest;
	const scenes = withoutPins(generation.manifest.scenes);
	const url = (path: string): string => `${GENERATION_ROUTE}/${id}/${path}`;
	const previews = new Map<string, Preview>();
	for (const meta of sceneMetasOf(current).scenes) {
		if (!Object.hasOwn(scenes, meta.id)) continue;
		const raw = scenes[meta.id]?.preview;
		const props = isJsonValue(raw) ? raw : null;
		const error = props === null || typeof props !== 'object' || Array.isArray(props)
			? '미리보기 객체가 없다.'
			: check(meta, props, meta.beats ?? []);
		previews.set(meta.id, { meta, props, error });
	}
	const items: ScreenSceneJson[] = [];
	for (const [scene, { meta, props, error }] of previews) {
		const files = scenes[scene];
		if (!files) throw new Error(`세대 목록에 장면 파일이 없다: ${scene}`);
		items.push({
			id: scene, name: meta.name, variantOf: meta.variantOf, base: base(scene), beats: meta.beats, beatDur: meta.beatDur,
			js: url(files.js), css: files.css.map(url), preview: props, previewError: error,
			comparison: comparison(meta, previews, check)
		});
	}
	return {
		generation: {
			id, player: url(player.html), playerFiles: [player.js, ...player.css],
			scenes: items, themes: themeUrls(themes, url)
		},
		lastBuild: current.lastBuild
	};
}

/**
 * 주소와 필드 선언, 넣을 수 있는 미리보기는 모두 같은 빌드에서 읽는다. 덱이 커밋에 묶은 장면을 쓰므로 파일과 선언에는 그 장면도 있고,
 * 넣을 장면을 고르는 미리보기에는 없다. commit 은 그 세대의 장면 코드와 내용이 같은 커밋이다(Generations.withCommit).
 * 세대가 아직 없으면 screen 이 null 이고, 마지막 빌드가 실패했으면 그 결과를 unbuilt 에 싣는다
 */
export function editorScreen(current: GenerationsJson & { commit: string | null }, check: CheckPreview) {
	const { generation } = stageScreen(current, check);
	if (!generation || !current.generation) return { screen: null, unbuilt: current.lastBuild?.ok === false ? current.lastBuild : null };
	const { id, player, scenes, themes } = generation;
	const { manifest } = current.generation;
	const previews = Object.fromEntries(scenes.flatMap(({ id, preview, previewError }) =>
		!previewError && isJsonValue(preview) && preview && typeof preview === 'object' && !Array.isArray(preview)
			? [[id, preview] as const] : []));
	return {
		screen: {
			generation: {
				id, player, themes, sceneMetas: sceneMetasOf(current), scenes: sceneUrls(manifest, manifest.scenes),
				failedPins: manifest.failedPins ?? [], commit: current.commit
			},
			previews
		},
		unbuilt: null
	};
}

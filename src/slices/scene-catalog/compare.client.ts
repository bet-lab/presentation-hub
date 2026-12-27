/** 화면에서만 원본과 변형을 모은다. 세대의 id 순서와 각 장면의 단독 입력은 그대로 둔다. */
import type { ScreenSceneJson } from './catalog.wire.ts';

/** 원본이 사라지면 그 변형들도 선택할 수 있게 같은 묶음에 남긴다. */
export function sceneFamilies(scenes: readonly ScreenSceneJson[]) {
	const groups = new Map<string, ScreenSceneJson[]>();
	for (const scene of scenes) {
		const id = scene.variantOf ?? scene.id;
		const family = groups.get(id) ?? [];
		if (scene.variantOf === null) family.unshift(scene);
		else family.push(scene);
		groups.set(id, family);
	}
	return groups;
}

/** 카드를 처음 열었을 때 무대에 실제로 나타나는 재생 단추와 맞춘다. 비교 중인 변형은 원본의 진행도를 쓴다. */
export function playableIds(scenes: readonly ScreenSceneJson[]): ReadonlySet<string> {
	return new Set(scenes.filter((scene) => {
		const { first } = previewScenes(scenes, scene, false);
		return first.previewError === null && first.beats?.length;
	}).map((scene) => scene.id));
}

/**
 * 단독이면 자기 입력을 쓰고, 비교는 서버가 양쪽 칸을 검사한 원본의 입력만 쓴다.
 * 비교가 거절되면 고른 변형만 자기 입력으로 보이고 그 까닭을 함께 표시한다.
 */
export function previewScenes(scenes: readonly ScreenSceneJson[], scene: ScreenSceneJson, solo: boolean) {
	if (scene.variantOf === null) return { first: scene, second: null, notice: null };
	const original = scenes.find((item) => item.id === scene.variantOf) ?? null;
	if (!scene.comparison?.ok || !original || original.previewError !== null) {
		const notice = scene.comparison?.ok === false
			? scene.comparison.reason
			: original?.previewError ?? '비교할 원본 미리보기가 없습니다.';
		return { first: scene, second: null, notice };
	}
	if (solo) return { first: scene, second: null, notice: null };
	const { preview, beats, beatDur, previewError } = original;
	return { first: original, second: { ...scene, preview, beats, beatDur, previewError }, notice: null };
}

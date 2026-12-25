// 모습이 적은 장면을 지금 세대의 어느 장면으로 그릴지 정한다. 화면과 서버가 이 함수 하나를 쓴다.

/** 구간이나 버전이 적은 장면. at 은 쓰지 않는 버전만 갖고, 그 모습을 남길 때의 장면 코드가 있던 커밋이다 */
export type LookSceneJson = { scene: string; at?: string };

/** 장면을 찾을 세대. scenes 의 열쇠는 장면 이름이고(커밋에 묶은 이름을 포함한다), failedPins 는 묶었지만 짓지 못한 장면이다 */
export type DrawnFromJson = { scenes: Record<string, unknown>; failedPins: readonly { name: string }[] };

/**
 * 그리는 장면의 이름. 그릴 수 없으면 null 이다.
 * at 이 없거나 이미 커밋에 묶은 이름이면 적힌 그대로다. at 이 있는데 그 커밋의 장면이 세대에 없으면 그때와 지금의 코드가 같다는
 * 뜻이라 지금 장면으로 그린다(코드가 다르면 세대가 `<장면>@<커밋>` 으로 싣거나 failedPins 에 남긴다)
 */
export function drawnScene({ scene, at }: LookSceneJson, { scenes, failedPins }: DrawnFromJson): string | null {
	if (at === undefined || scene.includes('@')) return scene;
	const pinned = `${scene}@${at}`;
	if (Object.hasOwn(scenes, pinned)) return pinned;
	if (failedPins.some(({ name }) => name === pinned)) return null;
	return Object.hasOwn(scenes, scene) ? scene : null;
}

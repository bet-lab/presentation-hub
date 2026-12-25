// 커밋에 묶은 장면의 이름. `<장면>@<커밋 40자>` 는 그 커밋에 있던 장면 코드로 그린다는 뜻이다.

const PINNED = /^([a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?)@([0-9a-f]{40})$/;

/** 커밋에 묶은 이름이면 원래 장면과 커밋, 아니면 null */
export function pinOf(name: string): { scene: string; commit: string } | null {
	const [, scene, commit] = PINNED.exec(name) ?? [];
	return scene !== undefined && commit !== undefined ? { scene, commit } : null;
}

/** 묶은 이름이면 원래 장면의 이름, 아니면 그대로. 장면을 어디서 쓰는지 세는 곳과 고칠 장면을 찾는 곳이 쓴다 */
export const sourceSceneOf = (name: string): string => pinOf(name)?.scene ?? name;

/** 사람이 고르는 장면만 남긴다. 묶은 장면은 그것을 적은 덱만 쓴다 */
export const withoutPins = <T>(scenes: Record<string, T>): Record<string, T> =>
	Object.fromEntries(Object.entries(scenes).filter(([id]) => pinOf(id) === null));

/**
 * 빌더에 넘기는 목록. repository 는 그 커밋들을 가진 저장소에 있는 내용 폴더다. 후보는 .git 이 없는 사본에서 지으므로 원래 폴더를 준다.
 * written 은 늘 짓고, kept 는 그때와 코드가 달라진 것만 짓는다
 */
export type PinsJson = { repository: string; written: string[]; kept: string[] };

/** 지금 허브에서 짓지 못한 묶은 장면과 그 까닭. against 는 함께 실을 수 없어 뺀 까닭이 다른 묶은 장면뿐일 때 그 이름이다 */
export type FailedPinJson = { name: string; message: string; against?: string };

/** 이미 지은 세대의 열쇠(ManifestJson.pins)에서 되살린 목록. 덱이 그 뒤 바뀌었어도 같은 세대를 다시 짓게 한다 */
export function pinsOfKeys(repository: string, keys: readonly string[]): PinsJson {
	const parts = keys.map((key) => key.split(':'));
	const names = (kept: boolean) => parts.filter((marks) => marks.includes('at') === kept).map(([name]) => name);
	return { repository, written: names(false), kept: names(true) };
}

// 커밋에 묶은 장면의 이름과, 덱과 라이브러리가 그 이름을 적은 자리를 읽는다.
// `<장면>@<커밋 40자>` 는 그 커밋에 있던 장면 코드로 그린다는 뜻이다. 쓰지 않는 버전은 장면 이름 곁에 at 으로 커밋만 적어 둔다.
import * as v from 'valibot';

const SCENE = String.raw`[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?`;
const PLAIN = new RegExp(`^${SCENE}$`);
const PINNED = new RegExp(`^(${SCENE})@([0-9a-f]{40})$`);
const COMMIT = /^[0-9a-f]{40}$/;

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

/** 묶은 이름을 적은 자리 하나. written 이 거짓이면 장면 이름과 at 을 따로 적은 것이다. path 는 파일 안의 JSON 포인터다 */
export type PinUseJson = { name: string; written: boolean; path: string };

/**
 * 빌더에 넘기는 목록. repository 는 그 커밋들을 가진 저장소에 있는 내용 폴더다. 후보는 .git 이 없는 사본에서 지으므로 원래 폴더를 준다.
 * written 은 늘 짓고, kept 는 그때와 코드가 달라진 것만 짓는다
 */
export type PinsJson = { repository: string; written: string[]; kept: string[] };

/** 이미 지은 세대의 열쇠(ManifestJson.pins)에서 되살린 목록. 덱이 그 뒤 바뀌었어도 같은 세대를 다시 짓게 한다 */
export function pinsOfKeys(repository: string, keys: readonly string[]): PinsJson {
	const parts = keys.map((key) => key.split(':'));
	const names = (kept: boolean) => parts.filter((marks) => marks.includes('at') === kept).map(([name]) => name);
	return { repository, written: names(false), kept: names(true) };
}

/** 지금 허브에서 짓지 못한 묶은 장면과 그 까닭 */
export type FailedPinJson = { name: string; message: string };

export const FailedPinsShape = v.array(v.object({ name: v.string(), message: v.string() }));
export const PinsShape = v.object({
	repository: v.pipe(v.string(), v.regex(/^(?:[A-Za-z]:)?[/\\]/)), written: v.array(v.string()), kept: v.array(v.string())
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** 객체 하나가 적은 장면. 모르는 꼴은 덱을 읽는 쪽이 알리므로 여기서는 건너뛴다 */
function useOf(value: unknown, path: string): PinUseJson[] {
	if (!isRecord(value) || typeof value.scene !== 'string') return [];
	const { scene, at } = value;
	if (pinOf(scene)) return [{ name: scene, written: true, path: `${path}/scene` }];
	if (typeof at !== 'string' || !PLAIN.test(scene) || !COMMIT.test(at)) return [];
	return [{ name: `${scene}@${at}`, written: false, path: `${path}/at` }];
}

/** 덱 하나의 구간과 버전이 적은 묶은 장면. 장면에 넘기는 값(props)은 보지 않는다 */
export function deckPins(deck: unknown): PinUseJson[] {
	if (!isRecord(deck) || !Array.isArray(deck.segments)) return [];
	return deck.segments.flatMap((segment: unknown, i) => {
		const path = `/segments/${i}`;
		const takes: unknown[] = isRecord(segment) && Array.isArray(segment.takes) ? segment.takes : [];
		return [...useOf(segment, path), ...takes.flatMap((take, n) => useOf(take, `${path}/takes/${n}`))];
	});
}

/** 라이브러리 파일이 적은 묶은 장면. 항목마다 꼴이 달라 어느 깊이든 본다 */
export function libraryPins(value: unknown, path = ''): PinUseJson[] {
	if (Array.isArray(value)) return value.flatMap((item: unknown, i) => libraryPins(item, `${path}/${i}`));
	if (!isRecord(value)) return [];
	return [...useOf(value, path), ...Object.entries(value).flatMap(([key, item]) =>
		libraryPins(item, `${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`))];
}

/** 겹친 이름을 하나로 모은다. 한 곳이라도 묶은 이름으로 적었으면 코드가 같아도 그 이름으로 찾으므로 늘 짓는다 */
export function pinsOf(repository: string, uses: readonly PinUseJson[]): PinsJson {
	const written = new Set(uses.filter((use) => use.written).map((use) => use.name));
	const kept = new Set(uses.filter((use) => !written.has(use.name)).map((use) => use.name));
	return { repository, written: [...written].sort(), kept: [...kept].sort() };
}

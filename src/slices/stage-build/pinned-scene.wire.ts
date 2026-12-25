// 덱과 라이브러리가 커밋에 묶은 장면을 적은 자리를 읽는다. 쓰지 않는 버전은 묶은 이름 대신 장면 이름 곁에 at 으로 커밋만 적어 두기도 한다.
import { pinOf, type PinsJson } from './pinned-scene.values.ts';

/** 묶은 이름을 적은 자리 하나. written 이 거짓이면 장면 이름과 at 을 따로 적은 것이다. path 는 파일 안의 JSON 포인터다 */
export type PinUseJson = { name: string; written: boolean; path: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** 객체 하나가 적은 장면. 모르는 꼴은 덱을 읽는 쪽이 알리므로 여기서는 건너뛴다 */
function useOf(value: unknown, path: string): PinUseJson[] {
	if (!isRecord(value) || typeof value.scene !== 'string') return [];
	const { scene, at } = value;
	if (pinOf(scene)) return [{ name: scene, written: true, path: `${path}/scene` }];
	const name = typeof at === 'string' ? `${scene}@${at}` : '';
	return pinOf(name) ? [{ name, written: false, path: `${path}/at` }] : [];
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

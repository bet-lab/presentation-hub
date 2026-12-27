/**
 * 장면 찾기. 빈칸으로 나눈 낱말이 이름, id, 쓰는 덱의 제목, 미리보기에 든 글에 모두 있으면 맞는다. 낱말의 차례와 대소문자, 자모로 풀린
 * 한글은 가리지 않는다. 범위는 장면 전체, 재생 가능, 허브에 든 기본 장면, 덱 하나가 쓰는 장면이다.
 */
import type { ScreenSceneJson } from './catalog.wire.ts';
import type { DeckChoice } from './deck-choices.wire.ts';

type Searched = Pick<ScreenSceneJson, 'id' | 'name' | 'base' | 'preview'>;
type Users = readonly Pick<DeckChoice, 'id' | 'name' | 'scenes'>[];

const plain = (text: string) => text.normalize('NFC').toLowerCase();

/** 미리보기 값에 든 글. 파일을 가리키는 참조는 사람이 읽는 글이 아니다 */
function words(value: unknown): string[] {
	if (typeof value === 'string') return value.startsWith('media:') ? [] : [value];
	return typeof value === 'object' && value !== null ? Object.values(value).flatMap(words) : [];
}

/** 범위를 담는 보기 상태(주소의 ? 뒤)의 이름 */
export const SCOPE_VIEW = 'from';
export const BASE_SCOPE = 'base';
export const PLAYABLE_SCOPE = 'playable';
export const deckScope = (id: string): string => `deck-${id}`;

/** 주소의 범위. 모르는 값이거나 아직 덱을 받지 못했으면 전체('')다 */
export function chosenScope(wanted: string | null, decks: Users): string {
	return wanted === BASE_SCOPE || wanted === PLAYABLE_SCOPE || decks.some(({ id }) => deckScope(id) === wanted) ? wanted ?? '' : '';
}

/** 범위 안에서 찾는 글에 맞는 장면. 이름이나 id 가 맞은 장면이 먼저 오고, 그 안의 차례는 그대로다 */
export function findScenes<T extends Searched>(scenes: readonly T[], o: { query: string; scope: string; decks: Users; playable: ReadonlySet<string> }): T[] {
	const wanted = plain(o.query).split(/\s+/).filter(Boolean);
	const has = (text: string) => wanted.every((word) => text.includes(word));
	const named: T[] = [];
	const others: T[] = [];
	for (const scene of scenes) {
		const users = o.decks.filter((deck) => deck.scenes.includes(scene.id));
		if (o.scope === BASE_SCOPE && !scene.base) continue;
		if (o.scope === PLAYABLE_SCOPE && !o.playable.has(scene.id)) continue;
		if (o.scope.startsWith('deck-') && !users.some(({ id }) => deckScope(id) === o.scope)) continue;
		const title = plain(`${scene.name} ${scene.id}`);
		if (has(title)) named.push(scene);
		else if (has(plain([title, ...users.map(({ name }) => name), ...words(scene.preview)].join(' ')))) others.push(scene);
	}
	return [...named, ...others];
}

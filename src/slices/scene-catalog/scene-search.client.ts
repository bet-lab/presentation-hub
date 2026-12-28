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
export const USED_SCOPE = 'used';
export const UNUSED_SCOPE = 'unused';
export const BASE_SCOPE = 'base';
export const PLAYABLE_SCOPE = 'playable';
export const deckScope = (id: string): string => `deck-${id}`;

/** 주소의 범위. 모르는 값이거나 아직 덱을 받지 못했으면 전체('')다 */
export function chosenScope(wanted: string | null, decks: Users): string {
	return wanted === USED_SCOPE || wanted === UNUSED_SCOPE || wanted === BASE_SCOPE || wanted === PLAYABLE_SCOPE || decks.some(({ id }) => deckScope(id) === wanted) ? wanted ?? '' : '';
}

/** 덱과 미리보기는 글자를 누를 때마다 훑지 않고 목록이 바뀔 때 색인한다. */
export function indexScenes<T extends Searched>(scenes: readonly T[], decks: Users) {
	const usage = new Map<string, Users[number][]>();
	for (const deck of decks) {
		for (const id of new Set(deck.scenes)) {
			const list = usage.get(id) ?? [];
			list.push(deck);
			usage.set(id, list);
		}
	}
	const entries = scenes.map((scene) => {
		const users = usage.get(scene.id) ?? [];
		const title = plain(`${scene.name} ${scene.id}`);
		const text = plain([title, ...users.map(({ name }) => name), ...words(scene.preview)].join(' '));
		return { scene, title, text, users };
	});
	return { entries, usage };
}

/** 이름이나 id가 맞은 장면이 먼저 오고, 그 안의 차례는 그대로다. */
export function findScenes<T extends Searched>(index: ReturnType<typeof indexScenes<T>>, o: { query: string; scope: string; playable: ReadonlySet<string> }): T[] {
	const wanted = plain(o.query).split(/\s+/).filter(Boolean);
	const has = (text: string) => wanted.every((word) => text.includes(word));
	const named: T[] = [];
	const others: T[] = [];
	for (const { scene, title, text, users } of index.entries) {
		if (o.scope === BASE_SCOPE && !scene.base) continue;
		if (o.scope === PLAYABLE_SCOPE && !o.playable.has(scene.id)) continue;
		if (o.scope === USED_SCOPE && !users.length) continue;
		if (o.scope === UNUSED_SCOPE && users.length) continue;
		if (o.scope.startsWith('deck-') && !users.some(({ id }) => deckScope(id) === o.scope)) continue;
		if (has(title)) named.push(scene);
		else if (has(text)) others.push(scene);
	}
	return [...named, ...others];
}

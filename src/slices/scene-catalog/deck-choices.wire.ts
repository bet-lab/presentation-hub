// 경계. 덱 목록(/decks.json)에서 고르기 칸이 쓰는 것만 읽고, 고른 덱의 편집기로 장면을 넘기는 주소를 짓는다.
import * as v from 'valibot';
import { ratioOf, type Ratio } from './preview-look.values.ts';

/** 고를 덱 하나. name 은 제목이고, 비었으면 id, 다른 덱과 겹치면 id 를 함께 적는다. scenes 는 그 덱이 쓰는 장면의 id 다 */
export type DeckChoice = { id: string; name: string; scenes: string[]; theme: string; ratio: Ratio };

/** 넣을 덱을 담는 보기 상태(주소의 ? 뒤)의 이름 */
export const DECK_VIEW = 'deck';

/** 덱 목록 JSON 의 주소와, 덱 하나의 편집기 주소. 라우트가 보고 있는 작업 공간의 것을 넘긴다 */
export type DeckPages = { list: string; edit: (id: string) => string };

const list = v.object({ decks: v.array(v.object({
	id: v.pipe(v.string(), v.nonEmpty()), title: v.string(), scenes: v.array(v.string()), theme: v.string(), canvas: v.object({ w: v.number(), h: v.number() })
})) });

export function readDeckChoices(raw: unknown): DeckChoice[] {
	const { decks } = v.parse(list, raw);
	const seen = new Map<string, number>();
	for (const { title } of decks) seen.set(title.trim(), (seen.get(title.trim()) ?? 0) + 1);
	return decks.map(({ id, title, scenes, theme, canvas }) => {
		const name = title.trim();
		return { id, scenes, theme, ratio: ratioOf(canvas), name: !name ? id : (seen.get(name) ?? 0) > 1 ? `${name} (${id})` : name };
	});
}

/** 주소의 덱. 고르지 않았으면 덱이 하나뿐일 때만 그 덱이다 */
export const chosenDeck = <T extends Pick<DeckChoice, 'id'>>(decks: readonly T[], wanted: string | null): T | undefined =>
	decks.find(({ id }) => id === wanted) ?? (decks.length === 1 ? decks[0] : undefined);

/** edit 는 그 덱의 편집기 주소다. 편집기는 넣을 장면을 물음 scene 으로 받는다 */
export const insertAddress = (edit: string, scene: string): string => `${edit}?scene=${encodeURIComponent(scene)}`;

// 덱 목록 화면의 보기 상태와 거르기. 보기 상태(꼴, 거르개 글)의 정본은 주소의 ? 뒤다.
import type { DeckListJson } from '../../../slices/deck-catalog/index.ts';

export type DeckListView = 'table' | 'grid';

/** 주소에 ?view= 가 없을 때의 꼴 */
export const DEFAULT_VIEW: DeckListView = 'table';

export const viewOf = (url: URL): DeckListView => {
	const view = url.searchParams.get('view');
	return view === 'table' || view === 'grid' ? view : DEFAULT_VIEW;
};

export const queryOf = (url: URL): string => url.searchParams.get('q') ?? '';

/** 정지 자리의 썸네일 주소. stop 은 0부터 센 정지 자리 번호다 */
export const thumbOf = (deck: string, stop: number): string => `/thumbs/${deck}/${stop}.png`;

export const canvasText = (canvas: { w: number; h: number }): string => `${canvas.w}×${canvas.h}`;

/** 제목과 id 로 거른다. 읽지 못한 덱은 제목이 없어 id 로만 거른다 */
export function filterDecks(list: DeckListJson, query: string): DeckListJson {
	const needle = query.trim().toLowerCase();
	if (needle === '') return list;
	const hit = (text: string): boolean => text.toLowerCase().includes(needle);
	return {
		decks: list.decks.filter((deck) => hit(deck.title) || hit(deck.id)),
		unreadable: list.unreadable.filter((deck) => hit(deck.id))
	};
}

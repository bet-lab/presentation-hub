// 허브의 발표·카드·캡처와 PDF가 같은 세대의 장면 칸을 보고 같은 파생본을 고른다.
import { openDeck } from './decks.server.ts';
import { openedDeckMediaUses, presenterDeck } from '../slices/deck-catalog/index.server.ts';
import type { MediaShelf } from '../slices/media/index.server.ts';
import type { SceneMetaListJson } from '../slices/stage-build/index.server.ts';

export async function openDeckWithMedia(o: { contentRoot: string; id: string; scenes: SceneMetaListJson }, shelf: MediaShelf) {
	const opened = await openDeck({ contentRoot: o.contentRoot, id: o.id, scenes: o.scenes });
	const uses = openedDeckMediaUses(opened, o.scenes);
	const derived = await shelf.derived({ contentRoot: o.contentRoot, uses });
	return { opened, uses, derived };
}

/** 서버와 굽기 자식이 동일한 덱에서 노트와 매체 사용처를 함께 얻는다. */
export async function openBakeDeck(input: { contentRoot: string; id: string; scenes: SceneMetaListJson }) {
	const opened = await openDeck(input);
	return { opened, presenter: presenterDeck(opened), uses: openedDeckMediaUses(opened, input.scenes) };
}

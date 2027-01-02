// 허브의 발표·카드·캡처와 PDF가 같은 세대의 장면 칸을 보고 같은 파생본을 고른다.
import { openDeck, openDeckSource, openInspectionDeck } from './decks.server.ts';
import { missingSlides, openedDeckMediaUses, presenterDeck } from '../slices/deck-catalog/index.server.ts';
import type { MediaShelf } from '../slices/media/index.server.ts';
import type { SceneMetaListJson } from '../slices/stage-build/index.server.ts';

/** text를 주면 덱 파일 대신 그 글을 연다. originals에 든 매체는 파생본이 있어도 원본으로 그린다. */
type OpenInput = { contentRoot: string; id: string; scenes: SceneMetaListJson; text?: string; originals?: readonly string[] };
type MediaUses = ReturnType<typeof openedDeckMediaUses>;
const derivable = (uses: MediaUses, originals: readonly string[] = []) =>
	uses.filter(({ ref }) => !originals.includes(ref.slice('media:'.length)));

export async function openDeckWithMedia(o: OpenInput, shelf: MediaShelf, open = openDeck) {
	const opened = await open(o);
	const uses = openedDeckMediaUses(opened, o.scenes);
	const derived = await shelf.derived({ contentRoot: o.contentRoot, uses: derivable(uses, o.originals) });
	return { opened, uses, derived };
}

export const openInspectionWithMedia = (o: OpenInput, shelf: MediaShelf) => openDeckWithMedia(o, shelf, openInspectionDeck);

/** PDF를 찍는 바로 그 덱에서 창에 알릴 누락을 찾는다. */
export async function openPdfDeck(input: OpenInput, shelf: MediaShelf) {
	const result = await openDeckWithMedia(input, shelf);
	return { ...result, missing: missingSlides(result.opened) };
}

/** 서버와 굽기 자식이 동일한 덱에서 노트와 매체 사용처를 함께 얻는다. uses는 파생본을 고를 매체이고 held는 덱이 쓰는 모든 매체다. */
export async function openBakeDeck(input: OpenInput) {
	const source = await openDeckSource(input);
	const held = openedDeckMediaUses(source.opened, input.scenes);
	return { ...source, presenter: presenterDeck(source.opened), uses: derivable(held, input.originals), held };
}

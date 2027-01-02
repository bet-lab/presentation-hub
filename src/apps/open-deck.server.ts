// 허브의 발표·카드·캡처와 PDF가 같은 세대의 장면 칸을 보고 같은 파생본을 고른다.
import { forOutput, pdfOutline, runOutput, selectRun, type RunAddress } from '../slices/deck-editing/index.server.ts';
import { openDeckSource, openInspectionDeck, openOriginalSource } from './decks.server.ts';
import { missingSlides, openedDeckMediaUses, presenterDeck } from '../slices/deck-catalog/index.server.ts';
import type { MediaShelf } from '../slices/media/index.server.ts';
import type { SceneMetaListJson } from '../slices/stage-build/index.server.ts';

/** text를 주면 덱 파일 대신 그 글을 연다. originals에 든 매체는 파생본이 있어도 원본으로 그린다. */
type OpenInput = { contentRoot: string; id: string; scenes: SceneMetaListJson; text?: string; originals?: readonly string[]; page?: string; address?: RunAddress };
type MediaUses = ReturnType<typeof openedDeckMediaUses>;
const derivable = (uses: MediaUses, originals: readonly string[] = []) =>
	uses.filter(({ ref }) => !originals.includes(ref.slice('media:'.length)));

async function withMedia(o: OpenInput, shelf: MediaShelf, opened: Awaited<ReturnType<typeof openInspectionDeck>>) {
	const uses = openedDeckMediaUses(opened, o.scenes);
	const derived = await shelf.derived({ contentRoot: o.contentRoot, uses: derivable(uses, o.originals) });
	return { opened, uses, derived };
}

export async function openDeckWithMedia(o: OpenInput, shelf: MediaShelf) {
	const original = await openOriginalSource(o);
	const { source: { opened } } = selectRun(original, runOutput, o);
	return { ...await withMedia(o, shelf, opened), tag: original.tag };
}

export const openInspectionWithMedia = async (o: OpenInput, shelf: MediaShelf) => withMedia(o, shelf, await openInspectionDeck(o));

/** PDF를 찍는 바로 그 덱에서 창에 알릴 누락을 찾는다. */
export async function openPdfDeck(input: OpenInput, shelf: MediaShelf) {
	const original = await openOriginalSource(input);
	// 파일에는 발표 재접속 주소가 필요 없다. 주소 길이로 출력할 순서를 제한하지 않는다.
	const opened = forOutput(original.opened, input.address?.run);
	return {
		...await withMedia(input, shelf, opened), tag: original.tag, missing: missingSlides(opened),
		...pdfOutline(original.opened, opened, input.scenes, input.address?.run)
	};
}

/** 서버와 굽기 자식이 동일한 덱에서 노트와 매체 사용처를 함께 얻는다. uses는 파생본을 고를 매체이고 held는 덱이 쓰는 모든 매체다. */
export async function openBakeDeck(input: OpenInput) {
	return bakeInput(input, await openDeckSource(input));
}

function bakeInput(input: OpenInput, source: Awaited<ReturnType<typeof openDeckSource>>) {
	const held = openedDeckMediaUses(source.opened, input.scenes);
	return { ...source, presenter: presenterDeck(source.opened), uses: derivable(held, input.originals), held };
}

/** 목록이 알리는 입력 판은 전체 덱이다. 두 화면과 카드의 순서는 같은 원문에서 따로 만든다. */
export async function openPresentation(input: OpenInput, ask: boolean) {
	const original = await openOriginalSource(input);
	const { source, choice, address } = selectRun(original, runOutput, input, ask);
	const deck = bakeInput(input, source);
	const all = () => bakeInput(input, { ...original, opened: forOutput(original.opened) });
	return { deck, all, choice, address, tag: original.tag };
}

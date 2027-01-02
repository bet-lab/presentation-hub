// 덱 목록은 장면 메타를 한 번만 읽는다. 읽기·편집·저장 모두 같은 판독기를 쓴다.
import * as catalog from '../slices/deck-catalog/index.server.ts';
import { deckIdIssue, forInspection, forOutput, olderScenes, outputDeck, openedToCheck, openedWithoutTakes, readerFor, slideList } from '../slices/deck-editing/index.server.ts';

type Folder = { contentRoot: string; scenes: catalog.SceneMetaListJson };
const readerWithTakes = (scenes: catalog.SceneMetaListJson) => ({ deckIdIssue, openDeckText: readerFor(scenes) });
/** 덱을 여는 기본. 쓰지 않는 버전의 글·노트·매체와 그 버전의 경고를 뗀다 */
const reader = (scenes: catalog.SceneMetaListJson, project = forOutput) => {
	const open = readerFor(scenes);
	return { deckIdIssue, openDeckText: (file: { id: string; text: string }) => project(openedWithoutTakes(open(file))) };
};

/** 쓰지 않는 버전까지 든 덱. 덱 파일을 고치는 쪽만 쓴다. 편집 화면과 hub deck 명령은 원문을 받아 스스로 읽는다 */
export const openDeckWithTakes = async (o: Folder & { id: string }) => catalog.openDeck(readerWithTakes(o.scenes), o.contentRoot, o.id);
// 제외한 슬라이드의 검사도 쓰지 않는 버전은 열지 않는다.
export const openInspectionDeck = async (o: Folder & { id: string }) =>
	catalog.openDeck(reader(o.scenes, forInspection), o.contentRoot, o.id);
/** 그리거나 밖으로 내보내는 덱. text를 주면 덱 파일 대신 그 글을 연다 */
export const openDeck = async (o: Folder & { id: string; text?: string }) => catalog.openDeck(reader(o.scenes), o.contentRoot, o.id, o.text);
export const openOriginalSource = async (o: Folder & { id: string; text?: string }) =>
	catalog.openDeckSource(reader(o.scenes, opened => opened), o.contentRoot, o.id, o.text);
export const openDeckSource = async (o: Folder & { id: string; text?: string; address?: { run?: string } }) =>
	catalog.openDeckSource(reader(o.scenes, opened => forOutput(opened, o.address?.run)), o.contentRoot, o.id, o.text);
/** 검사하고 그려 볼 덱. 쓰지 않는 버전에서 찾은 잘못도 알리지만 그 버전의 내용은 없다 */
export const openDeckToCheck = async (o: Folder & { id: string }) => forOutput(openedToCheck(await openDeckWithTakes(o)));
export const listDecks = async (o: Folder) => catalog.listDecks(reader(o.scenes), o);
/** 저장할 후보의 덱. 쓰지 않는 버전의 잘못도 어디가 왜 틀렸는지 그대로 알린다 */
export const listDecksToCheck = async (o: Folder) => catalog.listDecks(readerWithTakes(o.scenes), o);
/** 사람이 보는 목록이다. 쓰기 검사처럼 덱만 보는 곳은 고친 때를 찾지 않는 listDecks를 쓴다. checkout 은 내용 폴더가 사본일 때 이력을 읽을 곳이다. */
export const listDecksForScreen = async (o: Folder & { checkout?: string }) => catalog.withEditTimes(o.contentRoot,
	await catalog.listDecks(reader(o.scenes, forInspection), o,
		(deck) => olderScenes(deck, o.scenes, deck.firstPage), outputDeck), o.checkout);
/** 모든 덱의 슬라이드. generation 은 scenes 를 읽은 세대이고, 화면은 그 세대의 그림을 청한다 */
export const listSlides = async (o: Folder & { generation: string | undefined; checkout?: string }) => {
	const decks = await catalog.openDecks(readerWithTakes(o.scenes), o.contentRoot);
	const { edited, since } = await catalog.editTimes(o.contentRoot, decks, o.checkout);
	return slideList({ ...o, decks, times: edited, since });
};
export const lacksDeck = (contentRoot: string, id: string) => catalog.lacksDeck(contentRoot, id, deckIdIssue);
export const deckSourcePaths = (contentRoot: string) => catalog.deckSourcePaths(contentRoot, deckIdIssue);
export const listDeckMedia = (o: { contentRoot: string }) => catalog.listDeckMedia(o, deckIdIssue);

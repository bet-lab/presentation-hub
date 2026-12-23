// 덱 목록은 장면 메타를 한 번만 읽는다. 읽기·편집·저장 모두 같은 판독기를 쓴다.
import * as catalog from '../slices/deck-catalog/index.server.ts';
import { deckIdIssue, readerFor } from '../slices/deck-editing/index.server.ts';

type Folder = { contentRoot: string; scenes: catalog.SceneMetaListJson };
const reader = (scenes: catalog.SceneMetaListJson) => ({ deckIdIssue, openDeckText: readerFor(scenes) });

export const openDeck = async (o: Folder & { id: string }) => catalog.openDeck(reader(o.scenes), o.contentRoot, o.id);
export const listDecks = async (o: Folder) => catalog.listDecks(reader(o.scenes), o);
export const deckSourcePaths = (contentRoot: string) => catalog.deckSourcePaths(contentRoot, deckIdIssue);
export const listDeckMedia = (o: { contentRoot: string }) => catalog.listDeckMedia(o, deckIdIssue);

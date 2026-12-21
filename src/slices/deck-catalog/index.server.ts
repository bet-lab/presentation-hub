// 서버 면. 내용 폴더의 덱을 열고 훑으며, 덱을 안정된 꼴로 쓰고, 한 구간의 props 를 바꾼다. 덱이 가리키는 매체도 모은다.
export { deckIdIssue, readDeckShape, type DeckIssueJson } from './deck.wire.ts';
export { committedDeckHashes, listDeckMedia, openedDeckMedia, openedDeckMediaUses, segmentMediaUses, type DeckMediaListJson } from './media-refs.server.ts';
export { formatDeck, replaceSegmentProps } from './format.wire.ts';
export type { BeatJson, DeckJson, JsonObject, JsonValue, SegmentJson, TransitionJson } from './format.wire.ts';
export type { DeckListJson } from './list.wire.ts';
export type { FieldJson, SceneMetaJson, SceneMetaListJson } from './ports.ts';
export { presenterDeck, type PresenterDeckJson, type PresenterStopJson } from './presenter-notes.server.ts';
export { checkPreview, deckSourcePaths, listDecks, openDeck, openDeckText, type OpenDeckJson } from './read.server.ts';

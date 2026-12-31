// 편집과 판 1 덱의 읽기·쓰기. 장면 판 올리기와 전환의 짝 판정은 재생 쪽에서 한다.
export { runPage, runInput, selectRun, withRun, runAddress, type RunAddress } from './run.server.ts';
export { runOutput, forInspection, forOutput, outputDeck, presentationOf } from './output.client.ts';
export { readerFor, readDeckShape, checkPreview, deckIdIssue, duplicateDeck, openDeckText, openDeckVersion, openUsedVersion, validateDeck, type DeckIssueJson, type OpenDeckJson } from './deck.wire.ts';
export { formatDeck, replaceSegmentProps } from './format.wire.ts';
export type { BeatJson, DeckJson, JsonObject, JsonValue, LookJson, SegmentJson, TakeJson, TransitionJson } from './format.wire.ts';
export {
	deckWithTake, keepTake, keptCount, labelTake, lookOf, openedToCheck, openedWithoutTakes, partnersOf, removeTakes, takeLook, useTakes, withoutTakes,
	type TakeCode, type TakePartner, type TakeRefusal
} from './takes.client.ts';
export {
	keepFormerLooks, type CodeAnswer, type DrawnPairJson, type FormerLooksJson, type LandedDecksJson, type LookCodes, type SceneCodes, type ScenePairJson
} from './former-looks.client.ts';
export { keptDeck, reopenedDeck, type KeptDeckJson, type ReopenedDeckJson } from './final-deck.client.ts';
export { blockedDeck } from './final-problems.client.ts';
export { openLook } from './picture-look.client.ts';
export { pdfOutline, slideList } from './slide-list.client.ts';
export type { SlideListJson } from './slide-list.wire.ts';
export { slidePictures } from './slide-pictures.client.ts';
export type { FieldJson, SceneMetaJson, SceneMetaListJson } from './ports.ts';
export { deckReferences, type DeckReferencesJson } from './segment-reference.client.ts';
export { olderScenes } from './migrate-scenes.client.ts';
export { segmentTitle } from './segment-title.wire.ts';
export { differenceLines, textDifference } from './deck-difference.wire.ts';
export { editSegments, passSegments, type Place, type SegmentEdit } from './segment-command.client.ts';
export {
	addSegmentTakes, keepSegmentTakes, labelSegmentTake, listTakes, mergeSegmentTakes, pairSegmentTakes, removeSegmentTakes, splitSegmentTake, useSegmentTake
} from './take-command.client.ts';
export { deckReviewApi } from './review.client.ts';
export { deckSaveApi } from './save.server.ts';
export { createPresentCopies } from './present-copy.server.ts';
export { missingSavedPresenter, presentIfSaved, withSavedPresentation, type PresentationQuery, type SavedPresentation } from './present-saved.server.ts';

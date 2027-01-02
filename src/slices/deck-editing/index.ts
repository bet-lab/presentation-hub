// 편집과 판 1 덱의 읽기·쓰기. 장면 판 올리기와 전환의 짝 판정은 재생 쪽에서 한다.
export { checkPreview, deckIdIssue, duplicateDeck, openDeckText, validateDeck, type DeckIssueJson, type OpenDeckJson, type ReadDeckJson } from './deck.wire.ts';
export { formatDeck, replaceSegmentProps } from './format.wire.ts';
export type { BeatJson, DeckJson, JsonObject, JsonValue, LookJson, SegmentJson, TakeJson, TransitionJson } from './format.wire.ts';
export {
	deckWithTake, keepTake, keptCount, labelTake, lookOf, openedWithoutTakes, partnersOf, removeTakes, takeLook, useTakes, withoutTakes,
	type TakeCode, type TakePartner, type TakeRefusal
} from './takes.client.ts';
export type { FieldJson, SceneMetaJson, SceneMetaListJson } from './ports.ts';
export {
	applyEdit, copySegments, edit, redo, startHistory, undo,
	type ClipJson, type EditHistory, type EditJson, type InverseJson
} from './edit.client.ts';
export { createDeckSave, createDeckFile, deleteDeckFile, renameDeckFile, restoreDeckFile, type DeckSaveState, type SaveOperation } from './save.client.ts';
export { moveDecks, type MoveOutcome } from './move.client.ts';
export {
	createDeckPreview, logicalPoint, projectPoint, readPreviewReply,
	type PreviewGenerationJson, type PreviewTargetJson, type PreviewState, type PreviewResultJson,
	type PreviewLayoutJson, type PreviewMessageJson, type PreviewReplyJson
} from './preview.client.ts';
export type { EditorProps, EditorPosition, EditorCommand } from './editor.client.ts';
export { default as Editor } from './Editor.svelte';
export { providePresentKeys } from './present-keys.svelte.ts';
export { provideEditorPins } from './editor-pins.svelte.ts';
export { provideEditorMedia } from './editor-media.svelte.ts';
export { provideEditorFinals } from './editor-finals.svelte.ts';
export { provideThemeLanguages } from './theme-languages.svelte.ts';
export { default as SlideList } from './SlideList.svelte';
export { default as TakeChooser } from './TakeChooser.svelte';
export { provideChooserAddress } from './chooser-address.svelte.ts';
export { editorNames } from './review-names.client.ts';
export { provideEditorExport } from './editor-export.svelte.ts';

// 브라우저에 실릴 수 있는 면. 장면 목록 JSON 의 꼴과 장면 화면(/scenes/)의 컴포넌트, 플레이어를 넣은 화면(/test-pages/embed)의
// 컴포넌트와 그 화면이 플레이어와 주고받는 메시지의 꼴을 드러낸다. 메시지를 짓고 답을 읽는 함수와 덮개가 넘기는 키는 계약 시험
// (tests/contract/player-messages.test.ts)이 받는 쪽 stage 와 견주도록 드러낸다.
export type { ScanResult, SceneListJson, SceneScreenJson } from './catalog.wire.ts';
export type { LoadMessageJson, ProgressMessageJson, PlayerReplyJson as LoadReplyJson } from './catalog.wire.ts';
export type {
	DeckMessageJson,
	EmbedGenerationJson,
	EmbedPageJson,
	EmbedReplyJson,
	KeyMessageJson,
	ThemeMessageJson
} from './embed.wire.ts';
export { loadMessage, progressMessage, readPlayerReply } from './catalog.wire.ts';
export { deckMessage, readEmbedReply, themeMessage } from './embed.wire.ts';
export { COVER_KEYS, createCoverKeys } from './cover-keys.client.ts';
export { createPictureQueue } from './scene-pictures.client.ts';
export { default as SceneList } from './SceneList.svelte';
export { default as SourcedSceneList } from './SourcedSceneList.svelte';
export { default as EmbedPage } from './EmbedPage.svelte';
export { default as UnusedScenes } from './UnusedScenes.svelte';

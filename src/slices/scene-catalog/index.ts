// 브라우저에 실릴 수 있는 면. 장면 목록 JSON 의 꼴과 장면 화면(/scenes/)의 컴포넌트, 플레이어를 넣은 화면(/test-pages/embed)의
// 컴포넌트와 그 화면이 플레이어와 주고받는 메시지의 꼴을 드러낸다.
export type { ScanResult, SceneListJson, SceneScreenJson } from './catalog.wire.ts';
export type { LoadMessageJson, PlayerReplyJson as LoadReplyJson } from './catalog.wire.ts';
export type {
	DeckMessageJson,
	EmbedPageJson,
	EmbedReplyJson,
	KeyMessageJson,
	ThemeMessageJson
} from './embed.wire.ts';
export { default as SceneList } from './SceneList.svelte';
export { default as EmbedPage } from './EmbedPage.svelte';

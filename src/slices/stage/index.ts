// 브라우저에 실릴 수 있는 면. 세대의 플레이어 문서와 구운 셸이 장면을 mount 하는 길이다. 허브 화면의 메시지를 읽는 함수와
// 플레이어가 받는 키는 계약 시험(tests/contract/player-messages.test.ts)이 보내는 쪽과 견주도록 드러낸다.
// timeline 과 잇는 포트의 꼴과, deck 메시지의 값을 덱을 펴는 함수에 넘길 꼴로 읽고 편 덱을 읽는 함수는 계약 시험
// (tests/contract/stage-ports.test.ts)이 timeline 과 견주도록 드러낸다. 편 덱의 구간을 장면 판으로 옮기는 함수는 덱을 쓰는 쪽이
// 옮긴 결과를 파일에 쓸 수 있게 드러낸다. 발표 주소의 해시와 발표자 보기를 잇는 쪽에 내는 면의 꼴은 계약 시험
// (tests/contract/stage-link.test.ts)이 presenter-link 와 견주도록 드러낸다. 캡처 창구(window.__deck)의 꼴은 화면을 찍는 쪽이 쓴다.
export type { Mount, SceneInput } from '@presentation-hub/scene-kit/core';
export type { BootJson } from './boot.wire.ts';
export type { DeckWindow } from './capture.client.ts';
export type { ReadFrameTiming } from './frame-timing.client.ts';
export { readExpanderInput, readPlan } from './deck-plan.wire.ts';
export type {
	BakedMediaJson,
	BootScenes,
	DeckMessageJson,
	HubMessageJson,
	KeyMessageJson,
	LoadMessageJson,
	ProgressMessageJson,
	PreviewMessageJson,
	PreviewReplyJson,
	PlayerReplyJson,
	SceneModule,
	ThemeMessageJson
} from './message.wire.ts';
export { createDrawing } from './drawing.client.ts';
export { ownTouchDrags } from './touch-drag.client.ts';
export { requestPins } from './request-marks.client.ts';
export { PLAYER_KEYS, readHubMessage } from './message.wire.ts';
export { bakedMediaResolver, hubMediaResolver } from './media.client.ts';
export { migrateSegment, type MigratedJson, type MigrateErrorJson } from './migrate.client.ts';
export { mountSceneModule, type MountedSceneModule } from './mount.client.ts';
export { startBakedPlayer, startPlayer, type BakedBootJson, type BakedDeckDataJson } from './player.client.ts';
export type {
	Ease,
	ExpandDeck,
	FrameJson,
	JsonValue,
	KeyCommand,
	LinkOrderJson,
	LinkSnapshotJson,
	LinkSource,
	MoveProgress,
	PlaybackEffectJson,
	PlaybackEventJson,
	PlaybackInitial,
	PlaybackJson,
	PlaybackStep,
	OpenPresenter,
	RememberPlace,
	SceneMetaListJson,
	SegmentPlanJson,
	TimelineJson,
	TimelineRejectedJson
} from './ports.ts';

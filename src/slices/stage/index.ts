// 브라우저에 실릴 수 있는 면. 세대의 플레이어 문서와 구운 셸이 장면을 mount 하는 길이다. 허브 화면의 메시지를 읽는 함수와
// 플레이어가 받는 키는 계약 시험(tests/contract/player-messages.test.ts)이 보내는 쪽과 견주도록 드러낸다.
export type { Mount, SceneInput } from '@presentation-hub/scene-kit/core';
export type { BootJson } from './boot.wire.ts';
export type {
	BakedMediaJson,
	BootScenes,
	DeckMessageJson,
	HubMessageJson,
	KeyMessageJson,
	LoadMessageJson,
	PlayerReplyJson,
	SceneModule,
	ThemeMessageJson
} from './message.wire.ts';
export { PLAYER_KEYS, readHubMessage } from './message.wire.ts';
export { bakedMediaResolver, hubMediaResolver } from './media.client.ts';
export { mountSceneModule, type MountedSceneModule } from './mount.client.ts';
export { startPlayer } from './player.client.ts';

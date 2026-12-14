// 브라우저에 실릴 수 있는 면. 세대의 플레이어 문서와 구운 셸이 장면을 mount 하는 길이다.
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
export { bakedMediaResolver, hubMediaResolver } from './media.client.ts';
export { mountSceneModule, type MountedSceneModule } from './mount.client.ts';
export { startPlayer } from './player.client.ts';

import type { PlayerFileName } from './player-frame.values.ts';

/** 한 세대의 플레이어 문서가 싣는 파일들. 차례는 문서가 거는 차례다(js, 그다음 css) */
export class PlayerFiles {
	declare private readonly nominal: void;
	constructor(readonly names: readonly PlayerFileName[]) {}
}

/** 띄운 문서를 버리고 새 세대의 플레이어 문서를 띄운다 */
export class ReloadPlayer {
	declare private readonly nominal: void;
}

/** 띄운 문서를 그대로 쓴다. 새 세대의 장면과 테마도 그 문서가 /g/<새 id>/ 에서 받는다 */
export class KeepPlayer {
	declare private readonly nominal: void;
}

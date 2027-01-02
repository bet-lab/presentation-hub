import type { Command } from './command.model.ts';
import type { LoopInterval, ClockWaiting, DeckInput, DeckScreen, Elapsed, RestartId, Revision, SceneTime, SeenSpot, SessionToken, StopIndex, TracePoint, TraceAction, DrawingTool, WindowId, ZoomArea, ZoomTurn } from './session.values.ts';

/** 발표 화면을 검게 가려 두었다 */
export class CoveredBlack {
	declare private readonly nominal: void;
}

/** 발표 화면을 희게 가려 두었다 */
export class CoveredWhite {
	declare private readonly nominal: void;
}

export class LoopPaused {
	declare private readonly nominal: void;
}

export class Looping {
	declare private readonly nominal: void;
	/** 시간 없이 반복 여부만 보내던 창에서는 단추와 반복 복구를 쓰지 않는다. */
	constructor(readonly interval: LoopInterval | null, readonly paused: LoopPaused | null) {}
}

export class MediaUnread {
	declare private readonly nominal: void;
}

/** 그림을 불러오는 중이다 */
export class Loading {
	declare private readonly nominal: void;
}

/** 그림을 불러오지 못했다 */
export class LoadFailed {
	declare private readonly nominal: void;
}

/** 청중 화면에 앞 그림이 남아 있다 */
export class PictureKept {
	declare private readonly nominal: void;
}

/** 청중 화면에 남은 그림이 없다 */
export class PictureBlank {
	declare private readonly nominal: void;
}

/** 청중 화면에 그림이 나오지 않은 자리. next 는 가던 쪽으로 다시 눌렀을 때 갈 자리(덱의 끝이면 null)다 */
export class Unseen {
	declare private readonly nominal: void;
	constructor(
		readonly at: StopIndex,
		readonly progress: Loading | LoadFailed,
		readonly next: StopIndex | null,
		readonly audience: PictureKept | PictureBlank
	) {}
}

/**
 * 발표 화면이 정본으로 가진 상태. 발표자 보기는 받은 값을 그대로 그린다. at 은 청중이 보는 자리다. cover 는 화면을 가렸을 때만, zoom 은 확대했을 때만 있다. turn 은
 * 확대의 차례이고, 그것을 모르는 발표 화면이면 null 이다
 */
export class PresenterState {
	declare private readonly nominal: void;
	constructor(
		readonly restart: RestartId,
		readonly rev: Revision,
		readonly at: StopIndex,
		readonly total: StopIndex,
		readonly time: SceneTime,
		readonly elapsed: Elapsed | ClockWaiting,
		readonly input: DeckInput | null = null,
		readonly cover: CoveredBlack | CoveredWhite | null = null,
		readonly unseen: Unseen | null = null,
		readonly spot: SeenSpot | null = null,
		readonly screen: DeckScreen | null = null,
		readonly media: MediaUnread | null = null,
		readonly zoom: ZoomArea | null = null,
		readonly turn: ZoomTurn | null = null,
		/** 발표를 다시 열 때 쓸 파일의 정지 자리. 이 값을 보내지 않는 옛 화면만 null이다. */
		readonly sourceAt: StopIndex | null = null,
		readonly tool: DrawingTool | null = null,
		readonly looping: Looping | null = null,
		readonly fullscreen: FullscreenOn | FullscreenOff | null = null
	) {}
}

/** 옛 창과 전체화면을 허용하지 않는 문서는 이 값을 보내지 않는다. */
export class FullscreenOn {
	declare private readonly nominal: void;
}

export class FullscreenOff {
	declare private readonly nominal: void;
}

// 두 운반으로 오가는 메시지
export class Ack {
	declare private readonly nominal: void;
}

/** 발표자 보기가 살아 있다는 알림. 연결을 맺을 때와 박동마다 보낸다. 발표 화면은 이 알림이 끊긴 창을 잊는다 */
export class Hello {
	declare private readonly nominal: void;
	constructor(readonly win: WindowId) {}
}

/** 발표자 보기가 떠난다는 알림. 창을 닫거나 다시 불러올 때 보낸다 */
export class Bye {
	declare private readonly nominal: void;
	constructor(readonly win: WindowId) {}
}

/** 발표 화면이 떠난다는 알림. 그 문서의 재시작 번호를 싣는다. 발표자 보기는 그 문서와 이어져 있었으면 끊긴 것으로 본다 */
export class StageGone {
	declare private readonly nominal: void;
	constructor(readonly restart: RestartId) {}
}

export class StateMessage {
	declare private readonly nominal: void;
	constructor(readonly state: PresenterState) {}
}

export class CommandMessage {
	declare private readonly nominal: void;
	constructor(readonly command: Command) {}
}

/** 읽을 수 없는 메시지. 던지지 않고 돌려준다. */
export class InvalidMessage {
	declare private readonly nominal: void;
}

/** 발표자 보기가 window.opener 에 처음 보내는 제안. 포트 하나가 함께 온다. */
export class Offer {
	declare private readonly nominal: void;
	constructor(readonly token: SessionToken) {}
}

/** 짝을 잃은 발표자 보기가 같은 덱의 발표 화면을 찾는다 */
export class Seek {
	declare private readonly nominal: void;
	constructor(readonly win: WindowId) {}
}

/** 발표자 보기가 붙지 않은 발표 화면이 찾던 창에 제 토큰을 알린다 */
export class Found {
	declare private readonly nominal: void;
	constructor(
		readonly win: WindowId,
		readonly token: SessionToken
	) {}
}

/** 이 토큰을 먼저 쓰는 발표 화면이 있는지 묻는다 */
export class Claim {
	declare private readonly nominal: void;
	constructor(readonly restart: RestartId) {}
}

/** 답할 수 있는 때를 넘겨 읽은 물음. 그사이 물은 화면이 이 토큰으로 발표를 잇고 있다 */
export class LateClaim {
	declare private readonly nominal: void;
	constructor(readonly restart: RestartId) {}
}

/** 물은 문서(restart)에 먼저 쓰는 화면이 있다고 답한다 */
export class Taken {
	declare private readonly nominal: void;
	constructor(readonly restart: RestartId) {}
}

// 주소 해시가 가리키는 역할
export class StageRole {
	declare private readonly nominal: void;
	constructor(
		readonly token: SessionToken,
		readonly at: StopIndex
	) {}
}

export class PresenterRole {
	declare private readonly nominal: void;
	constructor(readonly token: SessionToken) {}
}

export class NoRole {
	declare private readonly nominal: void;
}

/** win이 없으면 발표 화면에서 받아 그린 결과다. */
export class TraceMessage {
	declare private readonly nominal: void;
	constructor(
		readonly win: WindowId | null,
		readonly restart: RestartId,
		readonly turn: ZoomTurn,
		readonly action: TraceAction,
		readonly points: TracePoint[]
	) {}
}

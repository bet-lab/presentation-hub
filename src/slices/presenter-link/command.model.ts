import type { CommandSeq, DrawingTool, RestartId, StopIndex, WindowId, ZoomArea, ZoomTurn } from './session.values.ts';

// 발표자 보기가 보내는 조작. 종류 문자열 대신 경우마다 클래스를 둔다.
export class Next {
	declare private readonly nominal: void;
}

export class EnterFullscreen {
	declare private readonly nominal: void;
}

export class ExitFullscreen {
	declare private readonly nominal: void;
}

export class Prev {
	declare private readonly nominal: void;
}

export class GoTo {
	declare private readonly nominal: void;
	constructor(readonly at: StopIndex) {}
}

export class PauseLoop {
	declare private readonly nominal: void;
}

export class ResumeLoop {
	declare private readonly nominal: void;
}

export class EndLoop {
	declare private readonly nominal: void;
}

export class ResetClock {
	declare private readonly nominal: void;
}

/** 발표 화면을 검게 가린다. 이미 검게 가렸으면 푼다 */
export class CoverBlack {
	declare private readonly nominal: void;
}

/** 발표 화면을 희게 가린다. 이미 희게 가렸으면 푼다 */
export class CoverWhite {
	declare private readonly nominal: void;
}

// 확대에 딸린 명령은 그때 보고 있던 확대의 차례(turn)를 싣는다. 차례를 보내지 않는 발표 화면과 이어졌으면 null 이다.

/** 발표자가 자리 at 을 보며 확대할 곳을 고르고 있다. 고르는 동안 되풀이해 보낸다 */
export class ZoomAim {
	declare private readonly nominal: void;
	constructor(
		readonly at: StopIndex,
		readonly turn: ZoomTurn | null = null
	) {}
}

/** 발표자가 자리 at 을 보고 고른 영역을 확대한다. 발표 화면이 그사이 다른 자리로 갔으면 버린다 */
export class ZoomTo {
	declare private readonly nominal: void;
	constructor(
		readonly at: StopIndex,
		readonly area: ZoomArea,
		readonly turn: ZoomTurn | null = null
	) {}
}

/** 고르기를 그만두고 원래 크기로 되돌린다 */
export class ZoomOut {
	declare private readonly nominal: void;
	constructor(readonly turn: ZoomTurn | null = null) {}
}

/** 어느 창의 몇 번째 조작인지, 어느 재시작 번호를 보고 보냈는지를 붙인 명령 */
export class Command {
	declare private readonly nominal: void;
	constructor(
		readonly win: WindowId,
		readonly seq: CommandSeq,
		readonly restart: RestartId,
		readonly action: Next | Prev | GoTo | PauseLoop | ResumeLoop | EndLoop | ResetClock | CoverBlack | CoverWhite | ZoomAim | ZoomTo | ZoomOut | SelectTool | EnterFullscreen | ExitFullscreen
	) {}
}

/** 켜고 끄기는 명령이다. 손의 움직임은 명령의 차례를 쓰지 않는다. */
export class SelectTool {
	declare private readonly nominal: void;
	constructor(readonly tool: DrawingTool, readonly turn: ZoomTurn) {}
}

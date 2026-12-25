import type { CommandSeq, RestartId, StopIndex, WindowId } from './session.values.ts';

// 발표자 보기가 보내는 조작. 종류 문자열 대신 경우마다 클래스를 둔다.
export class Next {
	declare private readonly nominal: void;
}

export class Prev {
	declare private readonly nominal: void;
}

export class GoTo {
	declare private readonly nominal: void;
	constructor(readonly at: StopIndex) {}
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

/** 어느 창의 몇 번째 조작인지, 어느 재시작 번호를 보고 보냈는지를 붙인 명령 */
export class Command {
	declare private readonly nominal: void;
	constructor(
		readonly win: WindowId,
		readonly seq: CommandSeq,
		readonly restart: RestartId,
		readonly action: Next | Prev | GoTo | ResetClock | CoverBlack | CoverWhite
	) {}
}

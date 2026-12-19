import type { CommandSeq, WindowId } from './session.values.ts';

// 발표 화면이 명령을 거른 결과와 거른 기억. 결과 클래스는 서로 대입되지 않는다(비공개 표식).

/** 한 발표자 보기 창에서 마지막으로 받은 명령의 일련번호 */
export class LastCommand {
	declare private readonly nominal: void;
	constructor(
		readonly win: WindowId,
		readonly seq: CommandSeq
	) {}
}

/** 기억하는 창의 수. 넘으면 가장 오래 명령이 없던 창부터 잊는다 */
export const GATE_WINDOWS = 32;

/**
 * 창마다 마지막으로 받은 명령. 한 창은 일련번호를 1 씩 늘려 보내고 두 운반(포트, BroadcastChannel)은 한 창이 보낸 차례를 지키므로,
 * 마지막 번호보다 크지 않은 명령은 이미 받은 것이다. 최근에 받은 창이 뒤에 온다
 */
export class Gate {
	declare private readonly nominal: void;
	constructor(readonly windows: readonly LastCommand[]) {}

	static empty(): Gate {
		return new Gate([]);
	}
}

export class Accepted {
	declare private readonly nominal: void;
	constructor(readonly gate: Gate) {}
}

export class Duplicate {
	declare private readonly nominal: void;
}

export class StaleRestart {
	declare private readonly nominal: void;
}

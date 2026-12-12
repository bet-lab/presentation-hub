import type { Command } from './command.model.ts';

// 발표 화면이 명령을 거른 결과와 거른 기억. 결과 클래스는 서로 대입되지 않는다(비공개 표식).

/** 이미 처리한 명령. (win, seq) 가 같으면 같은 명령이다. */
export class Gate {
	declare private readonly nominal: void;
	constructor(readonly seen: readonly Command[]) {}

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

/** 라이브 동기화의 다음 회차를 허용하는 조건. */
import type { ConflictExperiment } from './sync.values.ts';

/** 성공과 일시적인 미게시 모두 변경 또는 주기 신호를 받는다. */
export class AutomaticSync {
	declare private readonly nominal: void;
}

/**
 * 원격·매체를 기다리거나 중단된 검사를 다시 할 때까지 쉰다. 저장이 이어져도 시도를 앞당기지 않는다. 끊겼던 원격이 다시
 * 답하는 것을 본 때와 다음 주기에만 다시 시도한다.
 */
export class WaitForOthers {
	declare private readonly nominal: void;
}

/** 수동 요청을 기다린다. 내용 검사에서 거절된 경우만 원격 커밋이나 허브 판이 바뀌면 다시 검사한다. */
export class ManualSync {
	declare private readonly nominal: void;
}

/** 반영이 끊겼다. 공용 쓰기 관문이 복구부터 시도해야 한다. */
export class RecoverSync {
	declare private readonly nominal: void;
}

/** 정확히 이 실험의 반영이 끝나야 다음 회차를 열 수 있다. */
export class LandBeforeSync {
	declare private readonly nominal: void;
	readonly experiment: ConflictExperiment;

	/** 원격 충돌을 격리한 관리 실험만 지정할 수 있다. */
	constructor(experiment: ConflictExperiment) {
		this.experiment = experiment;
	}
}

/** 중단 중에도 라이브 저장과 반영 자체는 계속 허용한다. */
export type SyncPolicy = AutomaticSync | WaitForOthers | ManualSync | RecoverSync | LandBeforeSync;

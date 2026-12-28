/** 동기화 설정과 충돌 실험에서 허용하는 값의 경계. */

/** 잘못된 지연이 Node의 1ms 타이머로 조용히 바뀌지 않도록 한다. */
export class SyncDelay {
	declare private readonly nominal: void;
	readonly ms: number;

	/** 기기 설정을 읽은 뒤 조립할 때 잘못된 값은 즉시 거절한다. */
	private constructor(ms: number) {
		if (!Number.isSafeInteger(ms) || ms < 1 || ms > 2_147_483_647) throw new RangeError('동기화 간격을 확인하세요.');
		this.ms = ms;
	}

	/** 저장 직후의 연속 변경을 한 번으로 모은다. */
	static quiet(ms = 5000) {
		return new SyncDelay(ms);
	}

	/** 저장이 없는 기기도 기본 5분마다 원격을 확인한다. */
	static interval(ms = 300_000) {
		return new SyncDelay(ms);
	}

	/** 원격에 닿지 않는 동안 답하는지 다시 묻는 간격이다. 회차를 열지 않으므로 짧아도 저장을 막지 않는다. */
	static reconnect(ms = 30_000) {
		return new SyncDelay(ms);
	}
}

/** 원격 충돌 뒤 자동 동기화를 다시 열 수 있는 관리 실험의 이름이다. */
export class ConflictExperiment {
	declare private readonly nominal: void;
	readonly name: string;

	/** 이름을 정규화하지 않고 실제로 반영한 실험과 그대로 대조한다. */
	private constructor(name: string) {
		this.name = name;
	}

	/** 원격 추적에 사용하는 관리 이름만 받는다. 경로나 ref는 허용하지 않는다. */
	static parse(name: unknown): ConflictExperiment | null {
		return typeof name === 'string' && name !== 'main' && name.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)
			? new ConflictExperiment(name) : null;
	}
}

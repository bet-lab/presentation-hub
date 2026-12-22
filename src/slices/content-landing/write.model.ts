/** 중단 기록과 ADR-0020에 따라 허용되는 다음 동작. */
import type { ObjectName, WritePath } from './write.values.ts';

/** 기록이 없다는 것과 기록이 있지만 읽을 수 없는 것을 구분한다. */
export class NoRecord {
	declare private readonly nominal: void;
}

/** 내용을 신뢰할 수 없으므로 기록을 그대로 둔다. */
export class BrokenRecord {
	declare private readonly nominal: void;
}

/** 두 커밋 사이 전체 차이를 기록한다. 파일 본문이나 임시 파일 이름은 기록하지 않는다. */
export class WriteRecord {
	declare private readonly nominal: void;
	readonly from: ObjectName;
	readonly to: ObjectName;
	readonly paths: readonly WritePath[];

	/** 경로의 실제 집합과 순서는 두 트리를 읽은 뒤 대조한다. */
	constructor(from: ObjectName, to: ObjectName, paths: readonly WritePath[]) {
		this.from = from;
		this.to = to;
		this.paths = paths;
	}
}

/** 기록을 찾은 결과는 쓰기 여부를 결정하기 전에 모두 구별해야 한다. */
export type Journal = NoRecord | BrokenRecord | WriteRecord;

/** 파일은 깨끗하다. 인덱스만 다를 수 있다. */
export class CheckIndex {
	declare private readonly nominal: void;
}

/** 기록 없이 바뀐 파일은 사용자의 확인을 받는다. */
export class ReviewChanges {
	declare private readonly nominal: void;
}

/** 기록이나 차이가 모호하다. 확인한 파일도 하나도 쓰지 않는다. */
export class PreserveRecord {
	declare private readonly nominal: void;
}

/** 시작 커밋에 그대로 있다. 기록만 지운다. */
export class CancelWrite {
	declare private readonly nominal: void;
}

/** 끝 커밋이 정본이므로 남은 파일과 인덱스를 맞춘다. */
export class FinishWrite {
	declare private readonly nominal: void;
}

/** 한 번에 한 동작만 지시한다. */
export type Recovery = CheckIndex | ReviewChanges | PreserveRecord | CancelWrite | FinishWrite;

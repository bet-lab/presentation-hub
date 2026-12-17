// 감시 한도: 연 작업 공간과, 새로 열 때 밀어낼 것.
import type { OpenTurn } from './evict.values.ts';
import type { WorkspaceName } from './workspace-name.values.ts';

/** 감시 빌드를 돌리는 작업 공간. turn 은 마지막으로 연 차례다 */
export class OpenedWorkspace {
	declare private readonly nominal: void;
	constructor(
		readonly name: WorkspaceName,
		readonly turn: OpenTurn
	) {}
}

/** 이 작업 공간의 감시를 멈춰 자리를 낸다 */
export class EvictWorkspace {
	declare private readonly nominal: void;
	constructor(readonly name: WorkspaceName) {}
}

/** 한도 안이라 멈출 것이 없다 */
export class RoomLeft {
	declare private readonly nominal: void;
}

/** 멈추지 못한 감시만으로 한도에 찼다. 연 것을 밀어내도 자리가 나지 않는다 */
export class NoRoom {
	declare private readonly nominal: void;
}

export type Eviction = EvictWorkspace | RoomLeft | NoRoom;

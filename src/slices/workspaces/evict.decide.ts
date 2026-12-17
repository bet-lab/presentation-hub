// 감시 한도가 찼을 때 밀어낼 작업 공간을 고른다. 가장 오래 열지 않은 것(마지막으로 연 차례가 가장 이른 것)이다.
import { EvictWorkspace, RoomLeft, type Eviction, type OpenedWorkspace } from './evict.model.ts';
import type { WatchLimit } from './workspace-name.values.ts';

/**
 * 새 작업 공간 하나를 열기 전에 부른다. 연 수가 한도보다 적으면 멈출 것이 없다. 한도에 찼으면 차례가 가장 이른 것을 고른다.
 * 하나를 멈춘 뒤에도 자리가 없으면(한도보다 많이 열려 있으면) 다시 부르면 다음 것을 고른다
 */
export function chooseEviction(o: { opened: readonly OpenedWorkspace[]; limit: WatchLimit }): Eviction {
	if (!o.limit.isFullAt(o.opened.length)) return new RoomLeft();
	let oldest: OpenedWorkspace | null = null;
	for (const workspace of o.opened) {
		if (oldest === null || workspace.turn.isBefore(oldest.turn)) oldest = workspace;
	}
	return oldest === null ? new RoomLeft() : new EvictWorkspace(oldest.name);
}

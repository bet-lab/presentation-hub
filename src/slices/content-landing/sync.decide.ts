/** 실제 라이브 변경이 자동 중단을 해제할 수 있는지 판정한다. */
import { AutomaticSync, LandBeforeSync, ManualSync, RecoverSync, WaitForConnection, type SyncPolicy } from './sync.model.ts';
import type { ConflictExperiment } from './sync.values.ts';

/** 일반 저장은 landed가 없다. 복구 관문을 통과한 새 저장은 재개하되 수동 중단을 풀거나 연결 재시도를 앞당기지 않는다. */
export function afterLiveChange(policy: SyncPolicy, landed: ConflictExperiment | null): SyncPolicy {
	if (policy instanceof AutomaticSync || policy instanceof WaitForConnection || policy instanceof ManualSync) return policy;
	if (policy instanceof RecoverSync) return new AutomaticSync();
	if (policy instanceof LandBeforeSync) return landed?.name === policy.experiment.name ? new AutomaticSync() : policy;
	const exhaustive: never = policy;
	return exhaustive;
}

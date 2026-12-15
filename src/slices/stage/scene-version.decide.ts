import type { SceneVersion } from './scene-input.values.ts';
import { NewerVersion, OlderVersion, SameVersion } from './segment.model.ts';

/** 구간을 만든 장면 판(found)을 지금 장면의 판(current)과 견준다 */
export function compareSceneVersions(found: SceneVersion, current: SceneVersion): SameVersion | OlderVersion | NewerVersion {
	if (found.value === current.value) return new SameVersion();
	return found.value < current.value ? new OlderVersion() : new NewerVersion();
}

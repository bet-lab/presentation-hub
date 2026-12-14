import type { Mounted } from './mount.model.ts';
import type { SceneId } from './scene-id.values.ts';

export type Load = (id: SceneId) => Mounted;

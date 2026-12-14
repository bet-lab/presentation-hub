import { Mounted } from './mount.model.ts';
import { SceneId } from './scene-id.values.ts';

export const mount = (id: SceneId) => new Mounted(id);

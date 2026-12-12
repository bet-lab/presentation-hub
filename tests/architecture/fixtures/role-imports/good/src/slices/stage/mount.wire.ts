import { mount } from './mount.decide.ts';
import type { Mounted } from './mount.model.ts';
import { SceneId } from './scene-id.values.ts';

export const read = (): Mounted => mount(new SceneId());

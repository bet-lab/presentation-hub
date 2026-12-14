import type { StopIndex } from './scene-id.values.ts';
import type { Held, Trail } from './trail.model.ts';

export const follow = (trail: Trail<StopIndex>, held: Held) => ({ trail, held });

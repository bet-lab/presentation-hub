import type { Size } from './size.values.ts';
import type { Bounds, Held, Ring, Step, Trail } from './step.model.ts';

export const first = (step: Step<Size>): Step<Size> => step;
export const around = (ring: Ring<Size>, trail: Trail<Size>): Ring<Size> => (trail.rest === undefined ? ring : ring);
export const widest = (held: Held, bounds: Bounds): Size => (held.width === bounds.lo ? bounds.hi : held.width);

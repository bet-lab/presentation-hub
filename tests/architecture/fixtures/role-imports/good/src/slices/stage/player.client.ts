import { nextFrame } from '../../scene-kit/index.ts';
import { read } from './mount.wire.ts';
import type { Load } from './ports.ts';

export const start = (load: Load) => nextFrame().then(() => read() ?? load);

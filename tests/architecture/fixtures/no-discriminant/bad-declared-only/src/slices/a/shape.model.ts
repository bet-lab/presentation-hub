import type { Size } from './size.values.ts';

export interface Tagged extends Record<'kind', Size> {}
export type Done = Record<'done', boolean>;

import { b } from '../slices/b/index.ts';

export const cn = (...names: string[]): string => [b, ...names].join(' ');

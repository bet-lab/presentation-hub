import { readFile } from 'node:fs/promises';
import { join } from './q.server.ts';

export const read = (path: string) => readFile(join(path));

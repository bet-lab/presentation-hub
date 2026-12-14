import { createServer } from 'node:http';
import { scan } from '../../slices/a/index.server.ts';
import type { A } from '../../slices/a/index.ts';
import { log } from '../../platform/log.server.ts';
import { port } from './settings.ts';

export const start = (a: A) => createServer(() => log(scan(a))).listen(port);

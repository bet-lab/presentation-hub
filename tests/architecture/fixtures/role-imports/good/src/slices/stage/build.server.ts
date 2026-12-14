import { readFile } from 'node:fs/promises';
import { build } from 'vite';
import { readText } from '../../platform/files.server.ts';
import { read } from './mount.wire.ts';

export const run = () => [readFile, build, readText, read];

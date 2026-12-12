import { readText } from './platform/files.server.ts';

export const handle = () => readText('hooks');

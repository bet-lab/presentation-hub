import { read } from '../platform/files.server.ts';

export const cn = (): string => read();

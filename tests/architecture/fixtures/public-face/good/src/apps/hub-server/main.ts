import { scan } from '../../slices/a/index.server.ts';
import { readText } from '../../platform/files.server.ts';

export const start = () => [scan(), readText('x')];

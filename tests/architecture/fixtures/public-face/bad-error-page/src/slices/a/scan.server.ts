import { readText } from '../../platform/files.server.ts';

export const scan = () => readText('scenes');

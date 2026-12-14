import { scan } from '../slices/a/index.server.ts';

export const load = () => ({ scenes: scan() });

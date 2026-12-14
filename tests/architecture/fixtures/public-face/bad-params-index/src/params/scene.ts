import { scan } from '../slices/a/index.server.ts';

export const isScene = (param: string) => param === scan();

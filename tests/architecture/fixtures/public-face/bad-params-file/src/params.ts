import { scan } from './slices/a/index.server.ts';

export const match = (param: string) => param === scan();

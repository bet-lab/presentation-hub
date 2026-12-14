import * as nodeModule from 'node:module';
export const load = nodeModule.createRequire(import.meta.url);

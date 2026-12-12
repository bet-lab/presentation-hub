import { createRequire } from 'node:module';
import { createRequire as load } from 'module';
export { createRequire as factory } from 'node:module';
export const data = createRequire(import.meta.url)('./hidden.ts');
export const other = load(import.meta.url)('./other.ts');

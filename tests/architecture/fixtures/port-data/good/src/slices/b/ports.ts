type Reply = Promise<{ bytes: Uint8Array }>;
type Task<T> = Promise<T>;
export type Load = () => Reply;
export type Read = () => Task<string>;
export type { Save } from './save.model.ts';

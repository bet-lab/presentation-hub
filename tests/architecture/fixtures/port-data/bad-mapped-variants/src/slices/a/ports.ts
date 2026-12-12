import type { Store } from './store.model.ts';
export type Loose = Partial<Store>;
export type Strict = Required<Partial<Store>>;
export type OnlyRead = Pick<Store, 'read'>;
export type Rest = Omit<Store, 'save'>;
export type Both = Readonly<{ ping: () => void }> & Record<'load', () => Date>;
export interface Bridge extends Record<'read', () => Promise<unknown>> {}
export type Bag = Record<string, () => Promise<unknown>>;
export type Nested = { media: { read: () => Promise<unknown> } };
export type Listeners = readonly [() => unknown];

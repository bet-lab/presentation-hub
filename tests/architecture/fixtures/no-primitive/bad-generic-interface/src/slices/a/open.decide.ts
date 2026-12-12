import type { Envelope } from './envelope.model.ts';

export const open = (envelope: Envelope<number>): Envelope<number> => envelope;
export const openAll = (envelopes: readonly Envelope<string>[]): void => void envelopes;

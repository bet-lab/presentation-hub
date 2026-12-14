import type { Kind } from '#k' with { 'resolution-mode': 'require' };

export type Held = Kind | import('#k', { with: { 'resolution-mode': 'require' } }).Kind;

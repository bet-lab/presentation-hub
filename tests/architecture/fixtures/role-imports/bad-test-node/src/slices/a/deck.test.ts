import { readFileSync } from 'node:fs';
import { it } from 'vitest';

it('reads', () => readFileSync('deck.json'));

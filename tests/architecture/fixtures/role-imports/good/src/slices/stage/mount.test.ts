import { expect, it } from 'vitest';
import { start } from './player.client.ts';
import { run } from './build.server.ts';

it('runs', () => expect([start, run]).toHaveLength(2));

import { expect, it } from 'vitest';
import { frame } from './frame.decide.ts';
import { parseWidth } from './size.wire.ts';

it('frames', () => expect(frame(parseWidth(1280), parseWidth(720))).toBeDefined());

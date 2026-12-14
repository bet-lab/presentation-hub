import { expect, it } from 'vitest';
import { Width } from './size.values.ts';

it('keeps the raw value', () => {
	const raw = 1280;
	expect(new Width(raw).raw).toBe(1280);
});

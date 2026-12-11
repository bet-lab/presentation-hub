import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomToken } from '#lib/engine/presenter-link/token.ts';

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('randomToken', () => {
	it('returns 32 hex chars and never calls crypto.randomUUID', () => {
		const spy = vi.spyOn(crypto, 'randomUUID');
		const a = randomToken();
		expect(a).toMatch(/^[0-9a-f]{32}$/);
		expect(randomToken()).not.toBe(a);
		expect(spy).not.toHaveBeenCalled();
	});

	it('works when crypto.randomUUID does not exist', () => {
		vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
		expect((globalThis.crypto as { randomUUID?: unknown }).randomUUID).toBeUndefined();
		expect(randomToken(4)).toMatch(/^[0-9a-f]{8}$/);
	});
});

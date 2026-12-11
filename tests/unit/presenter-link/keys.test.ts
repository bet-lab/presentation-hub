import { describe, expect, it } from 'vitest';
import { commandForKey } from '#lib/engine/presenter-link/keys.ts';

describe('commandForKey', () => {
	it.each([
		[{ key: 'ㅔ', code: 'KeyP' }, 'presenter'],
		[{ key: 'p', code: 'KeyP' }, 'presenter'],
		[{ key: ' ', code: 'Space' }, 'next'],
		[{ key: 'ArrowRight', code: 'ArrowRight' }, 'next'],
		[{ key: 'ArrowDown', code: 'ArrowDown' }, 'next'],
		[{ key: 'PageDown', code: 'PageDown' }, 'next'],
		[{ key: 'PageUp', code: 'PageUp' }, 'prev'],
		[{ key: 'ArrowLeft', code: 'ArrowLeft' }, 'prev'],
		[{ key: 'ArrowUp', code: 'ArrowUp' }, 'prev'],
		[{ key: 'Home', code: 'Home' }, 'first'],
		[{ key: 'End', code: 'End' }, 'last'],
		[{ key: 'x', code: 'KeyX' }, null]
	])('commandForKey(%o) is %s', (e, want) => {
		expect(commandForKey(e)).toBe(want);
	});
});

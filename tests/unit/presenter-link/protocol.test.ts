import { describe, expect, it } from 'vitest';
import { LINK_TIMING, isLinkMessage, isOpenerOffer } from '#lib/engine/presenter-link/protocol.ts';

const state = { restart: 'r', rev: 1, at: 0, time: 0, elapsedMs: 0, total: 3 };
const base = { win: 'w', seq: 1, restart: 'r' };

describe('protocol', () => {
	it('isOpenerOffer rejects a wrong token, a wrong version and extra shapes', () => {
		const ok = { ph: 'presenter-link', v: 1, token: 't' };
		expect(isOpenerOffer(ok, 't')).toBe(true);
		expect(isOpenerOffer({ ...ok, token: 'u' }, 't')).toBe(false);
		expect(isOpenerOffer({ ...ok, v: 2 }, 't')).toBe(false);
		expect(isOpenerOffer({ ...ok, ph: 'x' }, 't')).toBe(false);
		expect(isOpenerOffer(null, 't')).toBe(false);
		expect(isOpenerOffer('presenter-link', 't')).toBe(false);
	});

	it('isLinkMessage accepts the three shapes and rejects the rest', () => {
		expect(isLinkMessage({ t: 'ack' })).toBe(true);
		expect(isLinkMessage({ t: 'state', state })).toBe(true);
		expect(isLinkMessage({ t: 'state', state: { ...state, at: 'x' } })).toBe(false);
		expect(isLinkMessage({ t: 'cmd', cmd: { ...base, kind: 'goto', at: 2 } })).toBe(true);
		expect(isLinkMessage({ t: 'cmd', cmd: { ...base, kind: 'goto' } })).toBe(false);
		expect(isLinkMessage({ t: 'cmd', cmd: { ...base, kind: 'bogus' } })).toBe(false);
		expect(isLinkMessage({ t: 'nope' })).toBe(false);
		expect(isLinkMessage(undefined)).toBe(false);
	});

	it('keeps the agreed timing', () => {
		expect(LINK_TIMING).toEqual({ heartbeatMs: 1000, quietMs: 3000, retryMs: 1000 });
	});
});

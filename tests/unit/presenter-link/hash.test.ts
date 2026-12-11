import { describe, expect, it } from 'vitest';
import { parseHash, presentHash, presenterHash } from '#lib/engine/presenter-link/hash.ts';

describe('hash', () => {
	it('round-trips present and presenter hashes', () => {
		expect(parseHash(presentHash('abc', 7))).toEqual({ role: 'present', token: 'abc', at: 7 });
		expect(presentHash('abc', 7)).toBe('#s=abc&at=7');
		expect(parseHash(presenterHash('x'))).toEqual({ role: 'presenter', token: 'x' });
		expect(presenterHash('x')).toBe('#presenter&s=x');
		expect(parseHash('#presenter&s=x')).toEqual({ role: 'presenter', token: 'x' });
	});

	it('parses a missing or non-numeric at as null', () => {
		expect(parseHash('#s=abc')).toEqual({ role: 'present', token: 'abc', at: null });
		expect(parseHash('#s=abc&at=zz')).toEqual({ role: 'present', token: 'abc', at: null });
		expect(parseHash('#s=abc&at=-1')).toEqual({ role: 'present', token: 'abc', at: null });
		expect(parseHash('')).toEqual({ role: 'present', token: null, at: null });
	});

	// 토큰 없는 발표자 주소는 발표자 보기가 아니다. 토큰이 없으면 이을 발표 화면을 가리지 못한다.
	it('parses a presenter hash without a token as present with no token', () => {
		expect(parseHash('#presenter')).toEqual({ role: 'present', token: null, at: null });
		expect(parseHash('#presenter&s=')).toEqual({ role: 'present', token: null, at: null });
	});
});

import { describe, expect, it } from 'vitest';
import {
	CommandSeq,
	Elapsed,
	InvalidId,
	InvalidNumber,
	InvalidToken,
	RestartId,
	Revision,
	SceneTime,
	SessionToken,
	StopIndex,
	WindowId
} from './session.values.ts';

describe('SessionToken', () => {
	it('random 은 16진수 32자이고 매번 다르다', () => {
		const a = SessionToken.random();
		const b = SessionToken.random();
		expect(a.value).toMatch(/^[0-9a-f]{32}$/);
		expect(a.equals(b)).toBe(false);
	});

	it('parse 는 16진수 32자만 받는다', () => {
		const good = SessionToken.parse('0123456789abcdef0123456789abcdef');
		expect(good).toBeInstanceOf(SessionToken);
		for (const raw of ['', 'abc', 'g'.repeat(32), 'A'.repeat(32), 'a'.repeat(33)]) {
			expect(SessionToken.parse(raw), raw).toBeInstanceOf(InvalidToken);
		}
	});

	it('같은 값끼리는 equals 다', () => {
		const a = SessionToken.parse('a'.repeat(32));
		const b = SessionToken.parse('a'.repeat(32));
		if (a instanceof InvalidToken || b instanceof InvalidToken) throw new Error('토큰이 아니다');
		expect(a.equals(b)).toBe(true);
	});
});

describe('식별자', () => {
	it('RestartId·WindowId 는 random 으로 만들고, 빈 글자는 거절한다', () => {
		expect(RestartId.random().equals(RestartId.random())).toBe(false);
		expect(WindowId.random()).toBeInstanceOf(WindowId);
		expect(RestartId.parse('')).toBeInstanceOf(InvalidId);
		expect(WindowId.parse('x'.repeat(65))).toBeInstanceOf(InvalidId);
		expect(RestartId.parse('r1')).toBeInstanceOf(RestartId);
	});
});

describe('수 값', () => {
	it('StopIndex·Revision·CommandSeq 는 0 이상의 안전한 정수다', () => {
		for (const make of [StopIndex.parse, Revision.parse, CommandSeq.parse]) {
			expect(make(0)).not.toBeInstanceOf(InvalidNumber);
			expect(make(3)).not.toBeInstanceOf(InvalidNumber);
			for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60]) {
				expect(make(bad), String(bad)).toBeInstanceOf(InvalidNumber);
			}
		}
	});

	it('SceneTime 은 유한한 수, Elapsed 는 0 이상의 유한한 수다', () => {
		expect(SceneTime.parse(12.5)).toBeInstanceOf(SceneTime);
		expect(SceneTime.parse(Number.NaN)).toBeInstanceOf(InvalidNumber);
		expect(Elapsed.parse(0)).toBeInstanceOf(Elapsed);
		expect(Elapsed.parse(-1)).toBeInstanceOf(InvalidNumber);
		expect(Elapsed.parse(Number.POSITIVE_INFINITY)).toBeInstanceOf(InvalidNumber);
	});

	it('Revision 은 뒤인지 비교한다', () => {
		const a = Revision.parse(1);
		const b = Revision.parse(2);
		if (a instanceof InvalidNumber || b instanceof InvalidNumber) throw new Error('수가 아니다');
		expect(b.isAfter(a)).toBe(true);
		expect(a.isAfter(a)).toBe(false);
	});
});

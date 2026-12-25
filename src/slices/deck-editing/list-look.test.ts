import { expect, it } from 'vitest';
import { keepLook, readLook } from './list-look.client.ts';

it('고른 방식을 다시 읽고, 남긴 것이 없거나 모르는 값이면 큰 그림이다', () => {
	const kept = new Map<string, string>();
	const storage = () => ({
		getItem: (key: string) => kept.get(key) ?? null,
		setItem: (key: string, value: string) => { kept.set(key, value); }
	});
	expect(readLook(storage)).toBe('large');
	keepLook('small', storage);
	expect(readLook(storage)).toBe('small');
	keepLook('large', storage);
	expect(readLook(storage)).toBe('large');
	for (const key of kept.keys()) kept.set(key, 'huge');
	expect(readLook(storage)).toBe('large');
});

it('저장 공간이 막혀 있거나 가득 차도 큰 그림으로 열고 오류를 내지 않는다', () => {
	const blocked = () => { throw new DOMException('막힘', 'SecurityError'); };
	expect(readLook(blocked)).toBe('large');
	expect(() => keepLook('small', blocked)).not.toThrow();
	expect(() => keepLook('small', () => ({ setItem: () => { throw new DOMException('가득 참', 'QuotaExceededError'); } }))).not.toThrow();
});

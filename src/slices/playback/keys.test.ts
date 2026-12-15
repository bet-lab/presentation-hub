import { describe, expect, it } from 'vitest';
import { keyCommand } from './index.ts';

// 설계 6.5절의 키. 물리 키의 code 로 고른다
const NEXT = ['ArrowRight', 'ArrowDown', 'Space', 'PageDown'];
const PREVIOUS = ['ArrowLeft', 'ArrowUp', 'PageUp'];

describe('keyCommand', () => {
	it('event.code 로 고르므로 한글 입력 상태의 방향키도 같다', () => {
		// 한글 입력 상태에서는 event.key 가 'Process' 나 자모가 되지만 code 는 물리 키 그대로다. keyCommand 는 code 만 받는다
		for (const code of NEXT) expect(keyCommand({ code, repeat: false }), code).toEqual({ next: true });
		for (const code of PREVIOUS) expect(keyCommand({ code, repeat: false }), code).toEqual({ prev: true });
		expect(keyCommand({ code: 'Home', repeat: false })).toEqual({ first: true });
		expect(keyCommand({ code: 'End', repeat: false })).toEqual({ last: true });
		// 글자로 읽은 이름(key)이나 목록 밖의 code 는 사건이 아니다
		for (const code of ['Process', 'ㅜ', 'Enter', 'KeyN', 'arrowright', '']) {
			expect(keyCommand({ code, repeat: false }), code).toBeNull();
		}
	});

	it('repeat 인 키는 null', () => {
		for (const code of [...NEXT, ...PREVIOUS, 'Home', 'End']) expect(keyCommand({ code, repeat: true }), code).toBeNull();
	});

	it('꼴이 틀린 키는 던진다', () => {
		const noRepeat: { code: string; repeat: boolean } = JSON.parse('{"code":"ArrowRight"}');
		const numberCode: { code: string; repeat: boolean } = JSON.parse('{"code":39,"repeat":false}');
		expect(() => keyCommand(noRepeat)).toThrow(TypeError);
		expect(() => keyCommand(numberCode)).toThrow(TypeError);
	});
});

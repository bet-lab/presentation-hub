// 눌린 키. 물리 키의 code(event.code)로 가린다. 한글 입력 상태에서도 방향키의 code 는 같다.
import { InvalidValue } from './millis.values.ts';

/** 물리 키의 이름(event.code). 'ArrowRight', 'Space' 같은 글이다 */
export class KeyCode {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): KeyCode | InvalidValue {
		return typeof raw === 'string' ? new KeyCode(raw) : new InvalidValue();
	}
}

/** 새로 누른 키 */
export class PressedKey {
	declare private readonly nominal: void;
	constructor(readonly key: KeyCode) {}
}

/** 누른 채로 두어 되풀이되는 키(event.repeat) */
export class RepeatedKey {
	declare private readonly nominal: void;
	constructor(readonly key: KeyCode) {}
}

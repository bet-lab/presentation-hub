// 키를 재생의 사건으로 바꾼다(설계 6.5절). 물리 키의 code 로 고르므로 한글 입력 상태의 방향키도 같은 사건이 된다.
// 누른 채로 두어 되풀이되는 키는 사건이 아니다(한 번 누르면 한 칸만 간다).
import { type PressedKey, RepeatedKey } from './keys.values.ts';
import { First, Last, Next, Previous } from './state.model.ts';

const COMMANDS: Readonly<Record<string, () => Next | Previous | First | Last>> = {
	ArrowRight: () => new Next(),
	ArrowDown: () => new Next(),
	Space: () => new Next(),
	PageDown: () => new Next(),
	ArrowLeft: () => new Previous(),
	ArrowUp: () => new Previous(),
	PageUp: () => new Previous(),
	Home: () => new First(),
	End: () => new Last()
};

/** 키가 일으키는 사건. 되풀이되는 키와 목록 밖의 키는 null 이다 */
export function keyCommand(key: PressedKey | RepeatedKey): Next | Previous | First | Last | null {
	if (key instanceof RepeatedKey) return null;
	const code = key.key.text;
	const command = Object.hasOwn(COMMANDS, code) ? COMMANDS[code] : undefined;
	return command === undefined ? null : command();
}

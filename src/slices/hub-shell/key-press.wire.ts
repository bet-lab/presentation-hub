// 경계. 허브 틀이 받은 keydown 의 값(key-press.client.ts 가 사건에서 옮긴다)을 단축키 판단의 꼴로 바꾼다.
import { CommandKey, ComposingKey, KeyCharacter, KeyPlace, OtherKey, PhysicalKey, TypedKey, type KeyPress } from './key-press.values.ts';

/** keydown 에서 읽는 칸. place 는 키를 누른 자리다(KeyPlace) */
export type KeyEventJson = {
	key: string;
	code: string;
	metaKey: boolean;
	ctrlKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
	isComposing: boolean;
	place: 'page' | 'field' | 'layer' | 'sidebar';
};

/**
 * 키 사건을 가른다. 한글 조합 중(isComposing, 또는 조합기가 받은 키의 key 'Process')이면 조합 중인 키다.
 * ⌘·Ctrl 과 함께 누르고 Alt·Shift 가 없으면 물리 키와 그때 나온 글자를 읽는다. ⌘·Ctrl·Alt 없이 친 글자 하나면 친 글자와 자리를 읽는다.
 * Shift 는 ? 처럼 글자를 치는 데 쓰므로 글자에서는 수정자로 보지 않는다
 */
export function readKeyPress(event: KeyEventJson): KeyPress {
	if (event.isComposing || event.key === 'Process') return new ComposingKey();
	const command = event.metaKey || event.ctrlKey;
	if (command && !event.altKey && !event.shiftKey) return new CommandKey(PhysicalKey.of(event.code), KeyCharacter.of(event.key));
	if (command || event.altKey || [...event.key].length !== 1) return new OtherKey();
	return new TypedKey(KeyCharacter.of(event.key), KeyPlace.of(event.place));
}

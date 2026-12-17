import { CommandKey, ComposingKey, OtherKey, TypedKey, type KeyPress } from './key-press.values.ts';
import { CharacterChord, CommandChord, SharedCommandChord, type Shortcut } from './shortcuts.values.ts';

/** 누른 키가 shortcut 의 키이면 shortcut, 아니면 null 이다(허브 화면 계획 6.4절) */
function matched(shortcut: Shortcut, press: CommandKey | TypedKey): Shortcut | null {
	const chord = shortcut.chord;
	if (chord instanceof CommandChord) {
		// ⌘·Ctrl 단축키는 입력 칸과 열린 층 안에서도 듣는다. 키는 물리 키로 맞춰 한글 입력 상태에서도 같다
		return press instanceof CommandKey && press.key.equals(chord.key) ? shortcut : null;
	} else if (chord instanceof CharacterChord) {
		// 한 글자 단축키는 페이지 본문에서만 듣는다
		return press instanceof TypedKey && press.place.onPage && press.character.equals(chord.character) ? shortcut : null;
	} else if (chord instanceof SharedCommandChord) {
		// 부품이 듣는 글자의 누름은 부품에 두고, 같은 물리 키의 나머지(한글 입력 상태, Caps Lock)를 듣는다. 자리는 부품처럼 가리지 않는다
		return press instanceof CommandKey && press.key.equals(chord.key) && !press.character.equals(chord.partCharacter) ? shortcut : null;
	} else {
		const never: never = chord;
		return never;
	}
}

/** 누른 키가 table 의 어느 단축키인지. 한글 조합 중인 키와 표에 없는 키는 null 이다 */
export function shortcutFor(press: KeyPress, table: readonly Shortcut[]): Shortcut | null {
	if (press instanceof ComposingKey || press instanceof OtherKey) return null;
	for (const shortcut of table) {
		const hit = matched(shortcut, press);
		if (hit !== null) return hit;
	}
	return null;
}

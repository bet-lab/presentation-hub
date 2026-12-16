// 허브의 단축키 표. 단축키 표 화면과 키 처리기(shortcut.decide.ts)가 이 한 파일을 읽는다(허브 화면 계획 6.4절).
// 표는 페이지 id 로 그 페이지의 단축키를 찾는다. 이 단계에 페이지가 따로 가진 단축키는 없고 틀의 단축키 셋뿐이다.
// 표에 없는 단축키는 두지 않는다.
import { KeyCharacter, PhysicalKey } from './key-press.values.ts';
import type { HubPage, PageId } from './pages.values.ts';

/** 단축키 표에 보이는 수정자 글자. Apple 기기에서 ⌘, 그 밖에서 Ctrl 이다 */
export class ModifierKeyLabel {
	declare private readonly nominal: void;
	private constructor(readonly text: '⌘' | 'Ctrl') {}

	/** platform 은 브라우저가 알리는 플랫폼 이름(navigator.platform)이다 */
	static forPlatform(platform: string): ModifierKeyLabel {
		return new ModifierKeyLabel(/mac|iphone|ipad|ipod/i.test(platform) ? '⌘' : 'Ctrl');
	}
}

/** ⌘ 나 Ctrl 과 함께 누르는 단축키. 키는 물리 키로 맞춘다 */
export class CommandChord {
	declare private readonly nominal: void;
	constructor(readonly key: PhysicalKey) {}

	keys(modifier: ModifierKeyLabel): readonly string[] {
		return [modifier.text, this.key.label];
	}
}

/** 수정자 없이 치는 한 글자 단축키. 친 글자로 맞춘다 */
export class CharacterChord {
	declare private readonly nominal: void;
	constructor(readonly character: KeyCharacter) {}

	keys(): readonly string[] {
		return [this.character.text];
	}
}

/** 화면 부품이 스스로 듣는 ⌘·Ctrl 단축키. 표에는 보이되 틀의 처리기는 고르지 않는다 */
export class PartChord {
	declare private readonly nominal: void;
	constructor(readonly key: PhysicalKey) {}

	keys(modifier: ModifierKeyLabel): readonly string[] {
		return [modifier.text, this.key.label];
	}
}

export type KeyChord = CommandChord | CharacterChord | PartChord;

/** 단축키 하나. label 은 표의 줄 이름이다 */
export class Shortcut {
	declare private readonly nominal: void;
	constructor(
		readonly label: string,
		readonly chord: KeyChord
	) {}

	/** 표에 보일 키의 차례 */
	keys(modifier: ModifierKeyLabel): readonly string[] {
		return this.chord.keys(modifier);
	}

	/** 키를 한 줄로 적은 것(⌘K, Ctrl+K). 찾기 단추 옆처럼 키 표시 하나에 넣는 자리에 쓴다 */
	text(modifier: ModifierKeyLabel): string {
		return this.keys(modifier).join(modifier.text === '⌘' ? '' : '+');
	}
}

export const OPEN_PALETTE = new Shortcut('명령 팔레트 열기', new CommandChord(PhysicalKey.of('KeyK')));
export const OPEN_SHORTCUT_TABLE = new Shortcut('단축키 표 열기', new CharacterChord(KeyCharacter.of('?')));
// 사이드바 부품(hub-ui 의 sidebar)이 ⌘B·Ctrl+B 를 스스로 듣는다. 표에 없는 단축키를 두지 않으려고 여기에 적는다
export const TOGGLE_SIDEBAR = new Shortcut('사이드바 접기·펴기', new PartChord(PhysicalKey.of('KeyB')));

/** 허브 틀의 단축키. 어느 페이지에서나 듣는다 */
export const SHELL_SHORTCUTS: readonly Shortcut[] = [OPEN_PALETTE, OPEN_SHORTCUT_TABLE, TOGGLE_SIDEBAR];

/** 페이지가 따로 가진 단축키 */
const PAGE_SHORTCUTS: Record<PageId['name'], readonly Shortcut[]> = { decks: [], scenes: [] };

/** 그 페이지에서 듣는 단축키 전부. 페이지가 목록에 없으면 틀의 단축키뿐이다 */
export const shortcutsOf = (page: HubPage | null): readonly Shortcut[] =>
	page === null ? SHELL_SHORTCUTS : [...SHELL_SHORTCUTS, ...PAGE_SHORTCUTS[page.id.name]];

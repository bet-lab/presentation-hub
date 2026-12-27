// 허브의 단축키 표. 단축키 표 화면과 키 처리기(shortcut.decide.ts)가 이 한 파일을 읽는다(허브 화면 계획 6.4절).
// 표는 페이지 id 로 그 페이지의 단축키를 찾는다. 틀의 단축키는 어느 페이지에서나 듣고, 페이지가 따로 가진 단축키는 그 뒤에 붙는다.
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

/**
 * 화면 부품과 나눠 듣는 ⌘·Ctrl 단축키. 부품은 글자(partCharacter)로 맞춰 듣고, 틀은 같은 물리 키에서 그 글자가 아닌 누름을
 * 듣는다(한글 입력 상태, Caps Lock). 듣는 차례가 아니라 누름의 값으로 가르므로 한 누름을 둘이 함께 듣지 않는다
 */
export class SharedCommandChord {
	declare private readonly nominal: void;
	constructor(
		readonly key: PhysicalKey,
		readonly partCharacter: KeyCharacter
	) {}

	keys(modifier: ModifierKeyLabel): readonly string[] {
		return [modifier.text, this.key.label];
	}
}

export type KeyChord = CommandChord | CharacterChord | SharedCommandChord;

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
// 사이드바 부품(hub-ui 의 sidebar)은 key 가 b 인 ⌘B·Ctrl+B 를 스스로 듣는다(받은 부품의 SIDEBAR_KEYBOARD_SHORTCUT).
// 틀은 같은 물리 키의 나머지를 들어, 한글 입력 상태와 Caps Lock 에서도 같게 돈다
export const TOGGLE_SIDEBAR = new Shortcut('사이드바 접기·펴기', new SharedCommandChord(PhysicalKey.of('KeyB'), KeyCharacter.of('b')));

/** 허브 틀의 단축키. 어느 페이지에서나 듣는다 */
export const SHELL_SHORTCUTS: readonly Shortcut[] = [OPEN_PALETTE, OPEN_SHORTCUT_TABLE, TOGGLE_SIDEBAR];

export const FIND_REQUEST = new Shortcut('요청 검색', new CharacterChord(KeyCharacter.of('/')));
export const FIND_REFERENCE = new Shortcut('참고 검색', new CharacterChord(KeyCharacter.of('/')));

/** 페이지가 따로 가진 단축키 */
const PAGE_SHORTCUTS: Record<PageId['name'], readonly Shortcut[]> = { decks: [], slides: [], scenes: [], library: [FIND_REFERENCE], assets: [],
	requests: [FIND_REQUEST, new Shortcut('요청 닫기', new CharacterChord(KeyCharacter.of('Esc')))],
	themes: [
		new Shortcut('이전 장면', new CharacterChord(KeyCharacter.of('←'))),
		new Shortcut('다음 장면', new CharacterChord(KeyCharacter.of('→'))),
		new Shortcut('크게 보기 닫기', new CharacterChord(KeyCharacter.of('Esc')))
	] };

/** 그 페이지에서 듣는 단축키 전부. 페이지가 목록에 없으면 틀의 단축키뿐이다 */
export const shortcutsOf = (page: HubPage | null): readonly Shortcut[] =>
	page === null ? SHELL_SHORTCUTS : [...SHELL_SHORTCUTS, ...PAGE_SHORTCUTS[page.id.name]];

/** 화면 안의 부품이 듣는 키. 틀은 표에 키 조합을 보일 뿐이다 */
const written = (rows: string[][]) => rows.map(([label, ...keys]) => ({
	label,
	keys: (modifier: ModifierKeyLabel) => keys.map((key) => key === 'Mod' ? modifier.text : key)
}));
const SAVING = [['저장', 'Mod', 'S'], ['되돌리기', 'Mod', 'Z'], ['다시 실행', 'Shift', 'Mod', 'Z']];

/** 편집기 안의 입력과 끌기는 각 부품이 처리한다 */
export const EDIT_SHORTCUTS = written([
	...SAVING,
	['다음 버전', 'V'],
	['이전 버전', 'Shift', 'V'],
	['이전·다음 슬라이드', '↑ / ↓'],
	['이전·다음 장면', '← / →'],
	['처음·끝 슬라이드', 'Home / End'],
	['목록 한 페이지 옮기기', 'PageUp / PageDown'],
	['편집 화면에서 이전·다음 슬라이드', 'PageUp / PageDown'],
	['슬라이드 선택', 'Enter'],
	['슬라이드 이어서 선택', 'Shift', '↑ / ↓'],
	['슬라이드 모두 선택', 'Mod', 'A'],
	['고른 슬라이드를 버전으로 합치기', 'Mod', 'G'],
	['슬라이드 복제', 'Mod', 'D'],
	['슬라이드 복사', 'Mod', 'C'],
	['슬라이드 잘라내기', 'Mod', 'X'],
	['슬라이드 붙여넣기', 'Mod', 'V'],
	['선택 삭제', 'Delete / Backspace'],
	['슬라이드 재생·멈추기', 'P'],
	['편집 화면에서 재생·멈추기', 'Space'],
	['멈춤 지점 추가', 'B'],
	['슬라이드 집기·놓기', 'Space'],
	['집은 슬라이드 옮기기', '↑ / ↓'],
	['슬라이드 한 칸 옮기기', 'Alt', '↑ / ↓'],
	['조작 취소', 'Esc']
]);

/** 버전 고르기 화면. 버전을 넘겨 보고 쓰는 키는 하나만 크게 볼 때 듣는다 */
export const CHOOSE_SHORTCUTS = written([
	...SAVING,
	['이전·다음 장면', '← / →'],
	['이전·다음 슬라이드', '↑ / ↓'],
	['다음 버전 보기', 'V'],
	['이전 버전 보기', 'Shift', 'V'],
	['보고 있는 버전 쓰기', 'Enter'],
	['화면 가득 넘겨 보기', 'F'],
	['화면 가득 보기 끝내기', 'Esc']
]);

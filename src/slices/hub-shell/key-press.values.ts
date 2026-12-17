// 허브 틀이 받은 keydown 하나를 단축키 판단에 맞게 가른 것(허브 화면 계획 6.4절). key-press.wire.ts 가 키 사건의 값에서 짓는다.

/** 물리 키의 이름(KeyboardEvent.code). 글자 키는 이것으로 읽어 한글 입력 상태에서도 같게 돈다 */
export class PhysicalKey {
	declare private readonly nominal: void;
	private constructor(readonly name: string) {}

	static of(name: string): PhysicalKey {
		return new PhysicalKey(name);
	}

	equals(other: PhysicalKey): boolean {
		return this.name === other.name;
	}

	/** 단축키 표에 보이는 글자. KeyK 는 K 다 */
	get label(): string {
		return this.name.replace(/^Key/, '');
	}
}

/** 친 글자(KeyboardEvent.key). ? 처럼 자판마다 물리 키가 다른 단축키는 이것으로 읽는다 */
export class KeyCharacter {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(text: string): KeyCharacter {
		return new KeyCharacter(text);
	}

	equals(other: KeyCharacter): boolean {
		return this.text === other.text;
	}
}

/**
 * 키를 누른 자리. page 는 페이지 본문, field 는 입력 칸·편집 가능한 요소, layer 는 대화창·명령 팔레트(또는 층이 열린 동안),
 * sidebar 는 사이드바다. 한 글자 단축키는 page 에서만 듣는다
 */
export class KeyPlace {
	declare private readonly nominal: void;
	private constructor(readonly where: 'page' | 'field' | 'layer' | 'sidebar') {}

	static of(where: 'page' | 'field' | 'layer' | 'sidebar'): KeyPlace {
		return new KeyPlace(where);
	}

	get onPage(): boolean {
		return this.where === 'page';
	}
}

/** ⌘ 나 Ctrl 과 함께 누른 키(Alt·Shift 없이). key 는 물리 키, character 는 그때 나온 글자다(한글 입력 상태면 ㅠ, Caps Lock 이면 B) */
export class CommandKey {
	declare private readonly nominal: void;
	constructor(
		readonly key: PhysicalKey,
		readonly character: KeyCharacter
	) {}
}

/** ⌘·Ctrl·Alt 없이 친 글자 하나. 글자를 치는 데 쓴 Shift 는 수정자로 보지 않는다 */
export class TypedKey {
	declare private readonly nominal: void;
	constructor(
		readonly character: KeyCharacter,
		readonly place: KeyPlace
	) {}
}

/** 한글 조합 중에 온 키. 단축키로 보지 않는다 */
export class ComposingKey {
	declare private readonly nominal: void;
}

/** 그 밖의 키(Esc·방향키 같은 이름 있는 키, 다른 수정자 조합) */
export class OtherKey {
	declare private readonly nominal: void;
}

export type KeyPress = CommandKey | TypedKey | ComposingKey | OtherKey;

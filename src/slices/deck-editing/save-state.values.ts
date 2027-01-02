/** 편집한 파일 한 개의 저장 조건과 전송할 값이다. 덱 자체의 검사는 편집 연산과 같은 경계를 쓴다. */

/** 파일 하나의 강한 태그다. 약한 태그, 목록, 별표로 조건부 쓰기를 만들 수 없다. */
export class SaveTag {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	/** GET과 성공 응답에서 따옴표도 보존한다. */
	static parse(text: string | null) {
		return text !== null && /^"[0-9a-f]{64}"$/.test(text) ? new SaveTag(text) : null;
	}
}

/** 이미 검사한 덱의 원문 또는 저장 형식이다. 편집기의 변경 가능한 객체를 붙들지 않는다. */
export class SaveText {
	declare private readonly nominal: void;

	/** 형식 변환기가 빈 파일을 내는 것은 결함이다. */
	constructor(readonly text: string) {
		if (!text) throw new Error('빈 덱 파일은 저장할 수 없습니다.');
	}
}

const operations = [
	'insert', 'move', 'duplicate', 'remove', 'setSkip', 'groupSection', 'renameSection', 'ungroupSection', 'split', 'unlinkPart', 'setProps', 'migrateScenes', 'replaceText', 'swapScene',
	'setBeats', 'setRange', 'setEnter', 'setEnters', 'setNotes', 'setFrame', 'setDeck', 'setCanvas', 'setFit', 'setAdjust', 'setLinks', 'setMarks', 'spreadAdjust',
	'restoreDeck', 'restoreSegment', 'useTake', 'keepTake', 'labelTake', 'removeTake', 'mergeTakes', 'splitTake', 'undo', 'redo'
] as const;

/** 커밋 요약에 올리는 확정 연산 한 건이다. */
export type SaveOperation = typeof operations[number];

/** 입력 내용은 연산 이름에 섞이지 않는다. */
export class SaveStep {
	declare private readonly nominal: void;
	private constructor(readonly name: SaveOperation) {}

	/** 선택과 미리보기처럼 저장할 수 없는 동작을 거른다. */
	static parse(name: string) {
		const found = operations.find((item) => item === name);
		return found ? new SaveStep(found) : null;
	}
}

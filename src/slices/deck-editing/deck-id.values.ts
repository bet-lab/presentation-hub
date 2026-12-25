// 덱 파일 안의 이름들: 덱·테마·장면·구간의 id, part, 이징과 전환의 이름. 그리고 화면에 그대로 적히는 글(제목, 출처 줄).

/** 값의 꼴이 맞지 않다. 이 슬라이스의 값 클래스가 함께 쓴다 */
export class InvalidValue {
	declare private readonly nominal: void;
}

// 소문자·숫자 덩어리를 하이픈 하나로 잇는다. 폴더 이름이라 경로 조각(.., /)이 들어올 수 없다
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// 장면 id 와 테마 id 는 변형을 `--` 한 번으로만 붙인다(예: bar-chart--stacked, brand--dark).
// 세대 빌드가 받는 장면·테마 폴더 이름과 같은 꼴이다
const SCENE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;
// 장면만 커밋에 묶을 수 있다(예: bar-chart@<커밋 40자>). 그 커밋의 장면 코드로 그린다는 뜻이다
const PINNED_SCENE = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?(?:@[0-9a-f]{40})?$/;
const COMMIT = /^[0-9a-f]{40}$/;

const named = (raw: unknown, pattern: RegExp): raw is string => typeof raw === 'string' && pattern.test(raw);
const nonEmpty = (raw: unknown): raw is string => typeof raw === 'string' && raw.length > 0;
// 공백과 줄바꿈만 있는 글은 화면에 아무것도 그리지 않으므로 빈 글로 친다
const nonBlank = (raw: unknown): raw is string => typeof raw === 'string' && raw.trim().length > 0;

/** 덱의 제목. 덱 목록과 창 제목에 그대로 적힌다. 비었거나 공백뿐이면 받지 않고, 앞뒤 공백은 적힌 그대로 둔다 */
export class DeckTitle {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): DeckTitle | InvalidValue {
		return nonBlank(raw) ? new DeckTitle(raw) : new InvalidValue();
	}
}

/** 구간의 출처 줄. 쪽 틀이 그 구간의 화면 아래에 그대로 적는다. 비었거나 공백뿐이면 받지 않는다(출처가 없으면 열쇠를 지운다) */
export class SourceLine {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): SourceLine | InvalidValue {
		return nonBlank(raw) ? new SourceLine(raw) : new InvalidValue();
	}
}

/** 덱 id. 내용 폴더의 decks/<덱 id>/ 폴더 이름과 같다 */
export class DeckId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): DeckId | InvalidValue {
		return named(raw, NAME) ? new DeckId(raw) : new InvalidValue();
	}

	equals(other: DeckId): boolean {
		return this.text === other.text;
	}
}

/**
 * 테마 id. themes/<테마 id>/ 폴더 이름이고, 세대 빌드가 받는 테마 폴더 이름과 같은 꼴이다
 * (소문자·숫자 덩어리를 하이픈으로 잇고, 변형은 `--` 한 번. 예: brand--dark). 덱은 세대에 실린 테마를 모두 가리킬 수 있다.
 */
export class ThemeId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): ThemeId | InvalidValue {
		return named(raw, SCENE_NAME) ? new ThemeId(raw) : new InvalidValue();
	}
}

/** 장면 코드가 있던 커밋의 이름 */
export class CommitName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): CommitName | InvalidValue {
		return named(raw, COMMIT) ? new CommitName(raw) : new InvalidValue();
	}
}

/** 장면 id. scenes/<장면 id>/ 폴더 이름이고, 커밋에 묶은 이름은 그 뒤에 `@<커밋>` 을 붙인다 */
export class SceneId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): SceneId | InvalidValue {
		return named(raw, PINNED_SCENE) ? new SceneId(raw) : new InvalidValue();
	}

	equals(other: SceneId): boolean {
		return this.text === other.text;
	}

	isPinned(): boolean {
		return this.text.includes('@');
	}

	/** 그 커밋에 묶은 이름. 이미 묶은 이름은 그대로다 */
	pinnedTo(commit: CommitName): SceneId {
		return this.isPinned() ? this : new SceneId(`${this.text}@${commit.text}`);
	}
}

/** 구간 id. 한 덱 안에서 겹치지 않는다(검사가 본다). 꼴은 비지 않은 글이다 */
export class SegmentId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): SegmentId | InvalidValue {
		return nonEmpty(raw) ? new SegmentId(raw) : new InvalidValue();
	}

	equals(other: SegmentId): boolean {
		return this.text === other.text;
	}
}

/** 한 장면을 나눈 구간들이 함께 갖는 표시 */
export class PartName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): PartName | InvalidValue {
		return nonEmpty(raw) ? new PartName(raw) : new InvalidValue();
	}
}

/** 이징 이름. 어떤 곡선인지는 재생하는 쪽이 정한다(모르는 이름의 대체도 그쪽 몫이다) */
export class EaseName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): EaseName | InvalidValue {
		return nonEmpty(raw) ? new EaseName(raw) : new InvalidValue();
	}
}

/** 이 허브가 모르는 전환 종류의 이름. 파일에 적힌 그대로 둔다 */
export class TransitionName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): TransitionName | InvalidValue {
		return nonEmpty(raw) ? new TransitionName(raw) : new InvalidValue();
	}
}

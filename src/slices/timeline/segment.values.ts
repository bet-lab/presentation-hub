// 덱과 구간이 지닌 값: 캔버스, 덱·테마·구간·장면의 id, 제목, 출처 줄, 장면 판, 씨앗, props, part, 전환과 이징의 이름.
// 꼴은 덱을 여는 deck-catalog 의 값 클래스와 같다. 두 parser 가 같은 덱을 받는지는 계약 시험의 덱 모음이 본다.
// 펴기는 장면 id 와 part 를 견주고, 나머지는 받은 그대로 계획에 싣는다.
import { InvalidValue } from './progress.values.ts';

/** JSON 으로 쓰고 읽을 수 있는 값 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

const isObject = (raw: unknown): raw is JsonObject => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

/**
 * 덱 값 하나(props 의 칸에 적은 값, 전환 매개변수의 값)가 배열과 객체를 겹칠 수 있는 깊이.
 * 그보다 깊이 겹친 값은 덱을 JSON 으로 쓰고 옮기는 쪽이 받지 못할 수 있어 읽을 때 거절한다
 */
export const MAX_NESTING = 64;

/**
 * 값 하나를 훑어 본 것. nonFinite 는 유한하지 않은 수(Infinity, -Infinity, NaN)의 자리들이고, tooDeep 은 MAX_NESTING 보다
 * 깊이 겹친 배열·객체 가운데 처음 만난 것의 자리다(없으면 비어 있다). 자리마다 그 값에서 센 열쇠와 번호를 차례로 적는다(값 자체면 []).
 * 너무 깊은 자리 아래로는 내려가지 않는다. JSON 글의 1e400 같은 수는 Infinity 로 읽히고, 다시 쓰면 null 이 된다. 덱을 여는 deck-catalog 와 같은 규칙이다
 */
export const scanValue = (raw: unknown): { nonFinite: (string | number)[][]; tooDeep: (string | number)[][] } => {
	const nonFinite: (string | number)[][] = [];
	const tooDeep: (string | number)[][] = [];
	if (typeof raw === 'number') return { nonFinite: Number.isFinite(raw) ? [] : [[]], tooDeep };
	const root = levelOf(raw);
	if (root === null) return { nonFinite, tooDeep };
	// 되부르지 않고, 내려가 있는 배열·객체를 직접 쌓는다. 층마다 다음에 볼 아이의 번호만 들어 넓은 값의 아이를 미리 늘어놓지 않는다
	const open: Level[] = [root];
	// 맨 위 층까지 온 길
	const steps: (string | number)[] = [];
	for (let level = open.at(-1); level !== undefined; level = open.at(-1)) {
		const at = level.at;
		if (at >= level.items.length) {
			open.pop();
			steps.pop();
			continue;
		}
		level.at = at + 1;
		const child = level.items[at];
		if (typeof child === 'number') {
			if (!Number.isFinite(child)) nonFinite.push([...steps, stepOf(level, at)]);
			continue;
		}
		const inner = levelOf(child);
		if (inner === null) continue;
		if (open.length >= MAX_NESTING) {
			if (tooDeep.length === 0) tooDeep.push([...steps, stepOf(level, at)]);
			continue;
		}
		open.push(inner);
		steps.push(stepOf(level, at));
	}
	return { nonFinite, tooDeep };
};

// 내려가 있는 배열이나 객체 하나. keys 는 객체의 열쇠(배열이면 null), at 은 다음에 볼 아이의 번호다
type Level = { readonly items: readonly unknown[]; readonly keys: readonly string[] | null; at: number };

const levelOf = (value: unknown): Level | null => {
	if (typeof value !== 'object' || value === null) return null;
	if (Array.isArray(value)) {
		const items: unknown[] = value;
		return { items, keys: null, at: 0 };
	}
	const items: unknown[] = Object.values(value);
	return { items, keys: Object.keys(value), at: 0 };
};

// 그 층의 아이로 가는 걸음. 배열은 번호, 객체는 열쇠다
const stepOf = (level: Level, at: number): string | number => (level.keys === null ? at : (level.keys[at] ?? ''));

// 소문자·숫자 덩어리를 하이픈 하나로 잇는다(폴더 이름)
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// 장면 id 와 테마 id 는 변형을 `--` 한 번으로만 붙인다(예: bar-chart--stacked, brand--dark).
// 세대 빌드가 받는 장면·테마 폴더 이름과 같은 꼴이다
const SCENE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;
// 장면만 커밋에 묶을 수 있다(예: bar-chart@<커밋 40자>)
const PINNED_SCENE = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?(?:@[0-9a-f]{40})?$/;

const named = (raw: unknown, pattern: RegExp): raw is string => typeof raw === 'string' && pattern.test(raw);
const nonEmpty = (raw: unknown): raw is string => typeof raw === 'string' && raw.length > 0;
// 공백과 줄바꿈만 있는 글은 화면에 아무것도 그리지 않으므로 빈 글로 친다
const nonBlank = (raw: unknown): raw is string => typeof raw === 'string' && raw.trim().length > 0;

/** 덱의 제목. 비었거나 공백뿐이면 받지 않는다. 펴기는 쓰지 않고 꼴만 본다 */
export class DeckTitle {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): DeckTitle | InvalidValue {
		return nonBlank(raw) ? new DeckTitle(raw) : new InvalidValue();
	}
}

/** 구간의 출처 줄. 쪽 틀이 그 구간의 화면 아래에 적힌 그대로 적는다. 비었거나 공백뿐이면 받지 않는다 */
export class SourceLine {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): SourceLine | InvalidValue {
		return nonBlank(raw) ? new SourceLine(raw) : new InvalidValue();
	}
}

/** 논리 캔버스. 폭 1280, 높이 720(16:9) 또는 800(16:10) */
export class Canvas {
	declare private readonly nominal: void;
	private constructor(
		readonly width: 1280,
		readonly height: 720 | 800
	) {}

	static parse(width: unknown, height: unknown): Canvas | InvalidValue {
		if (width !== 1280 || (height !== 720 && height !== 800)) return new InvalidValue();
		return new Canvas(width, height);
	}
}

/** 덱 id. 내용 폴더의 decks/<덱 id>/ 폴더 이름과 같다. 펴기는 쓰지 않고 꼴만 본다(derivedFrom 도 같은 꼴이다) */
export class DeckId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): DeckId | InvalidValue {
		return named(raw, NAME) ? new DeckId(raw) : new InvalidValue();
	}
}

/** 테마 id. themes/<테마 id>/ 폴더 이름이고, 세대 빌드가 받는 테마 폴더 이름과 같은 꼴이다(변형은 `--` 한 번. 예: brand--dark) */
export class ThemeId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): ThemeId | InvalidValue {
		return named(raw, SCENE_NAME) ? new ThemeId(raw) : new InvalidValue();
	}
}

/** 구간 id. 비지 않은 글이다 */
export class SegmentId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): SegmentId | InvalidValue {
		return nonEmpty(raw) ? new SegmentId(raw) : new InvalidValue();
	}
}

/** 앵커는 선언한 글 그대로 짝짓는다. 장면 id 와 달리 글자 종류를 제한하지 않는다 */
export class AnchorName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): AnchorName | InvalidValue {
		return nonEmpty(raw) ? new AnchorName(raw) : new InvalidValue();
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
}

/** 구간을 만들 때의 장면 판. 1 이상의 정수다 */
export class SceneVersion {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): SceneVersion | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 1 ? new SceneVersion(raw) : new InvalidValue();
	}
}

// scene-kit 의 seededRandom 이 받는 범위(32비트 부호 없는 정수)
const MAX_SEED = 0xffffffff;

/** 구간의 난수 씨앗. 0 이상 2³²−1 이하의 정수다 */
export class Seed {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): Seed | InvalidValue {
		return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= MAX_SEED ? new Seed(raw) : new InvalidValue();
	}
}

/** 구간의 props. 칸 검사는 덱을 여는 쪽이 했으므로 받은 객체를 그대로 둔다 */
export class Props {
	declare private readonly nominal: void;
	private constructor(readonly json: JsonObject) {}

	static parse(raw: unknown): Props | InvalidValue {
		return isObject(raw) ? new Props(raw) : new InvalidValue();
	}
}

/** 한 장면을 나눈 구간들이 함께 갖는 표시 */
export class PartName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): PartName | InvalidValue {
		return nonEmpty(raw) ? new PartName(raw) : new InvalidValue();
	}

	equals(other: PartName): boolean {
		return this.text === other.text;
	}
}

/** 전환 종류의 이름. 이 허브가 모르는 종류도 적힌 그대로 둔다 */
export class TransitionName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): TransitionName | InvalidValue {
		return nonEmpty(raw) ? new TransitionName(raw) : new InvalidValue();
	}

	/** 코드에 적은 이름. 비었으면 그 코드의 결함이다 */
	static of(text: string): TransitionName {
		const name = TransitionName.parse(text);
		if (name instanceof InvalidValue) throw new RangeError('전환 종류의 이름은 비지 않은 글이다');
		return name;
	}
}

/**
 * 테마 위에 덧씌운 값 하나(덱의 type, 구간의 canvas, adjust 의 항목). 꼴은 읽는 경계가 보았고, 무엇에 어떻게 거는지는 무대가 정하므로
 * 받은 객체를 그대로 둔다
 */
export class Overlaid {
	declare private readonly nominal: void;
	private constructor(readonly json: JsonObject) {}

	static parse(raw: unknown): Overlaid | InvalidValue {
		return isObject(raw) ? new Overlaid(raw) : new InvalidValue();
	}
}

/** 덱을 펼 때도 글과 차례를 그대로 옮긴다. */
export class TextMark {
	declare private readonly nominal: void;
	constructor(readonly at: string, readonly text: string, readonly nth: number, readonly style: number) {}
}

/** 전환의 매개변수. 무엇이 드는지는 전환을 그리는 쪽이 정한다 */
export class TransitionParams {
	declare private readonly nominal: void;
	private constructor(readonly json: JsonObject) {}

	static parse(raw: unknown): TransitionParams | InvalidValue {
		return isObject(raw) ? new TransitionParams(raw) : new InvalidValue();
	}
}

/** 이징 이름. 적힌 그대로 둔다. 모르는 이름의 곡선은 ease.decide.ts 가 정한다 */
export class EaseName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): EaseName | InvalidValue {
		return nonEmpty(raw) ? new EaseName(raw) : new InvalidValue();
	}

	/** 코드에 적은 이름. 비었으면 그 코드의 결함이다 */
	static of(text: string): EaseName {
		const name = EaseName.parse(text);
		if (name instanceof InvalidValue) throw new RangeError('이징 이름은 비지 않은 글이다');
		return name;
	}
}

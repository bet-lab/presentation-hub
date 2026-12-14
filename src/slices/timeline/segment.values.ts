// 덱과 구간이 지닌 값: 캔버스, 덱·테마·구간·장면의 id, 장면 판, 씨앗, props, part, 전환과 이징의 이름.
// 꼴은 덱을 여는 deck-catalog 의 값 클래스와 같다. 두 parser 가 같은 덱을 받는지는 계약 시험의 덱 모음이 본다.
// 펴기는 장면 id 와 part 를 견주고, 나머지는 받은 그대로 계획에 싣는다.
import { InvalidValue } from './progress.values.ts';

/** JSON 으로 쓰고 읽을 수 있는 값 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

const isObject = (raw: unknown): raw is JsonObject => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

/**
 * 값 안에서 유한하지 않은 수(Infinity, -Infinity, NaN)의 자리. 자리마다 그 값에서 센 열쇠와 번호를 차례로 적는다(값 자체면 []).
 * JSON 글의 1e400 같은 수는 Infinity 로 읽히고, 다시 쓰면 null 이 된다. 덱을 여는 deck-catalog 와 같은 규칙이다
 */
export const nonFiniteSteps = (raw: unknown): (string | number)[][] => {
	const found: (string | number)[][] = [];
	// 깊이 겹친 값에서도 호출 스택이 넘치지 않도록 볼 값을 직접 쌓는다. 아이는 뒤에서부터 쌓아 적힌 차례로 꺼낸다
	const todo: { value: unknown; trail: Trail }[] = [{ value: raw, trail: null }];
	for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
		const { value, trail } = next;
		if (typeof value === 'number') {
			if (!Number.isFinite(value)) found.push(stepsOf(trail));
			continue;
		}
		for (const [step, child] of childrenOf(value).reverse()) todo.push({ value: child, trail: { step, up: trail } });
	}
	return found;
};

// 값 안의 자리로 가는 길. 찾은 자리만 배열로 편다
type Trail = { readonly step: string | number; readonly up: Trail } | null;

const stepsOf = (trail: Trail): (string | number)[] => {
	const steps: (string | number)[] = [];
	for (let at = trail; at !== null; at = at.up) steps.push(at.step);
	return steps.reverse();
};

// 배열의 항목과 객체의 칸을 적힌 차례로. 그 밖의 값에는 아이가 없다
const childrenOf = (value: unknown): [string | number, unknown][] => {
	if (Array.isArray(value)) {
		const items: unknown[] = value;
		return Array.from(items.entries());
	}
	return isObject(value) ? Object.entries(value) : [];
};

// 소문자·숫자 덩어리를 하이픈 하나로 잇는다(폴더 이름)
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// 장면 id 와 테마 id 는 변형을 `--` 한 번으로만 붙인다(예: bar-chart--stacked, brand--dark).
// 세대 빌드가 받는 장면·테마 폴더 이름과 같은 꼴이다
const SCENE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

const named = (raw: unknown, pattern: RegExp): raw is string => typeof raw === 'string' && pattern.test(raw);
const nonEmpty = (raw: unknown): raw is string => typeof raw === 'string' && raw.length > 0;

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

/** 장면 id. scenes/<장면 id>/ 폴더 이름이다 */
export class SceneId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): SceneId | InvalidValue {
		return named(raw, SCENE_NAME) ? new SceneId(raw) : new InvalidValue();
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

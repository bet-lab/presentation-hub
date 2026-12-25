import { InvalidValue } from './scene-input.values.ts';

// 테마 위에 덧씌운 값의 값들. 범위는 덱을 읽는 두 판독기(deck-editing·timeline 의 deck.wire.ts)와 같다.

const numberIn = (raw: unknown, min: number, max: number): raw is number =>
	typeof raw === 'number' && Number.isFinite(raw) && raw >= min && raw <= max;
const isPair = (raw: unknown): raw is [unknown, unknown] => Array.isArray(raw) && raw.length === 2;

// ---------- 덧씌울 값 ----------

const ROLES = ['heading', 'sans', 'mono'];

/** 글꼴의 역할(heading·sans·mono)이나 덱의 테마가 싣는 가족의 이름. 가족 이름에는 테마 id 가 붙지 않는다 */
export class FontName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): FontName | InvalidValue {
		return typeof raw === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(raw) ? new FontName(raw) : new InvalidValue();
	}

	/** 테마가 정한 역할. 가족 이름이면 거짓이다 */
	isRole(): boolean {
		return ROLES.includes(this.text);
	}
}

/** 글자 굵기. 100 이상 900 이하의 정수다 */
export class FontWeight {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): FontWeight | InvalidValue {
		return numberIn(raw, 100, 900) && Number.isInteger(raw) ? new FontWeight(raw) : new InvalidValue();
	}
}

/** 글자 크기(장면이 받는 캔버스의 px) */
export class FontSize {
	declare private readonly nominal: void;
	private constructor(readonly px: number) {}

	static parse(raw: unknown): FontSize | InvalidValue {
		return numberIn(raw, 4, 400) ? new FontSize(raw) : new InvalidValue();
	}
}

/** 테마의 글자 크기 단계에 곱하는 배율 */
export class TypeScale {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): TypeScale | InvalidValue {
		return numberIn(raw, 0.5, 2) ? new TypeScale(raw) : new InvalidValue();
	}
}

export class TextAlign {
	declare private readonly nominal: void;
	private constructor(readonly name: 'left' | 'center' | 'right') {}

	static parse(raw: unknown): TextAlign | InvalidValue {
		return raw === 'left' || raw === 'center' || raw === 'right' ? new TextAlign(raw) : new InvalidValue();
	}
}

/** 요소를 옮긴 거리(장면이 받는 캔버스의 px) */
export class Shift {
	declare private readonly nominal: void;
	private constructor(
		readonly x: number,
		readonly y: number
	) {}

	static parse(raw: unknown): Shift | InvalidValue {
		if (!isPair(raw)) return new InvalidValue();
		const [x, y] = raw;
		return numberIn(x, -2560, 2560) && numberIn(y, -2560, 2560) ? new Shift(x, y) : new InvalidValue();
	}
}

/** 요소의 폭(장면이 받는 캔버스의 px) */
export class ElementWidth {
	declare private readonly nominal: void;
	private constructor(readonly px: number) {}

	static parse(raw: unknown): ElementWidth | InvalidValue {
		return numberIn(raw, 1, 2560) ? new ElementWidth(raw) : new InvalidValue();
	}
}

/** 두 단의 비율. 화면에 놓인 차례(왼쪽, 오른쪽)다 */
export class ColumnShares {
	declare private readonly nominal: void;
	private constructor(
		readonly left: number,
		readonly right: number
	) {}

	static parse(raw: unknown): ColumnShares | InvalidValue {
		if (!isPair(raw)) return new InvalidValue();
		const [left, right] = raw;
		return numberIn(left, 1, 99) && numberIn(right, 1, 99) ? new ColumnShares(left, right) : new InvalidValue();
	}
}

// ---------- 요소의 자리 ----------

/** 내용 칸의 자리. 구간의 props 에서 시작하는 JSON 포인터를 토막으로 나눈 것이다 */
export class FieldPath {
	declare private readonly nominal: void;
	private constructor(readonly parts: readonly string[]) {}

	static parse(raw: unknown): FieldPath | InvalidValue {
		if (typeof raw !== 'string' || !/^(?:\/(?:[^~/]|~[01])*)+$/.test(raw)) return new InvalidValue();
		return new FieldPath(raw.slice(1).split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~')));
	}
}

/** 장면 안의 자식 차례. 장면 자리에서 시작해 요소 자식만 1부터 센다 */
export class ChildOrder {
	declare private readonly nominal: void;
	private constructor(readonly steps: readonly number[]) {}

	static parse(raw: unknown): ChildOrder | InvalidValue {
		if (typeof raw !== 'string' || !/^[1-9]\d*(?:\/[1-9]\d*)*$/.test(raw)) return new InvalidValue();
		return new ChildOrder(raw.split('/').map(Number));
	}
}

const TEXT_LENGTH = 80;

/** 화면에 보이지 않는 글자를 뺀 글. 장면이 줄바꿈을 막거나 허락하려고 그릴 때 끼우는 것이라 내용의 글에는 없다 */
export const withoutUnseen = (text: string): string => text.replace(/[\u00AD\u200B-\u200D\u2060]+/g, '');

/** 요소가 보이는 글의 앞 80자. 보이지 않는 글자를 빼고 빈칸은 하나로 줄여, 적어 둔 글과 화면의 글을 같은 꼴로 견준다 */
export class ElementText {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	/** 덱에 적은 글 */
	static parse(raw: unknown): ElementText | InvalidValue {
		if (typeof raw !== 'string' || [...raw].length > TEXT_LENGTH) return new InvalidValue();
		return ElementText.of(raw) ?? new InvalidValue();
	}

	/** 화면이나 내용의 글. 빈 글이면 null 이다 */
	static of(raw: string): ElementText | null {
		const plain = withoutUnseen(raw).replace(/\s+/g, ' ').trim();
		// 80자가 못 되면 나누지 않는다. 진행도마다 화면의 글을 모두 읽는다
		const text = plain.length <= TEXT_LENGTH ? plain : [...plain].slice(0, TEXT_LENGTH).join('').trimEnd();
		return text === '' ? null : new ElementText(text);
	}
}

/** 요소의 이름. 소문자로 견준다 */
export class TagName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): TagName | InvalidValue {
		return typeof raw === 'string' && /^[a-z][a-z0-9-]*$/i.test(raw) ? new TagName(raw.toLowerCase()) : new InvalidValue();
	}
}

/** 같은 부모 안에서 태그가 같은 요소의 수 */
export class SiblingCount {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): SiblingCount | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 1 ? new SiblingCount(raw) : new InvalidValue();
	}
}

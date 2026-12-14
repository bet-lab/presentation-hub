// 구간의 props 와 그 안의 값, 장면이 선언한 칸의 이름과 값의 범위, 전환의 매개변수.

import { InvalidValue } from './deck-id.values.ts';
import type { Position } from './progress.values.ts';

/** JSON 으로 쓰고 읽을 수 있는 값 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** 배열이 아닌 JSON 객체인지. 이 슬라이스의 값 클래스와 경계가 함께 쓴다 */
export const isJsonObject = (raw: unknown): raw is JsonObject => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

/**
 * 값 안에서 유한하지 않은 수(Infinity, -Infinity, NaN)의 자리. 자리마다 그 값에서 센 열쇠와 번호를 차례로 적는다(값 자체면 []).
 * JSON 글의 1e400 같은 수는 Infinity 로 읽히고, 다시 쓰면 null 이 된다. 덱을 읽는 경계와 덱을 쓰는 함수가 함께 쓴다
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
	return isJsonObject(value) ? Object.entries(value) : [];
};

// scene-kit 의 매체 참조 꼴(media.ts 의 MEDIA_REF)과 같다
const MEDIA_REF = /^media:[0-9a-f]{64}$/;

/** 장면이 선언한 칸의 이름. props 의 열쇠다 */
export class FieldName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	/** 칸 이름은 아무 글이어도 된다(JSON 객체의 열쇠) */
	static of(text: string): FieldName {
		return new FieldName(text);
	}

	equals(other: FieldName): boolean {
		return this.text === other.text;
	}
}

/** props 안의 값 하나. 무엇이어야 하는지는 그 칸의 선언이 정한다 */
export class PropValue {
	declare private readonly nominal: void;
	private constructor(readonly json: JsonValue) {}

	static of(json: JsonValue): PropValue {
		return new PropValue(json);
	}

	isText(): boolean {
		return typeof this.json === 'string';
	}

	isMediaRef(): boolean {
		return typeof this.json === 'string' && MEDIA_REF.test(this.json);
	}

	/** 배열이면 그 항목들, 아니면 null */
	items(): readonly PropValue[] | null {
		return Array.isArray(this.json) ? this.json.map((item) => new PropValue(item)) : null;
	}
}

/** 수 칸의 범위. 적지 않은 끝은 열려 있다 */
export class NumberBounds {
	declare private readonly nominal: void;
	private constructor(
		readonly min: number | null,
		readonly max: number | null
	) {}

	static parse(min: number | null, max: number | null): NumberBounds | InvalidValue {
		if (min !== null && max !== null && min > max) return new InvalidValue();
		return new NumberBounds(min, max);
	}

	/** 유한한 수이고 범위 안이다 */
	admits(value: PropValue): boolean {
		const n = value.json;
		if (typeof n !== 'number' || !Number.isFinite(n)) return false;
		return (this.min === null || n >= this.min) && (this.max === null || n <= this.max);
	}
}

/** 고를 수 있는 글. 하나 이상이고 겹치지 않는다 */
export class Choices {
	declare private readonly nominal: void;
	private constructor(readonly options: readonly string[]) {}

	static parse(options: readonly string[]): Choices | InvalidValue {
		if (options.length === 0 || new Set(options).size !== options.length) return new InvalidValue();
		return new Choices([...options]);
	}

	admits(value: PropValue): boolean {
		const text = value.json;
		return typeof text === 'string' && this.options.includes(text);
	}
}

/** 구간의 props. JSON 객체이고, 열쇠의 차례는 파일에 적힌 차례다 */
export class Props {
	declare private readonly nominal: void;
	private constructor(readonly json: JsonObject) {}

	static parse(raw: unknown): Props | InvalidValue {
		return isJsonObject(raw) ? new Props(raw) : new InvalidValue();
	}

	/** 적힌 열쇠. 객체 자기 것만 본다(__proto__ 같은 열쇠도 제 칸이다) */
	names(): readonly FieldName[] {
		return Object.keys(this.json).map((key) => FieldName.of(key));
	}

	/** 그 칸의 값. 없으면 null */
	get(name: FieldName): PropValue | null {
		return Object.hasOwn(this.json, name.text) ? PropValue.of(this.json[name.text] ?? null) : null;
	}
}

/** 전환의 매개변수. 무엇이 드는지는 전환을 그리는 쪽이 정한다 */
export class TransitionParams {
	declare private readonly nominal: void;
	private constructor(readonly json: JsonObject) {}

	static parse(raw: unknown): TransitionParams | InvalidValue {
		return isJsonObject(raw) ? new TransitionParams(raw) : new InvalidValue();
	}
}

/** props 안의 자리. 칸 이름과 목록 안의 자리를 차례로 적는다 */
export class PropPath {
	declare private readonly nominal: void;
	private constructor(readonly steps: readonly (string | number)[]) {}

	/** 칸 하나 */
	static field(name: FieldName): PropPath {
		return new PropPath([name.text]);
	}

	/** 목록 안의 항목 */
	item(at: Position): PropPath {
		return new PropPath([...this.steps, at.index]);
	}
}

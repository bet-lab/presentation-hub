// 구간의 props 와 그 안의 값, 장면이 선언한 칸의 이름과 값의 범위, 전환의 매개변수.

import { InvalidValue } from './deck-id.values.ts';
import type { Position } from './progress.values.ts';

/** JSON 으로 쓰고 읽을 수 있는 값 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** 배열이 아닌 JSON 객체인지. 이 슬라이스의 값 클래스와 경계가 함께 쓴다 */
export const isJsonObject = (raw: unknown): raw is JsonObject => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

/**
 * 덱 값 하나(props 의 칸에 적은 값, 전환 매개변수의 값)가 배열과 객체를 겹칠 수 있는 깊이.
 * 그보다 깊이 겹친 값은 덱을 JSON 으로 쓰고 옮기는 쪽이 받지 못할 수 있어 읽을 때 거절한다
 */
export const MAX_NESTING = 64;

/**
 * 값 하나를 훑어 본 것. nonFinite 는 유한하지 않은 수(Infinity, -Infinity, NaN)의 자리들이고, tooDeep 은 MAX_NESTING 보다
 * 깊이 겹친 배열·객체 가운데 처음 만난 것의 자리다(없으면 비어 있다). 자리마다 그 값에서 센 열쇠와 번호를 차례로 적는다(값 자체면 []).
 * 너무 깊은 자리 아래로는 내려가지 않는다. JSON 글의 1e400 같은 수는 Infinity 로 읽히고, 다시 쓰면 null 이 된다. 덱을 읽는 경계와 덱을 쓰는 함수가 함께 쓴다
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

	/** true 나 false 만이다. 0, "true", null 을 바꿔 읽지 않는다 */
	isBoolean(): boolean {
		return typeof this.json === 'boolean';
	}

	isMediaRef(): boolean {
		return typeof this.json === 'string' && MEDIA_REF.test(this.json);
	}

	/** 도착 화면은 0 이고 나머지는 이 구간의 멈춤점 개수까지다. */
	isBeat(beats: readonly unknown[]): boolean {
		return typeof this.json === 'number' && Number.isInteger(this.json) && this.json >= 0 && this.json <= beats.length;
	}

	/** 판별값은 선언한 갈래의 이름과 일치하는 글이어야 한다. */
	isName(name: FieldName): boolean {
		return this.json === name.text;
	}

	/** 객체이면 안쪽 열쇠를 칸 표와 같은 규칙으로 꺼낸다. */
	asProps(): Props | null {
		const props = Props.parse(this.json);
		return props instanceof InvalidValue ? null : props;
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

	/** 갈래 안의 칸이나 판별 열쇠로 내려간다. */
	child(name: FieldName): PropPath {
		return new PropPath([...this.steps, name.text]);
	}

	/** 목록 안의 항목 */
	item(at: Position): PropPath {
		return new PropPath([...this.steps, at.index]);
	}
}

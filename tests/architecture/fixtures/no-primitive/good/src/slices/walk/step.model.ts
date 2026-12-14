import type { Size } from './size.values.ts';

// 같은 인자로 되돌아오는 재귀 타입.
export interface Step<T> {
	head: T;
	tail?: Step<T>;
}

// 두 선언이 번갈아 펼쳐진다
export interface Ring<T> {
	link?: Link<T>;
}
export interface Link<T> {
	ring?: Ring<T>;
	at: T;
}

export type Trail<T> = { head: T; rest?: Trail<T> };
export type Nest<T> = readonly (T | Nest<T>)[];

// 값 클래스를 담은 매핑 타입과 상속은 원시 타입이 아니다
export interface Held extends Record<'width', Size> {}
export type Bounds = Readonly<{ lo: Size; hi: Size }>;

export class Walk {
	declare private readonly nominal: void;
	constructor(
		readonly step: Step<Size>,
		readonly ring: Ring<Size>,
		readonly trail: Trail<Size>
	) {}
}

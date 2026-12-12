import type { Size } from './size.values.ts';

// 제 인자를 키우며 다시 펼쳐지는 재귀 타입. 펼칠 때마다 새 타입이 생긴다.
export interface Step<T> {
	head: T;
	tail?: Step<readonly T[]>;
}

// 두 선언이 번갈아 펼쳐진다
export interface Ring<T> {
	link?: Link<readonly T[]>;
}
export interface Link<T> {
	ring?: Ring<T>;
	at: T;
}

export type Trail<T> = { head: T; rest?: Trail<readonly T[]> };
export type Nest<T> = readonly Nest<readonly T[]>[];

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

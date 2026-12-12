// 비공개 표식과 boolean 하나. 값의 범위를 감싼 것이다.
export class Visible {
	declare private readonly nominal: void;
	constructor(readonly value: boolean) {}
}

// 문자열 union 하나를 감싼 값
export class LengthUnit {
	declare private readonly nominal: void;
	readonly value: 'px' | '%';

	constructor(value: 'px' | '%') {
		this.value = value;
	}
}

// 필드가 여럿인 값은 union 을 감싼 값 클래스를 필드로 갖는다
export class Length {
	declare private readonly nominal: void;
	constructor(
		readonly amount: number,
		readonly unit: LengthUnit
	) {}
}

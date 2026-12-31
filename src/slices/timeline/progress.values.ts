// 펴기가 다루는 수: 진행도와 그 범위, 시간(ms), 움직임의 진행 t, 목록 안의 자리, 쪽 번호.

/** 값의 꼴이 맞지 않다. 이 슬라이스의 값 클래스가 함께 쓴다 */
export class InvalidValue {
	declare private readonly nominal: void;
}

const finite = (raw: unknown): raw is number => typeof raw === 'number' && Number.isFinite(raw);

/** 장면의 진행도. 0 이상 1 이하 */
export class Progress {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): Progress | InvalidValue {
		return finite(raw) && raw >= 0 && raw <= 1 ? new Progress(raw) : new InvalidValue();
	}

	equals(other: Progress): boolean {
		return this.value === other.value;
	}

	isAfter(other: Progress): boolean {
		return this.value > other.value;
	}

	/** 이 진행도에서 to 까지 share 만큼 간 진행도. share 가 0 이면 이 값, 1 이면 to 와 같다 */
	toward(to: Progress, share: Fraction): Progress {
		const value = this.value * (1 - share.value) + to.value * share.value;
		return new Progress(Math.min(1, Math.max(0, value)));
	}
}

/** 구간이 쓰는 진행도의 범위. 시작이 끝보다 크지 않다 */
export class ProgressRange {
	declare private readonly nominal: void;
	private constructor(
		readonly start: Progress,
		readonly end: Progress
	) {}

	static parse(rawStart: unknown, rawEnd: unknown): ProgressRange | InvalidValue {
		const start = Progress.parse(rawStart);
		const end = Progress.parse(rawEnd);
		if (start instanceof InvalidValue || end instanceof InvalidValue || start.isAfter(end)) return new InvalidValue();
		return new ProgressRange(start, end);
	}

	/** range 를 적지 않은 구간의 범위 [0, 1] */
	static full(): ProgressRange {
		const range = ProgressRange.parse(0, 1);
		if (range instanceof InvalidValue) throw new Error('[0, 1] 은 진행도 범위다');
		return range;
	}
}

/**
 * 시간(ms). 덱과 장면 메타에 적는 길이는 0 이상 Number.MAX_SAFE_INTEGER 이하다. 상한이 있어 이동 시간을 더한
 * 기준 시각이 무한대가 되지 않는다(합은 상한을 넘을 수 있지만 유한하다)
 */
export class Millis {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): Millis | InvalidValue {
		return finite(raw) && raw >= 0 && raw <= Number.MAX_SAFE_INTEGER ? new Millis(raw) : new InvalidValue();
	}

	/** 코드에 적은 기본값. 0 이상 Number.MAX_SAFE_INTEGER 이하가 아니면 그 코드의 결함이다 */
	static of(raw: number): Millis {
		const ms = Millis.parse(raw);
		if (ms instanceof InvalidValue) throw new RangeError(`시간(ms)은 0 이상 Number.MAX_SAFE_INTEGER 이하다: ${raw}`);
		return ms;
	}

	static zero(): Millis {
		return new Millis(0);
	}

	plus(other: Millis): Millis {
		return new Millis(this.value + other.value);
	}
}

/** 움직임이 지난 정도 t. 0 이상 1 이하 */
export class Fraction {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	/** 0 과 1 사이로 자른다. NaN 은 자를 수 없다 */
	static clamp(raw: number): Fraction | InvalidValue {
		return Number.isNaN(raw) ? new InvalidValue() : new Fraction(Math.min(1, Math.max(0, raw)));
	}

	static of(raw: number): Fraction {
		const t = Fraction.clamp(raw);
		if (t instanceof InvalidValue) throw new RangeError('t 는 수다');
		return t;
	}
}

/** 목록 안의 자리(0부터). 구간 번호와 정지 자리 번호가 이것이다 */
export class Position {
	declare private readonly nominal: void;
	private constructor(readonly index: number) {}

	/** 목록의 항목마다 그 자리를 붙인다 */
	static each<T>(items: readonly T[]): (readonly [T, Position])[] {
		return items.map((item, index) => [item, new Position(index)] as const);
	}
}

/** 쪽 번호(1부터). 덱의 구간 차례를 센 수라, 쪽 틀을 끈 구간도 제 번호를 차지한다 */
export class PageNumber {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): PageNumber | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0 ? new PageNumber(raw) : new InvalidValue();
	}

	at(segment: Position): PageNumber {
		return new PageNumber(this.value + segment.index);
	}
}

// 재생이 다루는 수: 이동 시간과 대기 시간(ms), 시계의 지금 시각(ms), 장면 시각(초), 움직임이 지난 정도 t, 정지 자리·구간·이동의 번호.
// 재생은 시계를 읽지 않는다. 지금 시각은 tick 사건으로만 들어온다.

/** 값의 꼴이 맞지 않다. 이 슬라이스의 값 클래스가 함께 쓴다 */
export class InvalidValue {
	declare private readonly nominal: void;
}

const finite = (raw: unknown): raw is number => typeof raw === 'number' && Number.isFinite(raw);
const count = (raw: unknown): raw is number => typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0;

/** 시간의 길이(ms). 0 이상의 유한한 수다 */
export class Millis {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): Millis | InvalidValue {
		return finite(raw) && raw >= 0 ? new Millis(raw) : new InvalidValue();
	}

	/** earlier 에서 later 까지 지난 시간. later 가 이르면 0 이고, 너무 커서 무한대가 되면 가장 큰 유한한 수로 자른다 */
	static between(earlier: number, later: number): Millis {
		return new Millis(Math.min(Number.MAX_VALUE, Math.max(0, later - earlier)));
	}

	atLeastOneSecond(): Millis {
		return this.value >= 1000 ? this : new Millis(1000);
	}

	isZero(): boolean {
		return this.value === 0;
	}
}

/** 시계의 한 때(ms). 무대가 tick 으로 넘긴 수이고, 뜻은 서로의 차이만 있다 */
export class Instant {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): Instant | InvalidValue {
		return finite(raw) ? new Instant(raw) : new InvalidValue();
	}

	/** earlier 에서 이때까지 지난 시간. 이때가 earlier 보다 이르면 0 이다 */
	since(earlier: Instant): Millis {
		return Millis.between(earlier.value, this.value);
	}

	/** 둘 가운데 늦은 때 */
	latest(other: Instant): Instant {
		return other.value > this.value ? other : this;
	}
}

/** 장면 시각(초). 0 이상의 유한한 수다. 정지 자리의 기준 시각과 장면에 넘기는 time 이 이것이다 */
export class SceneTime {
	declare private readonly nominal: void;
	private constructor(readonly seconds: number) {}

	static parse(raw: unknown): SceneTime | InvalidValue {
		return finite(raw) && raw >= 0 ? new SceneTime(raw) : new InvalidValue();
	}

	/** 이 시각에서 elapsed 만큼 흐른 시각 */
	after(elapsed: Millis): SceneTime {
		return new SceneTime(Math.min(Number.MAX_VALUE, this.seconds + elapsed.value / 1000));
	}
}

/** 움직임이 시간으로 지난 정도 t(이징 전). 0 이상 1 이하다 */
export class Fraction {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): Fraction | InvalidValue {
		return finite(raw) && raw >= 0 && raw <= 1 ? new Fraction(raw) : new InvalidValue();
	}

	static none(): Fraction {
		return new Fraction(0);
	}

	static whole(): Fraction {
		return new Fraction(1);
	}

	/** dur 동안의 움직임이 elapsed 만큼 지난 정도. dur 가 0 이면 나누지 않고 다 지난 것(1)으로 본다 */
	static of(elapsed: Millis, dur: Millis): Fraction {
		return dur.isZero() ? new Fraction(1) : new Fraction(Math.min(1, elapsed.value / dur.value));
	}

	isWhole(): boolean {
		return this.value === 1;
	}
}

/** 정지 자리 번호(0부터) */
export class StopIndex {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): StopIndex | InvalidValue {
		return count(raw) ? new StopIndex(raw) : new InvalidValue();
	}

	static first(): StopIndex {
		return new StopIndex(0);
	}

	next(): StopIndex {
		return new StopIndex(this.value + 1);
	}

	/** 앞 자리. 첫 자리면 null 이다 */
	previous(): StopIndex | null {
		return this.value === 0 ? null : new StopIndex(this.value - 1);
	}

	is(other: StopIndex): boolean {
		return this.value === other.value;
	}
}

/** 구간 번호(0부터) */
export class SegmentIndex {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): SegmentIndex | InvalidValue {
		return count(raw) ? new SegmentIndex(raw) : new InvalidValue();
	}

	is(other: SegmentIndex): boolean {
		return this.value === other.value;
	}
}

/** 이동 번호. 처음 상태가 0 이고, 이동(앞으로 가기, 건너뛰기)마다 하나씩 오른다. 무대의 준비됨이 이 번호로 묶인다 */
export class MoveNumber {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): MoveNumber | InvalidValue {
		return count(raw) ? new MoveNumber(raw) : new InvalidValue();
	}

	static start(): MoveNumber {
		return new MoveNumber(0);
	}

	next(): MoveNumber {
		return new MoveNumber(this.value + 1);
	}

	is(other: MoveNumber): boolean {
		return this.value === other.value;
	}
}

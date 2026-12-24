// 덱 파일 안의 수: 진행도와 그 범위, 시간(ms), 씨앗, 논리 캔버스, 목록 안의 자리.
import { InvalidValue } from './deck-id.values.ts';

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

	isBefore(other: Progress): boolean {
		return this.value < other.value;
	}

	isAfter(other: Progress): boolean {
		return this.value > other.value;
	}
}

/** 구간이 쓰는 진행도의 범위. 시작이 끝보다 크지 않다. 시작과 끝이 같은 범위(한 자리에 머무는 구간)도 받는다 */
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

	/** 시작과 같은 진행도. 그 자리는 도착 화면이다 */
	startsAt(at: Progress): boolean {
		return at.equals(this.start);
	}

	/** 시작 이상 끝 이하 */
	contains(at: Progress): boolean {
		return !at.isBefore(this.start) && !at.isAfter(this.end);
	}
}

/** 시간(ms). 0 이상 Number.MAX_SAFE_INTEGER 이하다. 상한이 있어 이동 시간을 더한 기준 시각이 무한대가 되지 않는다 */
export class Millis {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): Millis | InvalidValue {
		return finite(raw) && raw >= 0 && raw <= Number.MAX_SAFE_INTEGER ? new Millis(raw) : new InvalidValue();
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

	equals(other: Canvas): boolean {
		return this.width === other.width && this.height === other.height;
	}
}

/** 목록 안의 자리(0부터). 검사가 찾은 자리를 파일의 JSON 포인터로 옮길 때 쓴다 */
export class Position {
	declare private readonly nominal: void;
	private constructor(readonly index: number) {}

	/** 목록의 항목마다 그 자리를 붙인다 */
	static each<T>(items: readonly T[]): (readonly [T, Position])[] {
		return items.map((item, index) => [item, new Position(index)] as const);
	}
}

// 매체 응답이 보낼 바이트의 범위와 매체 크기. Range 머리를 읽어 이 가운데 하나를 고르는 일은 byte-range.wire.ts 가 한다.

/** 전체를 보낸다(200) */
export class WholeBody {
	declare private readonly nominal: void;
}

/** 파일 안에서 시작하는 범위가 없다(416). 크기를 알린다 */
export class UnsatisfiableRange {
	declare private readonly nominal: void;
	private constructor(readonly size: number) {}

	static of(size: ByteSize): UnsatisfiableRange {
		return new UnsatisfiableRange(size.bytes);
	}
}

/** 보낼 범위(206). start 와 end 는 0 에서 센 바이트 자리이고 end 를 넣는다 */
export class PartialBody {
	declare private readonly nominal: void;
	private constructor(
		readonly start: number,
		readonly end: number,
		readonly size: number
	) {}

	static within(size: ByteSize, start: number, end: number): PartialBody {
		return new PartialBody(start, Math.min(end, size.bytes - 1), size.bytes);
	}

	get length(): number {
		return this.end - this.start + 1;
	}
}

export class InvalidByteSize {
	declare private readonly nominal: void;
}

/** 매체 파일의 크기(바이트) */
export class ByteSize {
	declare private readonly nominal: void;
	private constructor(readonly bytes: number) {}

	static parse(bytes: number): ByteSize | InvalidByteSize {
		return Number.isSafeInteger(bytes) && bytes >= 0 ? new ByteSize(bytes) : new InvalidByteSize();
	}
}

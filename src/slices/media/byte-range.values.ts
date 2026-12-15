// 매체 응답이 보낼 바이트의 범위. Range 머리(RFC 9110 14.1)를 매체 크기에 맞춰 읽는다.
// 받는 것은 바이트 범위 하나다. 읽지 못하는 머리와 범위 여럿은 무시하고 전체를 보낸다(그렇게 해도 된다고 RFC 가 적는다).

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

// bytes=<처음>-<끝>, bytes=<처음>-, bytes=-<끝에서 센 길이>. 단위와 = 사이의 빈칸만 받는다
const SINGLE = /^bytes\s*=\s*(\d*)-(\d*)\s*$/i;

// 숫자만 든 글이라 아주 길어도 수(커서 무한대가 되어도)로 읽힌다. 크기와 견주어 자르므로 정확하지 않아도 된다
const toIndex = (digits: string): number | null => (digits === '' ? null : Number(digits));

/** 요청의 Range 머리(없으면 null)를 이 크기의 매체에 대어 보낼 것을 정한다 */
export function readRange(header: string | null, size: ByteSize): WholeBody | PartialBody | UnsatisfiableRange {
	if (header === null) return new WholeBody();
	const found = SINGLE.exec(header);
	if (found === null) return new WholeBody();
	const [, first = '', last = ''] = found;
	const start = toIndex(first);
	const end = toIndex(last);
	// 끝에서 센 길이: 마지막 n 바이트. 0 바이트를 달라는 것은 들어줄 수 없다
	if (start === null) {
		if (end === null) return new WholeBody();
		if (end === 0 || size.bytes === 0) return UnsatisfiableRange.of(size);
		return PartialBody.within(size, Math.max(0, size.bytes - end), size.bytes - 1);
	}
	if (end !== null && end < start) return new WholeBody();
	if (start >= size.bytes) return UnsatisfiableRange.of(size);
	return PartialBody.within(size, start, end ?? size.bytes - 1);
}

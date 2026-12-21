// 발표자 보기의 부트 값에만 나오는 값. 원시값은 parse 로만 들어오고, 생성자는 닫혀 있다.

/** 읽지 못한 값. 예상된 실패이므로 던지지 않고 돌려준다 */
export class InvalidValue {
	declare private readonly nominal: void;
}

/** 덱 제목. 비지 않은 글이다(덱 검사가 빈 제목을 거절한다) */
export class DeckTitle {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): DeckTitle | InvalidValue {
		return typeof raw === 'string' && raw.trim() !== '' ? new DeckTitle(raw) : new InvalidValue();
	}
}

/** 덱의 논리 캔버스. 16:9(1280×720) 또는 16:10(1280×800) 이다 */
export class CanvasShape {
	declare private readonly nominal: void;
	private constructor(
		readonly w: number,
		readonly h: number
	) {}

	static parse(raw: unknown): CanvasShape | InvalidValue {
		if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return new InvalidValue();
		const w: unknown = Reflect.get(raw, 'w');
		const h: unknown = Reflect.get(raw, 'h');
		if (Object.keys(raw).length !== 2 || w !== 1280 || (h !== 720 && h !== 800)) return new InvalidValue();
		return new CanvasShape(w, h);
	}
}

const wholeNumber = (raw: unknown): raw is number => typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0;

/** 구간 번호(0부터) */
export class SegmentIndex {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): SegmentIndex | InvalidValue {
		return wholeNumber(raw) ? new SegmentIndex(raw) : new InvalidValue();
	}

	equals(other: SegmentIndex): boolean {
		return this.value === other.value;
	}
}

/** 구간 안의 자리. 0 은 도착 화면, k 는 k 번째 멈춤점이다 */
export class BeatIndex {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): BeatIndex | InvalidValue {
		return wholeNumber(raw) ? new BeatIndex(raw) : new InvalidValue();
	}
}

/** 발표자 노트 한 칸. 비지 않은 글이다 */
export class NoteText {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): NoteText | InvalidValue {
		return typeof raw === 'string' && raw.trim() !== '' ? new NoteText(raw) : new InvalidValue();
	}
}

/** 지금 화면과 다음 화면을 그릴 덱 카드의 문서 주소. 발표자 보기 문서와 출처가 같다 */
export class FrameAddress {
	declare private readonly nominal: void;
	private constructor(readonly href: string) {}

	/** 구운 파일의 틀은 발표자 보기를 띄운 같은 문서다. 발표자 해시는 남기지 않는다. */
	static baked(base: string): FrameAddress {
		const url = new URL(base);
		url.hash = '';
		return new FrameAddress(url.href);
	}

	static parse(raw: unknown, base: string): FrameAddress | InvalidValue {
		if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return new InvalidValue();
		try {
			const url = new URL(raw, base);
			return url.origin === new URL(base).origin ? new FrameAddress(url.href) : new InvalidValue();
		} catch {
			return new InvalidValue();
		}
	}
}

/** 부트 값의 틀린 칸 이름 */
export class FieldName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(text: string): FieldName {
		return new FieldName(text);
	}
}

/** 덱 파일에서 찾은 것의 글 하나(규칙, 자리, 글) */
export class IssueText {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): IssueText | InvalidValue {
		return typeof raw === 'string' ? new IssueText(raw) : new InvalidValue();
	}
}

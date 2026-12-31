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

/** 쪽 틀을 숨긴 장에도 번호로 갈 수 있게 발표 순번과 따로 둔다. */
export class DisplayPage {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): DisplayPage | InvalidValue {
		return wholeNumber(raw) && raw > 0 ? new DisplayPage(raw) : new InvalidValue();
	}
}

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

/** 정지 자리의 원래 구간과 그 구간 안에서의 진행도. 판이 다른 자리 번호로 대체하지 않는다. */
export class StopAnchor {
	declare private readonly nominal: void;
	private constructor(readonly id: string, readonly progress: number) {}

	static parse(raw: unknown): StopAnchor | InvalidValue {
		if (typeof raw !== 'object' || raw === null || Object.keys(raw).length !== 2) return new InvalidValue();
		const id: unknown = Reflect.get(raw, 'id');
		const progress: unknown = Reflect.get(raw, 'progress');
		return typeof id === 'string' && id.length > 0 && typeof progress === 'number' && progress >= 0 && progress <= 1
			? new StopAnchor(id, progress) : new InvalidValue();
	}
}

export class BakedSource {
	declare private readonly nominal: void;
	private constructor(readonly deck: string, readonly revision: string) {}

	static parse(raw: unknown): BakedSource | InvalidValue {
		if (typeof raw !== 'object' || raw === null || Object.keys(raw).length !== 2) return new InvalidValue();
		const deck: unknown = Reflect.get(raw, 'deck');
		const revision: unknown = Reflect.get(raw, 'revision');
		return typeof deck === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(deck)
			&& typeof revision === 'string' && /^[0-9a-f]{64}$/.test(revision)
			? new BakedSource(deck, revision) : new InvalidValue();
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

/** 발표자 문서가 실제로 연 덱의 파일 태그와, 라이브에서 노트 외 입력을 대조할 서명 */
export class NoteSource {
	declare private readonly nominal: void;
	private constructor(readonly tag: string, readonly screen: string | null) {}

	static parse(tag: unknown, screen?: unknown): NoteSource | InvalidValue {
		if (typeof tag !== 'string' || !/^"[0-9a-f]{64}"$/.test(tag)) return new InvalidValue();
		if (screen !== undefined && (typeof screen !== 'string' || !/^[0-9a-f]{64}$/.test(screen))) return new InvalidValue();
		return new NoteSource(tag, screen ?? null);
	}
}

/** 요청을 보낼 때 대조할 구간의 그림이다. 노트를 고치거나 자리를 옮겨도 처음 연 그림을 쓴다. */
export class RequestPictures {
	declare private readonly nominal: void;
	private constructor(private readonly pictures: ReadonlyMap<string, string>) {}

	static parse(raw: unknown): RequestPictures | InvalidValue {
		if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return new InvalidValue();
		const pictures = new Map<string, string>();
		for (const [id, picture] of Object.entries(raw)) {
			if (!id || typeof picture !== 'string' || !/^[0-9a-f]{64}$/.test(picture)) return new InvalidValue();
			pictures.set(id, picture);
		}
		return new RequestPictures(pictures);
	}

	get(segment: string): string | undefined {
		return this.pictures.get(segment);
	}
}

/** 문서와 출처가 같은 절대 경로면 그 주소, 아니면 null */
const ownPath = (raw: unknown, base: string): string | null => {
	if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return null;
	try {
		const url = new URL(raw, base);
		return url.origin === new URL(base).origin ? url.href : null;
	} catch {
		return null;
	}
};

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
		const href = ownPath(raw, base);
		return href === null ? new InvalidValue() : new FrameAddress(href);
	}
}

/**
 * 정지 자리 그림의 주소 틀. 발표자 보기 문서와 출처가 같은 경로이고, 자리 번호(0부터)가 들어갈 곳을 {at} 으로 적는다.
 * 문서를 만든 세대와 비교 입력이 들어 있어, 덱이 바뀌면 서버가 새 판의 그림 대신 409 로 답한다
 */
export class PictureAddress {
	declare private readonly nominal: void;
	private constructor(
		private readonly before: string,
		private readonly after: string
	) {}

	static parse(raw: unknown, base: string): PictureAddress | InvalidValue {
		if (typeof raw !== 'string' || ownPath(raw, base) === null) return new InvalidValue();
		const [before, after, ...more] = raw.split('{at}');
		if (before === undefined || after === undefined || more.length > 0) return new InvalidValue();
		return new PictureAddress(new URL(before, base).href, after);
	}

	of(at: number): string {
		return this.before + String(at) + this.after;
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

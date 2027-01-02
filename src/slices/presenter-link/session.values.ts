// 발표 화면과 발표자 보기가 주고받는 값의 최소 단위. 원시값은 parse 로만 들어오고, 생성자는 닫혀 있다.

// 거절한 값. 예상된 실패이므로 던지지 않고 돌려준다.
export class InvalidToken {
	declare private readonly nominal: void;
}

export class InvalidId {
	declare private readonly nominal: void;
}

export class LoopInterval {
	declare private readonly nominal: void;
	private constructor(readonly seconds: number) {}

	static parse(raw: number): LoopInterval | InvalidNumber {
		return raw > 0 && Number.isFinite(raw * 1000) ? new LoopInterval(raw) : new InvalidNumber();
	}
}

export class InvalidNumber {
	declare private readonly nominal: void;
}

// file:// 은 보안 문맥이 아닐 수 있어 randomUUID 를 쓰지 않는다. getRandomValues 는 어디서나 된다.
const randomHex = (bytes: number): string => {
	const buf = new Uint8Array(bytes);
	crypto.getRandomValues(buf);
	return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
};

const TOKEN = /^[0-9a-f]{32}$/;

/** 발표 한 번을 가리키는 토큰. 주소 해시에 실려 새로고침과 두 번째 창에서도 같은 세션을 잇는다. */
export class SessionToken {
	declare private readonly nominal: void;
	private constructor(readonly value: string) {}

	static random(): SessionToken {
		return new SessionToken(randomHex(16));
	}

	static parse(raw: string): SessionToken | InvalidToken {
		return TOKEN.test(raw) ? new SessionToken(raw) : new InvalidToken();
	}

	equals(other: SessionToken): boolean {
		return this.value === other.value;
	}
}

// 재시작 번호와 창 id 는 길이만 본다. 만든 쪽이 randomHex 라서 모양은 정해져 있다.
const idLength = (raw: string): boolean => raw.length >= 1 && raw.length <= 64;

/** 열린 발표 문서의 입력 판이다. 박동이나 자리 이동으로 바뀌는 메시지 판과 구분한다. */
export class DeckInput {
	declare private readonly nominal: void;
	private constructor(readonly value: string) {}

	/** 라이브 입력 판의 64자리 소문자 16진수 형식을 검사한다. */
	static parse(raw: string): DeckInput | InvalidId {
		return /^[0-9a-f]{64}$/.test(raw) ? new DeckInput(raw) : new InvalidId();
	}
}

/** 작업 공간의 발표 문서와 발표자 보기에서 노트를 뺀 화면을 대조한다. */
export class DeckScreen {
	declare private readonly nominal: void;
	private constructor(readonly value: string) {}

	static parse(raw: string): DeckScreen | InvalidId {
		return /^[0-9a-f]{64}$/.test(raw) ? new DeckScreen(raw) : new InvalidId();
	}
}

/** 발표 화면이 문서를 불러올 때마다 새로 발급하는 번호 */
export class RestartId {
	declare private readonly nominal: void;
	private constructor(readonly value: string) {}

	static random(): RestartId {
		return new RestartId(randomHex(16));
	}

	static parse(raw: string): RestartId | InvalidId {
		return idLength(raw) ? new RestartId(raw) : new InvalidId();
	}

	equals(other: RestartId): boolean {
		return this.value === other.value;
	}
}

/** 명령을 보낸 발표자 보기 창의 id */
export class WindowId {
	declare private readonly nominal: void;
	private constructor(readonly value: string) {}

	static random(): WindowId {
		return new WindowId(randomHex(16));
	}

	static parse(raw: string): WindowId | InvalidId {
		return idLength(raw) ? new WindowId(raw) : new InvalidId();
	}

	equals(other: WindowId): boolean {
		return this.value === other.value;
	}
}

const wholeNumber = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;

/** 창마다 1 부터 늘어나는 명령 일련번호 */
export class CommandSeq {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: number): CommandSeq | InvalidNumber {
		return wholeNumber(raw) ? new CommandSeq(raw) : new InvalidNumber();
	}

	equals(other: CommandSeq): boolean {
		return this.value === other.value;
	}

	isAfter(other: CommandSeq): boolean {
		return this.value > other.value;
	}
}

/** 멈춤점의 자리와 전체 개수 */
export class StopIndex {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: number): StopIndex | InvalidNumber {
		return wholeNumber(raw) ? new StopIndex(raw) : new InvalidNumber();
	}

	/** 덱의 첫 정지 자리(0) */
	static first(): StopIndex {
		return new StopIndex(0);
	}

	/** 정지 자리가 total 개인 덱 안의 자리다 */
	isWithin(total: StopIndex): boolean {
		return this.value < total.value;
	}
}

/** 발표 화면이 상태를 낼 때마다 늘리는 판 번호 */
export class Revision {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: number): Revision | InvalidNumber {
		return wholeNumber(raw) ? new Revision(raw) : new InvalidNumber();
	}

	isAfter(other: Revision): boolean {
		return this.value > other.value;
	}
}

/** 정지 자리의 구간과 진행도. 판이 없는 연결에서도 발표자 문서와 대조한다. */
export class SeenSpot {
	declare private readonly nominal: void;
	private constructor(readonly id: string, readonly progress: number, readonly from: StopIndex | null) {}

	static parse(raw: { id: string; progress: number; from?: number | undefined }, at: StopIndex): SeenSpot | InvalidNumber {
		const from = raw.from === undefined ? null : StopIndex.parse(raw.from);
		if (from instanceof InvalidNumber || (from && from.value + 1 !== at.value)) return new InvalidNumber();
		return raw.id.length && Number.isFinite(raw.progress) && raw.progress >= 0 && raw.progress <= 1
			? new SeenSpot(raw.id, raw.progress, from) : new InvalidNumber();
	}
}

/** 확대의 차례. 확대하거나 되돌리거나, 고르던 것이 무효가 될 때마다 발표 화면이 올린다. 명령이 앞 차례의 것이면 늦은 것이다 */
export class ZoomTurn {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: number): ZoomTurn | InvalidNumber {
		return wholeNumber(raw) ? new ZoomTurn(raw) : new InvalidNumber();
	}
}

/** 확대해 보는 영역(덱 캔버스 px). 캔버스 안에 드는지는 발표 화면이 맞춘다 */
export class ZoomArea {
	declare private readonly nominal: void;
	private constructor(readonly x: number, readonly y: number, readonly w: number, readonly h: number) {}

	static parse({ x, y, w, h }: { x: number; y: number; w: number; h: number }): ZoomArea | InvalidNumber {
		return [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0 ? new ZoomArea(x, y, w, h) : new InvalidNumber();
	}
}

/** 기준 시각(초) */
export class SceneTime {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: number): SceneTime | InvalidNumber {
		return Number.isFinite(raw) ? new SceneTime(raw) : new InvalidNumber();
	}
}

/** 발표 화면이 잰 경과 시간(ms) */
export class Elapsed {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: number): Elapsed | InvalidNumber {
		return Number.isFinite(raw) && raw >= 0 ? new Elapsed(raw) : new InvalidNumber();
	}
}

/** 발표 화면이 아직 시간을 재지 않는다 */
export class ClockWaiting {
	declare private readonly nominal: void;
}

/** 발표자가 슬라이드에서 짚은 점. 오른쪽과 아래쪽 경계는 덱 크기를 아는 발표 화면에서 확인한다. */
export class TracePoint {
	declare private readonly nominal: void;
	private constructor(readonly x: number, readonly y: number) {}

	static of(x: number, y: number): TracePoint {
		return new TracePoint(x, y);
	}
}

export class DrawingTool {
	declare private readonly nominal: void;
	private constructor(readonly value: 'off' | 'laser' | 'pen') {}

	static of(value: DrawingTool['value']): DrawingTool {
		return new DrawingTool(value);
	}
}

export class TraceAction {
	declare private readonly nominal: void;
	private constructor(readonly value: 'laser' | 'start' | 'add' | 'end' | 'undo' | 'clear' | 'keep') {}

	static of(value: TraceAction['value']): TraceAction {
		return new TraceAction(value);
	}
}

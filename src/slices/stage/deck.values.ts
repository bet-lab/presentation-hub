// 무대의 값. deck 메시지와 테마의 값, 정지 자리와 구간 번호, 쪽 번호와 출처 줄, 글꼴 한도, 실패의 글이다.
import { InvalidValue } from './scene-input.values.ts';

// ---------- deck 메시지와 테마의 값 ----------

// 장면 폴더 이름과 같은 꼴이다. 테마는 커밋에 묶지 않는다
const THEME_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

/** 테마 id. 세대의 themes/<테마 id>/ 폴더 이름이고 장면 폴더 이름과 같은 꼴이다(변형은 `--` 한 번. 예: brand--dark) */
export class ThemeName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): ThemeName | InvalidValue {
		return typeof raw === 'string' && THEME_ID.test(raw) ? new ThemeName(raw) : new InvalidValue();
	}

	/** 허브가 갖고 모든 세대에 실리는 기본 테마 */
	static fallback(): ThemeName {
		return new ThemeName('default');
	}

	is(other: ThemeName): boolean {
		return this.text === other.text;
	}
}

/** 정지 자리 번호. 덱 차례로 0 부터 센다 */
export class StopIndex {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): StopIndex | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? new StopIndex(raw) : new InvalidValue();
	}

	/** 첫 정지 자리 */
	static first(): StopIndex {
		return new StopIndex(0);
	}
}

/** 허브가 넘긴 키나 발표 문서에서 누른 키(물리 키의 code) */
export class KeyCode {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	/**
	 * 받은 글을 그대로 키로 둔다. 값은 보지 않는다: 플레이어가 읽는 키(PLAYER_KEYS)인지는 메시지를 읽는 쪽(message.wire.ts 의
	 * readKey)이 먼저 가리고, 키가 무엇을 할지는 재생(keyCommand)이 정한다
	 */
	static of(text: string): KeyCode {
		return new KeyCode(text);
	}
}

/** 두 장면이 모핑에 쓰겠다고 선언한 이름 */
export class AnchorName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): AnchorName | InvalidValue {
		return typeof raw === 'string' && raw.length > 0 ? new AnchorName(raw) : new InvalidValue();
	}
}

/** 구간 번호. 덱 차례로 0 부터 센다 */
export class SegmentIndex {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): SegmentIndex | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? new SegmentIndex(raw) : new InvalidValue();
	}

	is(other: SegmentIndex): boolean {
		return this.value === other.value;
	}
}

/** 쪽 번호. 덱의 구간 차례를 1 부터 센 수이고, 덱을 편 쪽이 정한다 */
export class PageNumber {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): PageNumber | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 1 ? new PageNumber(raw) : new InvalidValue();
	}

	is(other: PageNumber): boolean {
		return this.value === other.value;
	}
}

/** 쪽 틀에 적는 출처 줄. 덱에 적힌 그대로의 글이고, 비었거나 공백뿐이면 값이 아니다 */
export class SourceText {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): SourceText | InvalidValue {
		return typeof raw === 'string' && raw.trim().length > 0 ? new SourceText(raw) : new InvalidValue();
	}

	is(other: SourceText): boolean {
		return this.text === other.text;
	}
}

/**
 * 0 에서 1 까지의 몫. 정지 자리로 가는 이동이 시간으로 지난 정도, 전환의 t(이징 전과 이징으로 굽힌 뒤), 전환 중에 겹쳐 놓은 구간의
 * 불투명도다
 */
export class Fraction {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): Fraction | InvalidValue {
		return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 1 ? new Fraction(raw) : new InvalidValue();
	}

	/** 유한한 수를 0–1 로 자른 몫. 유한한 수가 아니면 값이 아니다 */
	static clamped(raw: unknown): Fraction | InvalidValue {
		return typeof raw === 'number' && Number.isFinite(raw) ? new Fraction(Math.min(1, Math.max(0, raw))) : new InvalidValue();
	}

	static zero(): Fraction {
		return new Fraction(0);
	}

	static one(): Fraction {
		return new Fraction(1);
	}

	/** 남은 몫(1 에서 뺀 값) */
	complement(): Fraction {
		return new Fraction(1 - this.value);
	}

	/** 이 몫이 start 에서 end 까지를 얼마나 지났는지. start 앞이면 0, end 뒤면 1 이다. start 가 end 보다 작아야 한다 */
	through(start: number, end: number): Fraction {
		if (!(start < end)) throw new RangeError(`start 가 end 보다 작지 않다: ${start}, ${end}`);
		return new Fraction(Math.min(1, Math.max(0, (this.value - start) / (end - start))));
	}
}

/** 이징의 이름. 곡선은 이징 포트가 안다. 무대는 이름을 뜯어보지 않고 그대로 넘긴다 */
export class EaseName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): EaseName | InvalidValue {
		return typeof raw === 'string' ? new EaseName(raw) : new InvalidValue();
	}
}

/** 전환 중에 겹쳐 놓은 두 구간의 쌓는 차례. 큰 쪽이 위다 */
export class StackOrder {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static below(): StackOrder {
		return new StackOrder(1);
	}

	static above(): StackOrder {
		return new StackOrder(2);
	}
}

/** 테마 글꼴을 기다리는 한도(ms). 0 이상의 정수다 */
export class FontTimeout {
	declare private readonly nominal: void;
	private constructor(readonly ms: number) {}

	static parse(raw: unknown): FontTimeout | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? new FontTimeout(raw) : new InvalidValue();
	}

	/** 부트 값이 없을 때의 한도. 준비됨의 시간 한도와 같은 15초다 */
	static standard(): FontTimeout {
		return new FontTimeout(15_000);
	}
}

/**
 * 허브 화면이 보낸 덱과 장면 메타 목록. 무대는 뜯어보지 않고 덱을 펴는 함수(배선이 timeline 의 expandDeck 을 넘긴다)에
 * 그대로 넘긴다. 꼴은 그 함수가 본다.
 */
export class DeckSource {
	declare private readonly nominal: void;
	constructor(
		readonly deck: unknown,
		readonly sceneMetas: unknown
	) {}
}

/** 실패를 사람에게 알리는 글 */
export class Detail {
	declare private readonly nominal: void;
	private constructor(readonly text: string, readonly segmentId?: string) {}

	static of(text: string, segmentId?: string): Detail {
		return new Detail(text, segmentId);
	}
}

/** 거절이 가리키는 load 의 칸 이름(scene.js, input.canvas …) */
export class FieldName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(text: string): FieldName {
		return new FieldName(text);
	}
}

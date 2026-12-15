// 무대의 값. deck 메시지와 테마의 값, 정지 자리와 구간 번호, 글꼴 한도, 실패의 글이다.
import { InvalidValue, SCENE_ID } from './scene-input.values.ts';

// ---------- deck 메시지와 테마의 값 ----------

/** 테마 id. 세대의 themes/<테마 id>/ 폴더 이름이고 장면 id 와 같은 꼴이다(변형은 `--` 한 번. 예: brand--dark) */
export class ThemeName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): ThemeName | InvalidValue {
		return typeof raw === 'string' && SCENE_ID.test(raw) ? new ThemeName(raw) : new InvalidValue();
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

	/** 정지 자리가 count 개인 덱 안의 번호다 */
	isWithin(count: StopCount): boolean {
		return this.value < count.value;
	}

	/** 다음 자리. 마지막 자리에서는 그 자리에 머문다 */
	next(count: StopCount): StopIndex {
		return mustIndex(Math.min(this.value + 1, count.value - 1));
	}

	/** 앞 자리. 첫 자리에서는 그 자리에 머문다 */
	previous(): StopIndex {
		return mustIndex(Math.max(this.value - 1, 0));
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

/** 0 에서 1 까지의 몫. 정지 자리로 가는 이동이 시간으로 지난 정도와 전환의 t(이징 전)다 */
export class Fraction {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): Fraction | InvalidValue {
		return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 1 ? new Fraction(raw) : new InvalidValue();
	}
}

/** 덱의 정지 자리 수. 1 이상이다(펴진 덱에는 정지 자리가 늘 있다) */
export class StopCount {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: number): StopCount | InvalidValue {
		return Number.isSafeInteger(raw) && raw >= 1 ? new StopCount(raw) : new InvalidValue();
	}

	first(): StopIndex {
		return mustIndex(0);
	}

	last(): StopIndex {
		return mustIndex(this.value - 1);
	}
}

const mustIndex = (n: number): StopIndex => {
	const index = StopIndex.parse(n);
	if (index instanceof InvalidValue) throw new RangeError(`정지 자리 번호가 아니다: ${n}`);
	return index;
};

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
	private constructor(readonly text: string) {}

	static of(text: string): Detail {
		return new Detail(text);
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

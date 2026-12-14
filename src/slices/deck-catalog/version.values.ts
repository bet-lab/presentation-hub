// 판: 덱 파일 형식의 판(v), 장면의 판(sceneVersion), 판을 옮기는 동안의 덱 문서.
import { InvalidValue } from './deck-id.values.ts';
import type { JsonObject } from './props.values.ts';

const isObject = (raw: unknown): raw is JsonObject => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

// 이 허브가 읽고 쓰는 덱 파일 형식의 판
const CURRENT_DECK_VERSION = 1;

/** 덱 파일 형식의 판. 0 이상의 정수다(옛 판을 옮기는 표가 0 부터 셀 수 있다) */
export class DeckVersion {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): DeckVersion | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? new DeckVersion(raw) : new InvalidValue();
	}

	/** 이 허브의 판 */
	static current(): DeckVersion {
		return new DeckVersion(CURRENT_DECK_VERSION);
	}

	equals(other: DeckVersion): boolean {
		return this.value === other.value;
	}

	isNewerThan(other: DeckVersion): boolean {
		return this.value > other.value;
	}

	/** 한 걸음 뒤의 판 */
	next(): DeckVersion {
		return new DeckVersion(this.value + 1);
	}
}

/** 장면의 판. 1 이상의 정수다 */
export class SceneVersion {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): SceneVersion | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 1 ? new SceneVersion(raw) : new InvalidValue();
	}

	isNewerThan(other: SceneVersion): boolean {
		return this.value > other.value;
	}

	isOlderThan(other: SceneVersion): boolean {
		return this.value < other.value;
	}
}

/**
 * 판을 옮기는 동안의 덱 문서. 아직 그 판의 꼴을 보지 않은 JSON 객체와 거기 적힌 판(v)이다.
 * 판 옮기기 표의 한 걸음은 withJson 으로 다음 판의 문서를 만든다.
 */
export class DeckDocument {
	declare private readonly nominal: void;
	private constructor(
		readonly json: JsonObject,
		readonly version: DeckVersion
	) {}

	/** JSON 객체이고 v 가 판이면 문서다 */
	static parse(raw: unknown): DeckDocument | InvalidValue {
		if (!isObject(raw)) return new InvalidValue();
		const version = DeckVersion.parse(raw['v']);
		return version instanceof InvalidValue ? version : new DeckDocument(raw, version);
	}

	/** 바꾼 JSON 의 문서. 바꾼 JSON 에 판이 없으면 판 옮기기 표의 결함이라 던진다 */
	withJson(change: (json: JsonObject) => JsonObject): DeckDocument {
		const next = DeckDocument.parse(change(this.json));
		if (next instanceof InvalidValue) throw new Error('판 옮기기의 한 걸음이 v 가 판(0 이상의 정수)인 JSON 객체를 돌려주지 않았다');
		return next;
	}
}

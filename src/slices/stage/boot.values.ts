import { InvalidValue } from './scene-input.values.ts';

// 부트 값에만 나오는 값. 서버가 발표·캡처 문서에 실은 세대와, 덱을 열지 못한 까닭의 칸이다.

const GENERATION_ID = /^[0-9a-f]{16}$/;

/** 플레이어 문서가 속한 세대의 id(16자리 16진수). 장면·테마 주소는 /g/<이 id>/ 아래다 */
export class GenerationName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): GenerationName | InvalidValue {
		return typeof raw === 'string' && GENERATION_ID.test(raw) ? new GenerationName(raw) : new InvalidValue();
	}

	/** 이 세대의 파일을 내주는 주소의 앞부분 */
	folder(): string {
		return `/g/${this.text}/`;
	}
}

/** 라이브 발표 문서의 입력을 식별한다. 세대와 달리 노트나 선택한 매체가 달라도 바뀐다. */
export class DeckInput {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	/** 서버가 보낸 64자리 소문자 16진수만 입력 판으로 받는다. */
	static parse(raw: unknown): DeckInput | InvalidValue {
		return typeof raw === 'string' && /^[0-9a-f]{64}$/.test(raw) ? new DeckInput(raw) : new InvalidValue();
	}
}

/** 이 발표 문서가 그린 구간마다의 그림이다. 다른 문서의 초안과도 구간 id로 맞춘다. */
export class RequestPictures {
	declare private readonly nominal: void;
	private constructor(private readonly inputs: ReadonlyMap<string, DeckInput>) {}

	/** 일부만 잘못돼도 확인이 빠진 채 요청을 보내지 않도록 표 전체를 거절한다. */
	static parse(raw: unknown): RequestPictures | InvalidValue {
		if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return new InvalidValue();
		const inputs = new Map<string, DeckInput>();
		for (const [id, value] of Object.entries(raw)) {
			const input = DeckInput.parse(value);
			if (!id || input instanceof InvalidValue) return new InvalidValue();
			inputs.set(id, input);
		}
		return new RequestPictures(inputs);
	}

	/** 복구한 초안의 구간이 새 덱에서 사라졌으면 다른 장의 값을 대신 주지 않는다. */
	get(segment: string): string | null {
		return this.inputs.get(segment)?.text ?? null;
	}
}

/** 작업 공간의 노트를 제외한 화면 서명. */
export class DeckScreen {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	/** 서버가 노트와 무관하게 계산한 화면 서명만 받는다. */
	static parse(raw: unknown): DeckScreen | InvalidValue {
		return typeof raw === 'string' && /^[0-9a-f]{64}$/.test(raw) ? new DeckScreen(raw) : new InvalidValue();
	}
}

/** 덱 파일에서 찾은 것의 규칙 이름(deck-catalog 의 rule) */
export class IssueRule {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): IssueRule | InvalidValue {
		return typeof raw === 'string' ? new IssueRule(raw) : new InvalidValue();
	}

	static of(text: string): IssueRule {
		return new IssueRule(text);
	}
}

/** 덱 파일에서 찾은 것의 자리(JSON 포인터). 파일 전체면 빈 글이다 */
export class IssuePath {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): IssuePath | InvalidValue {
		return typeof raw === 'string' ? new IssuePath(raw) : new InvalidValue();
	}

	static of(text: string): IssuePath {
		return new IssuePath(text);
	}
}

/** 발표 문서가 여는 허브의 다른 문서(발표자 보기, 편집 화면)와 요청을 보내는 곳의 주소. 같은 출처의 경로(/ 로 시작하고 // 로 시작하지 않는다)이고 해시가 없다 */
export class HubPath {
	declare private readonly nominal: void;
	private constructor(readonly path: string) {}

	static parse(raw: unknown): HubPath | InvalidValue {
		if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('#') || raw.includes('\\')) {
			return new InvalidValue();
		}
		return new HubPath(raw);
	}
}

/** 요청을 남길 덱의 id. 덱 폴더의 이름이라 영문 소문자와 숫자를 하이픈으로 잇는다 */
export class DeckId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): DeckId | InvalidValue {
		return typeof raw === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(raw) ? new DeckId(raw) : new InvalidValue();
	}
}

/** 에이전트에게 줄 글의 한 줄. 비어 있지 않고 줄바꿈이 없다 */
export class ReferenceLine {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): ReferenceLine | InvalidValue {
		return typeof raw === 'string' && raw.trim() !== '' && !/[\r\n]/.test(raw) ? new ReferenceLine(raw) : new InvalidValue();
	}
}

/** 예전 발표 주소의 정지 자리 번호. 제외한 구간의 본문이나 id를 문서에 싣지 않는다. */
export class SourceStops {
	declare private readonly nominal: void;
	private constructor(readonly values: readonly number[], readonly fallback: readonly [number, number][]) {}

	static parse(raw: unknown, fallback: unknown = []): SourceStops | InvalidValue {
		if (!Array.isArray(raw) || !raw.length) return new InvalidValue();
		const values = new Set<number>();
		for (const at of raw) {
			if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0 || values.has(at)) return new InvalidValue();
			values.add(at);
		}
		if (!Array.isArray(fallback)) return new InvalidValue();
		const targets = new Map<number, number>();
		for (const pair of fallback) {
			if (!Array.isArray(pair) || pair.length !== 2) return new InvalidValue();
			const [original, next] = pair;
			if (!Number.isSafeInteger(original) || original < 0 || values.has(original) || targets.has(original) ||
				!Number.isSafeInteger(next) || next < 0 || next >= values.size) return new InvalidValue();
			targets.set(original, next);
		}
		return new SourceStops([...values], [...targets]);
	}
}

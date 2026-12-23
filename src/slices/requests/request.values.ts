/** 파일과 경로에서 오는 값. 이름이나 글을 다듬어서 다른 요청으로 바꾸지 않는다. */
const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const timestamp = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

/** 파일 이름에서 확장자를 뺀 값이다. 폴더가 다르면 같은 값도 다른 요청이다. */
export class RequestId {
	declare private readonly nominal: void;
	private constructor(readonly value: string) {}

	/** 대문자 표기, 다른 판과 변형은 거절한다. */
	static parse(value: string): RequestId | null {
		return typeof value === 'string' && uuid4.test(value) ? new RequestId(value) : null;
	}
}

/** 시간대와 소수 초의 표기까지 요청을 남긴 그대로 보존한다. */
export class RequestedAt {
	declare private readonly nominal: void;
	private constructor(readonly value: string) {}

	/** 달력 검사는 시차를 적용하기 전 날짜로 한다. 2월 30일이 3월로 넘어가면 거절한다. */
	static parse(value: string): RequestedAt | null {
		if (!timestamp.test(value)) return null;
		const date = value.slice(0, 10);
		const day = new Date(date);
		return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date ? new RequestedAt(value) : null;
	}
}

/** 요청과 답에 공통인 본문이다. */
export class RequestText {
	declare private readonly nominal: void;
	private constructor(readonly value: string) {}

	/** 빈 글을 확인할 때만 여백을 걷는다. */
	static parse(value: string): RequestText | null {
		return value.isWellFormed() && value.trim().length > 0 ? new RequestText(value) : null;
	}
}

/** 파일 안의 위치는 JSON 포인터이며 파일 자체는 빈 글로 나타낸다. */
export type RequestIssueJson = { file: string; path: string; rule: string; message: string };

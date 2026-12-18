// 매체를 들이는 자리의 값. 원시값은 parse 로만 들어오고, 생성자는 닫혀 있다.

/** 꼴이 틀린 자리의 값 */
export class InvalidPlace {
	declare private readonly nominal: void;
}

// 절대 경로만 받는다. 유닉스 `/…`, 윈도 `C:\…`·`\\…`
const ABSOLUTE = /^(?:[A-Za-z]:)?[/\\]/;

/** 기기의 절대 경로. 견줄 경로는 링크를 푼 실제 경로로 만든다 */
export class FsPath {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: string): FsPath | InvalidPlace {
		return ABSOLUTE.test(raw) ? new FsPath(raw) : new InvalidPlace();
	}

	equals(other: FsPath): boolean {
		return this.text === other.text;
	}
}

// 라이브가 체크아웃하는 브랜치. 라이브는 내용 리포의 main 의 작업 공간이다
const LIVE = 'main';

/** 체크아웃한 브랜치의 이름 */
export class BranchName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: string): BranchName | InvalidPlace {
		return raw === '' ? new InvalidPlace() : new BranchName(raw);
	}

	/** 라이브의 브랜치인가 */
	get isLive(): boolean {
		return this.text === LIVE;
	}
}

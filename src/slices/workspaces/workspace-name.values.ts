// 작업 공간의 이름, 워크트리의 폴더 이름·경로·브랜치, 여는 차례, 감시 한도.

/** 값의 꼴이 맞지 않다. 이 슬라이스의 값 클래스가 함께 쓴다 */
export class InvalidValue {
	declare private readonly nominal: void;
}

// 소문자·숫자 덩어리를 하이픈 하나로 잇는다. 주소의 한 조각이라 경로 조각(.., /)과 % 가 들어올 수 없다
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_NAME_LENGTH = 64;

const nonEmpty = (raw: unknown): raw is string => typeof raw === 'string' && raw.length > 0;

/** 작업 공간의 이름. 주소 /w/<이름>/ 의 조각이고, 그 워크트리의 폴더 이름과 같다 */
export class WorkspaceName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): WorkspaceName | InvalidValue {
		return typeof raw === 'string' && raw.length <= MAX_NAME_LENGTH && NAME.test(raw)
			? new WorkspaceName(raw)
			: new InvalidValue();
	}

	equals(other: WorkspaceName): boolean {
		return this.text === other.text;
	}
}

/** 워크트리 폴더의 이름(경로의 마지막 조각). 꼴은 보지 않는다. 작업 공간의 이름이 될 수 있는지는 workspaceName 이 본다 */
export class FolderName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): FolderName | InvalidValue {
		return nonEmpty(raw) ? new FolderName(raw) : new InvalidValue();
	}

	workspaceName(): WorkspaceName | InvalidValue {
		return WorkspaceName.parse(this.text);
	}
}

/** 워크트리 폴더의 경로. 폴더가 있으면 실제 경로(링크를 푼 것)이고, 없으면 git 이 적어 둔 경로다 */
export class WorktreePath {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): WorktreePath | InvalidValue {
		return nonEmpty(raw) ? new WorktreePath(raw) : new InvalidValue();
	}

	equals(other: WorktreePath): boolean {
		return this.text === other.text;
	}
}

/** 워크트리가 꺼낸 브랜치의 이름(refs/heads/ 를 뗀 것). / 가 들 수 있다 */
export class BranchName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): BranchName | InvalidValue {
		return nonEmpty(raw) ? new BranchName(raw) : new InvalidValue();
	}
}

/** 여는 차례. 작업 공간을 열 때마다 하나씩 올린다. 벽시계가 아니라 이 차례로 오래 열지 않은 것을 가린다 */
export class OpenTurn {
	declare private readonly nominal: void;
	private constructor(readonly count: number) {}

	/** 아직 아무것도 열지 않은 때 */
	static readonly NONE = new OpenTurn(0);

	next(): OpenTurn {
		return new OpenTurn(this.count + 1);
	}

	isBefore(other: OpenTurn): boolean {
		return this.count < other.count;
	}
}

/** 라이브 말고 동시에 감시 빌드를 돌리는 작업 공간의 수. 1 이상의 정수다 */
export class WatchLimit {
	declare private readonly nominal: void;
	private constructor(readonly count: number) {}

	static parse(raw: unknown): WatchLimit | InvalidValue {
		return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 ? new WatchLimit(raw) : new InvalidValue();
	}

	/** 이만큼 열려 있으면 새로 열 자리가 없다 */
	isFullAt(openCount: number): boolean {
		return openCount >= this.count;
	}
}

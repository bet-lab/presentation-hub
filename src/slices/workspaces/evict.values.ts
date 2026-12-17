// 감시 한도의 값: 여는 차례와 감시 한도.
import { InvalidValue } from './workspace-name.values.ts';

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

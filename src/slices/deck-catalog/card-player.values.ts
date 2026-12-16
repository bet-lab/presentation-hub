// 덱 카드의 플레이어에 쓰는 값: 한 번에 띄우는 플레이어의 한도와 덱의 구간 수.
import { InvalidValue } from './deck-id.values.ts';

const count = (raw: unknown): raw is number => typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0;

/** 덱 목록이 한 번에 띄우는 카드 플레이어(iframe)의 수. 0 이면 띄우지 않는다 */
export class PlayerLimit {
	declare private readonly nominal: void;
	private constructor(readonly count: number) {}

	/** 플레이어를 띄우지 않는 한도 */
	static readonly NONE = new PlayerLimit(0);

	static parse(raw: unknown): PlayerLimit | InvalidValue {
		return count(raw) ? new PlayerLimit(raw) : new InvalidValue();
	}
}

/** 덱의 구간 수. 구간이 없는 덱은 정지 자리가 없어 플레이어가 그릴 것이 없다 */
export class SegmentCount {
	declare private readonly nominal: void;
	private constructor(readonly count: number) {}

	static parse(raw: unknown): SegmentCount | InvalidValue {
		return count(raw) ? new SegmentCount(raw) : new InvalidValue();
	}

	/** 구간이 하나도 없다 */
	get none(): boolean {
		return this.count === 0;
	}
}

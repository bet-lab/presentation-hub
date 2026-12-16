// 덱 카드의 플레이어에 쓰는 값: 한 번에 띄우는 플레이어의 한도, 덱의 구간 수, 화면의 가로세로 비.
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

const positive = (raw: unknown): raw is number => typeof raw === 'number' && Number.isFinite(raw) && raw > 0;

/** 화면의 가로세로 비(폭 ÷ 높이). 덱의 캔버스와 카드의 무대 틀에 쓴다 */
export class Aspect {
	declare private readonly nominal: void;
	private constructor(readonly ratio: number) {}

	/** 카드의 무대 틀(16:9) */
	static readonly CARD_FRAME = new Aspect(16 / 9);

	static parse(width: unknown, height: unknown): Aspect | InvalidValue {
		return positive(width) && positive(height) ? new Aspect(width / height) : new InvalidValue();
	}
}

/** 무대 틀의 폭이나 높이 가운데 플레이어가 차지하는 몫(0 보다 크고 1 이하) */
export class Share {
	declare private readonly nominal: void;
	private constructor(readonly part: number) {}

	/** 전부 */
	static readonly WHOLE = new Share(1);

	/** 좁은 비를 넓은 비에 맞출 때 좁은 쪽이 차지하는 몫. narrow 의 비는 wide 의 비보다 크지 않다 */
	static fitting(narrow: Aspect, wide: Aspect): Share {
		return new Share(narrow.ratio / wide.ratio);
	}
}

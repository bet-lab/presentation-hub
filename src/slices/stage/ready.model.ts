import type { Detail } from './deck.values.ts';

// 준비됨(settle)의 결과. 이동 하나의 장면들이 다 그려지고, 문서의 글꼴과 프레임 둘을 지났는지다.

/** 그 이동의 장면 약속이 모두 끝나고, 글꼴 준비와 프레임 둘을 지났다 */
export class Settled {
	declare private readonly nominal: void;
}

/** 더 큰 번호의 이동이 와서 그만두었다. 그 이동이 답한다 */
export class SettleCancelled {
	declare private readonly nominal: void;
}

/** 시간 한도(15초) 안에 끝나지 않았다. 그린 화면은 그대로 둔다 */
export class SettleTimedOut {
	declare private readonly nominal: void;
	constructor(readonly waiting: Detail) {}
}

/** 그 이동의 장면 약속 하나가 거절되었다 */
export class SettleFailed {
	declare private readonly nominal: void;
	constructor(readonly detail: Detail, readonly captureDetail: Detail = detail) {}
}

export type SettleResult = Settled | SettleCancelled | SettleTimedOut | SettleFailed;

/** 대상 소실과 영역 이탈을 구분한다. 화면과 파일의 진단 위치는 경계에서 붙인다. */
import type { ItemTarget, SetTarget, ThemeTarget } from './reference.values.ts';
import type { Mark, PickedObject, SegmentTarget } from './target.values.ts';

/** 조각을 검사하기 전 원래 항목부터 없어진 경우다. */
export class MissingItem {
	declare private readonly nominal: void;
	constructor(readonly target: ItemTarget) {}
}

/** 항목은 남았지만 짚은 조각이 속하지 않는다. */
export class MissingPiece {
	declare private readonly nominal: void;
	constructor(readonly target: ItemTarget) {}
}

/** 이 판에 없는 묶음이다. */
export class MissingSet {
	declare private readonly nominal: void;
	constructor(readonly target: SetTarget) {}
}

/** 원본이 남아 있어도 변형은 없을 수 있다. */
export class MissingTheme {
	declare private readonly nominal: void;
	constructor(readonly target: ThemeTarget) {}
}

/** 같은 덱 안에서만 구간을 찾는다. */
export class MissingSegment { declare private readonly nominal: void }

/** 같은 구간의 진행도가 사라졌다. */
export class MissingBeat { declare private readonly nominal: void }

/** 번호를 붙인 자리 하나가 캔버스를 벗어난다. */
export class MarkOutsideCanvas {
	declare private readonly nominal: void;
	constructor(readonly mark: Mark) {}
}

/** 수정할 물체가 원래 가리킨 자료와 일치하지 않는다. 단일 핀에는 번호가 없다. */
export class ChangedObject {
	declare private readonly nominal: void;
	constructor(readonly target: SegmentTarget, readonly object: PickedObject, readonly mark?: Mark) {}
}

/** 해당 작업 공간의 장면 목록에 없다. */
export class MissingScene { declare private readonly nominal: void }

/** 덱의 크기가 바뀌어도 핀을 자동으로 자르지 않는다. */
export class OutsideCanvas { declare private readonly nominal: void }

/** 참조 글과 라이브러리 파일에서 공통으로 일어날 수 있다. */
export type ReferenceTargetError = MissingItem | MissingPiece | MissingSet | MissingTheme;

/** 덱과 장면 목록이 주어져야 판정할 수 있다. */
export type DeckTargetError = MissingSegment | MissingBeat | MissingScene | OutsideCanvas | MarkOutsideCanvas | ChangedObject;

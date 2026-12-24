import type { SegmentIndex } from './deck.values.ts';
import type {
	ChildOrder,
	ColumnShares,
	ElementText,
	ElementWidth,
	FieldPath,
	FontName,
	FontSize,
	FontWeight,
	Shift,
	SiblingCount,
	TagName,
	TextAlign,
	TypeScale
} from './overlay.values.ts';
import type { SceneProps } from './scene-input.values.ts';

// 테마 위에 덧씌운 값: 덱 전체 글자와 요소마다의 값. null 은 적지 않았다는 뜻이고, 적지 않은 값은 아무것도 걸지 않는다.

/** 제목이나 본문의 글꼴과 굵기 */
export class FontChoice {
	declare private readonly nominal: void;
	constructor(
		readonly font: FontName | null,
		readonly weight: FontWeight | null
	) {}
}

/** 덱 전체 글자 */
export class DeckType {
	declare private readonly nominal: void;
	constructor(
		readonly scale: TypeScale | null,
		readonly title: FontChoice | null,
		readonly body: FontChoice | null
	) {}
}

/** 내용 칸의 자리로 가리킨 요소. text 는 목록의 항목이 옮겨졌을 때 따라갈 글이다 */
export class FieldPlace {
	declare private readonly nominal: void;
	constructor(
		readonly path: FieldPath,
		readonly text: ElementText | null
	) {}
}

/** 장면 안의 자식 차례로 가리킨 요소. 글도 형제의 수도 없으면 「이 장면의 그 자리」다 */
export class OrderPlace {
	declare private readonly nominal: void;
	constructor(
		readonly order: ChildOrder,
		readonly tag: TagName,
		readonly siblings: SiblingCount | null,
		readonly text: ElementText | null
	) {}
}

/** 두 단의 좌우를 바꾼다 */
export class ColumnSwap {
	declare private readonly nominal: void;
}

/** 요소 하나에 덧씌운 값 */
export class Adjustment {
	declare private readonly nominal: void;
	constructor(
		readonly place: FieldPlace | OrderPlace,
		readonly font: FontName | null,
		readonly size: FontSize | null,
		readonly weight: FontWeight | null,
		readonly align: TextAlign | null,
		readonly move: Shift | null,
		readonly width: ElementWidth | null,
		readonly cols: ColumnShares | null,
		readonly swap: ColumnSwap | null
	) {}
}

/**
 * 무대 틀 하나에 거는 값. props 는 그 구간이 지금 그리는 내용이고, 요소를 글로 찾을 때 견준다. 덱이 없는 장면 하나의 미리보기에는
 * 구간 번호가 없다
 */
export class SegmentOverlay {
	declare private readonly nominal: void;
	constructor(
		readonly segment: SegmentIndex | null,
		readonly typography: DeckType | null,
		readonly adjust: readonly Adjustment[],
		readonly props: SceneProps | null
	) {}

	static none(): SegmentOverlay {
		return new SegmentOverlay(null, null, [], null);
	}
}

/** 항목을 짚거나 원본을 따라갈 때 필요한 정보만 가진다. 글과 매체는 파일 꼴에 보존한다. */
import type { ItemId, PieceId, ReasonWord } from './item.values.ts';

/** 수집한 웹사이트에는 따로 짚는 조각이 없다. */
export class Site {
	declare private readonly nominal: void;
	/** 항목 파일의 종류와 대조한 id다. */
	constructor(readonly id: ItemId) {}
}

/** 계측 항목과 PDF 쪽을 따로 짚을 수 있다. */
export class Deck {
	declare private readonly nominal: void;
	/** pages는 실제 쪽 그림 순서대로 만든 조각들이다. */
	constructor(readonly id: ItemId, readonly pages: readonly PieceId[]) {}
}

/** 효과의 구간은 항목 전체로 가리킨다. */
export class Effect {
	declare private readonly nominal: void;
	/** 항목 파일의 종류와 대조한 id다. */
	constructor(readonly id: ItemId) {}
}

/** 애셋은 뽑아낸 원본이 있어야 한다. */
export class Asset {
	declare private readonly nominal: void;
	/** from은 가공하기 전 항목이다. */
	constructor(readonly id: ItemId, readonly from: ItemId) {}
}

/** 캔버스에서 잰 원본과 template 목록을 함께 보관한다. */
export class Taste {
	declare private readonly nominal: void;
	/** templates는 캔버스를 들일 때 적은 순서다. */
	constructor(readonly id: ItemId, readonly from: ItemId, readonly templates: readonly PieceId[]) {}
}

/** 새 종류를 들이면 원본 검사와 조각 결정을 함께 맞춘다. */
export type LibraryItem = Site | Deck | Effect | Asset | Taste;

/** 까닭을 고를 수 있는 두 목록은 서로 독립이다. */
export class ReasonBook {
	declare private readonly nominal: void;
	/** 한쪽에 같은 낱말이 두 번 없음을 읽을 때 확인한다. */
	constructor(readonly likes: readonly ReasonWord[], readonly dislikes: readonly ReasonWord[]) {}
}

/** 좋아하는 까닭만 허용한다. */
export class Liked {
	declare private readonly nominal: void;
}

/** 싫어하는 까닭만 허용한다. */
export class Disliked {
	declare private readonly nominal: void;
}

/** 아직 판정하지 않았거나 지웠다. 메모는 남을 수 있다. */
export class Undecided {
	declare private readonly nominal: void;
}

/** 판정이 없다는 것과 이번 변경에서 판정 칸을 건드리지 않은 것은 다르다. */
export type Opinion = Liked | Disliked | Undecided;

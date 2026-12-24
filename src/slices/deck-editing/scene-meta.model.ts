// 장면 메타 가운데 덱 검사가 쓰는 것: 장면 id, 판, 선언한 칸. 칸의 종류마다 클래스가 따로다.
import type { Progress } from './progress.values.ts';
import type { SceneId } from './deck-id.values.ts';
import type { Choices, FieldName, NumberBounds } from './props.values.ts';
import type { SceneVersion } from './version.values.ts';

/** 글 칸. 값은 문자열이다 */
export class TextField {
	declare private readonly nominal: void;
}

/** 매체 칸. 값은 media:<sha256> 참조다 */
export class MediaField {
	declare private readonly nominal: void;
}

/** 수 칸. 값은 범위 안의 유한한 수다 */
export class NumberField {
	declare private readonly nominal: void;
	constructor(readonly bounds: NumberBounds) {}
}

/** 켜기/끄기 칸. 값은 true 나 false 다 */
export class BooleanField {
	declare private readonly nominal: void;
}

/** 색 칸. 값은 고를 수 있는 테마 색 이름 하나다 */
export class ColorField {
	declare private readonly nominal: void;
	constructor(readonly choices: Choices) {}
}

/** 고르기 칸. 값은 고를 수 있는 글 하나다 */
export class SelectField {
	declare private readonly nominal: void;
	constructor(readonly choices: Choices) {}
}

/** 목록 칸. 값은 배열이고, 항목마다 item 칸의 값이다 */
export class ListField {
	declare private readonly nominal: void;
	constructor(readonly item: Field) {}
}

/** 도착이 0인 정지 자리 번호다. 최댓값은 장면 기본값이 아닌 각 구간이 정한다. */
export class BeatField {
	declare private readonly nominal: void;
}

/** 판별값 하나가 고르는 칸 표다. */
export class VariantCase {
	declare private readonly nominal: void;
	constructor(readonly name: FieldName, readonly fields: readonly DeclaredField[]) {}
}

/** 판별 열쇠를 제외한 나머지 값은 선택한 갈래의 칸 표로 검사한다. */
export class VariantField {
	declare private readonly nominal: void;
	constructor(
		readonly tag: FieldName,
		readonly selector: SelectField,
		readonly cases: readonly VariantCase[]
	) {}
}

export type Field =
	| BeatField | VariantField | TextField | MediaField | NumberField | BooleanField | ColorField | SelectField | ListField;

/** 장면이 선언한 칸 하나와 그 이름 */
export class DeclaredField {
	declare private readonly nominal: void;
	constructor(
		readonly name: FieldName,
		readonly field: Field
	) {}
}

export class CanContinue {
	declare private readonly nominal: void;
}

export class CannotContinue {
	declare private readonly nominal: void;
}

export class SceneMeta {
	declare private readonly nominal: void;
	constructor(
		readonly id: SceneId,
		readonly version: SceneVersion,
		/** 선언한 차례다 */
		readonly fields: readonly DeclaredField[],
		readonly continuation: CanContinue | CannotContinue,
		readonly defaults: readonly Progress[]
	) {}
}

/** 지금 세대의 장면 메타 전부 */
export class SceneMetas {
	declare private readonly nominal: void;
	constructor(readonly scenes: readonly SceneMeta[]) {}

	/** 그 id 의 장면. 없으면 null */
	find(id: SceneId): SceneMeta | null {
		return this.scenes.find((s) => s.id.equals(id)) ?? null;
	}
}

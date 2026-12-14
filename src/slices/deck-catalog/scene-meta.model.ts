// 장면 메타 가운데 덱 검사가 쓰는 것: 장면 id, 판, 선언한 칸. 칸의 종류마다 클래스가 따로다.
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

export type Field = TextField | MediaField | NumberField | ColorField | SelectField | ListField;

/** 장면이 선언한 칸 하나와 그 이름 */
export class DeclaredField {
	declare private readonly nominal: void;
	constructor(
		readonly name: FieldName,
		readonly field: Field
	) {}
}

export class SceneMeta {
	declare private readonly nominal: void;
	constructor(
		readonly id: SceneId,
		readonly version: SceneVersion,
		/** 선언한 차례다 */
		readonly fields: readonly DeclaredField[]
	) {}

	/** 그 이름의 칸. 선언에 없으면 null */
	declared(name: FieldName): DeclaredField | null {
		return this.fields.find((f) => f.name.equals(name)) ?? null;
	}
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

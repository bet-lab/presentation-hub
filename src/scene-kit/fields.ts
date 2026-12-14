// 장면 props 의 칸 선언. 편집기는 이것으로 입력 화면을 만들고, 덱 검사는 이것으로 props 를 본다.
export type TextField = { kind: 'text'; label: string };
export type MediaField = { kind: 'media'; label: string; pixels?: boolean };
// 범위와 걸음은 적었을 때만 있다. 덱 검사는 min·max 만 보고, step 은 편집기의 입력 걸음이다.
export type NumberField = { kind: 'number'; label: string; min?: number; max?: number; step?: number };
// 값은 테마 계약의 색 이름 하나다(THEME_COLOR_NAMES). 색 값이 아니라 이름을 고른다.
export type ColorField = { kind: 'color'; label: string };
export type SelectField<T extends string = string> = { kind: 'select'; label: string; options: readonly T[] };
// 자기 자신을 가리키는 별칭은 순환이라 목록 칸은 interface 로 받고, 만들 때는 칸 종류를 남긴다
export interface AnyListField {
	kind: 'list';
	item: Field;
}
export type ListField<T extends Field = Field> = { kind: 'list'; item: T };
export type Field = TextField | MediaField | NumberField | ColorField | SelectField | AnyListField;
export type Fields = Record<string, Field>;

export function text(o: { label: string }): TextField {
	return { kind: 'text', label: o.label };
}

// pixels: 장면 코드가 픽셀을 직접 읽거나 텍스처로 올리는 매체
export function media(o: { label: string; pixels?: boolean }): MediaField {
	return o.pixels === undefined
		? { kind: 'media', label: o.label }
		: { kind: 'media', label: o.label, pixels: o.pixels };
}

// 적지 않은 범위는 열쇠를 두지 않는다. 장면 메타(sceneMeta)가 null 로 채운다.
export function number(o: { label: string; min?: number; max?: number; step?: number }): NumberField {
	const field: NumberField = { kind: 'number', label: o.label };
	if (o.min !== undefined) field.min = o.min;
	if (o.max !== undefined) field.max = o.max;
	if (o.step !== undefined) field.step = o.step;
	return field;
}

export function color(o: { label: string }): ColorField {
	return { kind: 'color', label: o.label };
}

// options 는 값의 후보다. 하나 이상이고 겹치지 않는다(defineScene 이 본다).
export function select<T extends string>(o: { label: string; options: readonly T[] }): SelectField<T> {
	return { kind: 'select', label: o.label, options: o.options };
}

export function list<T extends Field>(item: T): ListField<T> {
	return { kind: 'list', item };
}

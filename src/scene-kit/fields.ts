import type { THEME_COLOR_NAMES } from './theme-contract.ts';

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
/** 파일에는 도착 0, 첫 멈춤점 1부터의 정수, 그릴 때는 해당 자리의 진행도를 받는다. */
export type BeatField = { kind: 'beat'; label: string };
/** tag 열쇠의 값 하나로 고르는 칸 묶음이다. 각 묶음은 tag 자체를 제외한 나머지 칸을 선언한다. */
export interface VariantField<Tag extends string = string, Cases extends Record<string, Fields> = Record<string, Fields>> {
	kind: 'variant';
	label: string;
	tag: Tag;
	cases: Cases;
}
export type Field = BeatField | VariantField | TextField | MediaField | NumberField | ColorField | SelectField | AnyListField;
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
export function select<const T extends string>(o: { label: string; options: readonly T[] }): SelectField<T> {
	return { kind: 'select', label: o.label, options: o.options };
}

export function list<T extends Field>(item: T): ListField<T> {
	return { kind: 'list', item };
}

/** 도착 화면을 포함해 구간 안의 정지 자리 하나를 가리키는 칸이다. */
export function beat(o: { label: string }): BeatField {
	return { kind: 'beat', label: o.label };
}

/** 선택한 갈래의 칸과 판별값만 갖는 객체를 선언한다. 목록 안에서도 같은 방법으로 고른다. */
export function variant<const Tag extends string, Cases extends Record<string, Fields>>(
	o: { label: string; tag: Tag; cases: Cases }
): VariantField<Tag, Cases> {
	return { kind: 'variant', label: o.label, tag: o.tag, cases: o.cases };
}

/** 선언한 목록과 갈래를 따라 값 타입을 얻는다. 판별값을 검사하면 해당 갈래의 칸만 남는다. */
type FieldValue<F extends Field> =
	F extends VariantField<infer Tag, infer Cases>
		? { [K in keyof Cases & string]: Record<Tag, K> & PropsOf<Cases[K]> }[keyof Cases & string]
		: F extends ListField<infer Item> ? FieldValue<Item>[]
		: F extends NumberField | BeatField ? number
		: F extends ColorField ? (typeof THEME_COLOR_NAMES)[number]
		: F extends SelectField<infer Option> ? Option
		: string;

/** 구체적인 칸 표에서 SceneInput 의 props 타입을 얻는다. */
export type PropsOf<F extends Fields> = { [K in keyof F]: FieldValue<F[K]> };

import type { THEME_COLOR_NAMES } from './theme-contract.ts';

// 장면 props 의 칸 선언. 편집기는 이것으로 입력 화면을 만들고, 덱 검사는 이것으로 props 를 본다.
// description 은 편집기가 칸 이름 아래에 늘 보이는 글이다. 적었을 때만 있다.
type Described = { description?: string };
export type TextField = Described & { kind: 'text'; label: string; emphasis?: true };
export type MediaField = Described & { kind: 'media'; label: string; pixels?: boolean };
// 범위와 걸음, 단위는 적었을 때만 있다. 덱 검사는 min·max 만 보고, step 은 편집기의 입력 걸음, unit 은 입력 칸 끝에 보이는 글이다.
export type NumberField = Described & { kind: 'number'; label: string; unit?: string; min?: number; max?: number; step?: number };
// 값은 true 나 false 다.
export type BooleanField = Described & { kind: 'boolean'; label: string };
// 값은 테마 계약의 색 이름 하나다(THEME_COLOR_NAMES). 색 값이 아니라 이름을 고른다.
export type ColorField = Described & { kind: 'color'; label: string };
export type SelectField<T extends string = string> = Described & { kind: 'select'; label: string; options: readonly T[] };
// 자기 자신을 가리키는 별칭은 순환이라 목록 칸은 interface 로 받고, 만들 때는 칸 종류를 남긴다
export interface AnyListField {
	kind: 'list';
	item: Field;
	description?: string;
}
export type ListField<T extends Field = Field> = Described & { kind: 'list'; item: T };
/** 파일에는 도착 0, 첫 멈춤점 1부터의 정수, 그릴 때는 해당 자리의 진행도를 받는다. */
export type BeatField = Described & { kind: 'beat'; label: string };
/** tag 열쇠의 값 하나로 고르는 칸 묶음이다. 각 묶음은 tag 자체를 제외한 나머지 칸을 선언한다. */
export interface VariantField<Tag extends string = string, Cases extends Record<string, Fields> = Record<string, Fields>> {
	kind: 'variant';
	label: string;
	description?: string;
	tag: Tag;
	cases: Cases;
}
export type Field =
	| BeatField | VariantField | TextField | MediaField | NumberField | BooleanField | ColorField | SelectField | AnyListField;
export type Fields = Record<string, Field>;

// 적지 않은 설명은 열쇠를 두지 않는다. 장면 메타(sceneMeta)가 null 로 채운다.
const described = <T extends Field>(field: T, description: string | undefined): T =>
	description === undefined ? field : { ...field, description };

export function text(o: { label: string; description?: string; emphasis?: true }): TextField {
	return described<TextField>({ kind: 'text', label: o.label, ...(o.emphasis && { emphasis: true }) }, o.description);
}

// pixels: 장면 코드가 픽셀을 직접 읽거나 텍스처로 올리는 매체
export function media(o: { label: string; description?: string; pixels?: boolean }): MediaField {
	const field: MediaField = { kind: 'media', label: o.label };
	if (o.pixels !== undefined) field.pixels = o.pixels;
	return described(field, o.description);
}

// 적지 않은 범위와 단위는 열쇠를 두지 않는다. 장면 메타(sceneMeta)가 null 로 채운다.
export function number(o: { label: string; description?: string; unit?: string; min?: number; max?: number; step?: number }): NumberField {
	const field: NumberField = { kind: 'number', label: o.label };
	if (o.unit !== undefined) field.unit = o.unit;
	if (o.min !== undefined) field.min = o.min;
	if (o.max !== undefined) field.max = o.max;
	if (o.step !== undefined) field.step = o.step;
	return described(field, o.description);
}

export function boolean(o: { label: string; description?: string }): BooleanField {
	return described<BooleanField>({ kind: 'boolean', label: o.label }, o.description);
}

export function color(o: { label: string; description?: string }): ColorField {
	return described<ColorField>({ kind: 'color', label: o.label }, o.description);
}

// options 는 값의 후보다. 하나 이상이고 겹치지 않는다(defineScene 이 본다).
export function select<const T extends string>(o: { label: string; description?: string; options: readonly T[] }): SelectField<T> {
	return described<SelectField<T>>({ kind: 'select', label: o.label, options: o.options }, o.description);
}

// 목록은 이름이 없는 칸이라 설명은 둘째 인자로 받는다.
export function list<T extends Field>(item: T, o: { description?: string } = {}): ListField<T> {
	return described<ListField<T>>({ kind: 'list', item }, o.description);
}

/** 도착 화면을 포함해 구간 안의 정지 자리 하나를 가리키는 칸이다. */
export function beat(o: { label: string; description?: string }): BeatField {
	return described<BeatField>({ kind: 'beat', label: o.label }, o.description);
}

/** 선택한 갈래의 칸과 판별값만 갖는 객체를 선언한다. 목록 안에서도 같은 방법으로 고른다. */
export function variant<const Tag extends string, Cases extends Record<string, Fields>>(
	o: { label: string; description?: string; tag: Tag; cases: Cases }
): VariantField<Tag, Cases> {
	return described<VariantField<Tag, Cases>>({ kind: 'variant', label: o.label, tag: o.tag, cases: o.cases }, o.description);
}

/** 선언한 목록과 갈래를 따라 값 타입을 얻는다. 판별값을 검사하면 해당 갈래의 칸만 남는다. */
type FieldValue<F extends Field> =
	F extends VariantField<infer Tag, infer Cases>
		? { [K in keyof Cases & string]: Record<Tag, K> & PropsOf<Cases[K]> }[keyof Cases & string]
		: F extends ListField<infer Item> ? FieldValue<Item>[]
		: F extends NumberField | BeatField ? number
		: F extends BooleanField ? boolean
		: F extends ColorField ? (typeof THEME_COLOR_NAMES)[number]
		: F extends SelectField<infer Option> ? Option
		: string;

/** 구체적인 칸 표에서 SceneInput 의 props 타입을 얻는다. */
export type PropsOf<F extends Fields> = { [K in keyof F]: FieldValue<F[K]> };

// 장면 props 의 칸 선언. 편집기는 이것으로 입력 화면을 만든다. 2단계에서 number·color·select 를 더한다.
export type TextField = { kind: 'text'; label: string };
export type MediaField = { kind: 'media'; label: string; pixels?: boolean };
// 자기 자신을 가리키는 별칭은 순환이라 목록 칸은 interface 로 받고, 만들 때는 칸 종류를 남긴다
export interface AnyListField {
	kind: 'list';
	item: Field;
}
export type ListField<T extends Field = Field> = { kind: 'list'; item: T };
export type Field = TextField | MediaField | AnyListField;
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

export function list<T extends Field>(item: T): ListField<T> {
	return { kind: 'list', item };
}

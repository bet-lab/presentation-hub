// 장면 props 의 칸 정의. 2단계에서 number·color·list·select 를 더한다.
export type TextField = { kind: 'text'; label: string; multiline?: boolean };
export type MediaField = { kind: 'media'; label: string; pixels?: boolean };
export type Field = TextField | MediaField;

export function text(o: { label: string; multiline?: boolean }): TextField {
	return { kind: 'text', ...o };
}

export function media(o: { label: string; pixels?: boolean }): MediaField {
	return { kind: 'media', ...o };
}

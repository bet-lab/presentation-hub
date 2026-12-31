import { defineScene, type SceneDef } from './define.ts';
import type { Field, Fields } from './fields.ts';
import { THEME_COLOR_NAMES } from './theme-contract.ts';

// 장면 메타: 장면 선언에서 JSON 으로 옮길 수 있는 부분. 빌더가 세대 목록에 싣고, 덱 검사와 편집기가 읽는다.
// 이 파일이 꼴의 정본이다. 기본값은 null·false·빈 배열이다. 강조를 지원하는 글 칸만 emphasis를 싣는다.
export type FieldJson =
	| { kind: 'text'; label: string; description: string | null; emphasis?: true }
	| { kind: 'media'; label: string; description: string | null; pixels: boolean }
	| { kind: 'list'; description: string | null; item: FieldJson }
	| { kind: 'beat'; label: string; description: string | null }
	| { kind: 'variant'; label: string; description: string | null; tag: string; cases: Record<string, Record<string, FieldJson>> }
	| {
		kind: 'number'; label: string; description: string | null; unit: string | null;
		min: number | null; max: number | null; step: number | null;
	}
	| { kind: 'boolean'; label: string; description: string | null }
	// options 는 고를 수 있는 색 이름이다(THEME_COLOR_NAMES)
	| { kind: 'color'; label: string; description: string | null; options: string[] }
	| { kind: 'select'; label: string; description: string | null; options: string[] };

export type SceneMetaJson = {
	id: string;
	version: number;
	name: string;
	kind: 'continuous' | 'slide';
	// 열쇠의 차례는 선언한 차례다
	fields: Record<string, FieldJson>;
	anchors: string[];
	beats: number[] | null;
	beatDur: number;
	continuable: boolean;
	variantOf: string | null;
};

// beatDur 를 적지 않은 장면의 한 박자 길이(ms)
const DEFAULT_BEAT_DUR = 800;

/** 판별값과 칸 이름의 순서를 지키면서 각 칸을 독립된 JSON 값으로 복사한다. */
const fieldsJson = (fields: Fields): Record<string, FieldJson> =>
	Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, fieldJson(field)]));

/** 선택 항목은 명시적인 값으로 채우고, 목록과 갈래에서는 모든 선언을 싣는다. */
function fieldJson(field: Field): FieldJson {
	const description = field.description ?? null;
	if (field.kind === 'list') return { kind: 'list', description, item: fieldJson(field.item) };
	switch (field.kind) {
		case 'variant':
			return {
				kind: 'variant', label: field.label, description, tag: field.tag,
				cases: Object.fromEntries(Object.entries(field.cases).map(([key, fields]) => [key, fieldsJson(fields)]))
			};
		case 'beat':
			return { kind: 'beat', label: field.label, description };
		case 'text':
			return { kind: 'text', label: field.label, description, ...(field.emphasis && { emphasis: true }) };
		case 'media':
			return { kind: 'media', label: field.label, description, pixels: field.pixels ?? false };
		case 'number':
			return {
				kind: 'number',
				label: field.label,
				description,
				unit: field.unit ?? null,
				min: field.min ?? null,
				max: field.max ?? null,
				step: field.step ?? null
			};
		case 'boolean':
			return { kind: 'boolean', label: field.label, description };
		case 'color':
			return { kind: 'color', label: field.label, description, options: [...THEME_COLOR_NAMES] };
		case 'select':
			return { kind: 'select', label: field.label, description, options: [...field.options] };
	}
}

/** 선언의 꼴을 defineScene 으로 다시 보고 메타를 만든다. migrate 는 함수라 싣지 않는다. */
export function sceneMeta(def: SceneDef): SceneMetaJson {
	const checked = defineScene(def);
	return {
		id: checked.id,
		version: checked.version,
		name: checked.name,
		kind: checked.kind,
		fields: fieldsJson(checked.props),
		anchors: [...(checked.anchors ?? [])],
		beats: checked.beats === undefined ? null : [...checked.beats],
		beatDur: checked.beatDur ?? DEFAULT_BEAT_DUR,
		continuable: checked.continuable ?? false,
		variantOf: checked.variantOf ?? null
	};
}

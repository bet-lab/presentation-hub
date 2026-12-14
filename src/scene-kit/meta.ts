import { defineScene, type SceneDef } from './define.ts';
import type { Field } from './fields.ts';
import { THEME_COLOR_NAMES } from './theme-contract.ts';

// 장면 메타: 장면 선언에서 JSON 으로 옮길 수 있는 부분. 빌더가 세대 목록에 싣고, 덱 검사와 편집기가 읽는다.
// 이 파일이 꼴의 정본이다. 적지 않은 열쇠를 빼지 않고 null·false·빈 배열로 채워, 읽는 쪽이 열쇠의 유무를 가르지 않게 한다.
export type FieldJson =
	| { kind: 'text'; label: string }
	| { kind: 'media'; label: string; pixels: boolean }
	| { kind: 'list'; item: FieldJson }
	| { kind: 'number'; label: string; min: number | null; max: number | null; step: number | null }
	// options 는 고를 수 있는 색 이름이다(THEME_COLOR_NAMES)
	| { kind: 'color'; label: string; options: string[] }
	| { kind: 'select'; label: string; options: string[] };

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

function fieldJson(field: Field): FieldJson {
	if (field.kind === 'list') return { kind: 'list', item: fieldJson(field.item) };
	switch (field.kind) {
		case 'text':
			return { kind: 'text', label: field.label };
		case 'media':
			return { kind: 'media', label: field.label, pixels: field.pixels ?? false };
		case 'number':
			return {
				kind: 'number',
				label: field.label,
				min: field.min ?? null,
				max: field.max ?? null,
				step: field.step ?? null
			};
		case 'color':
			return { kind: 'color', label: field.label, options: [...THEME_COLOR_NAMES] };
		case 'select':
			return { kind: 'select', label: field.label, options: [...field.options] };
	}
}

/** 선언의 꼴을 defineScene 으로 다시 보고 메타를 만든다. migrate 는 함수라 싣지 않는다. */
export function sceneMeta(def: SceneDef): SceneMetaJson {
	const checked = defineScene(def);
	// 대입이 아니라 fromEntries 로 지어 칸 이름이 객체의 프로토타입을 건드리지 않게 한다
	const fields: Record<string, FieldJson> = Object.fromEntries(
		Object.entries(checked.props).map(([name, field]) => [name, fieldJson(field)])
	);
	return {
		id: checked.id,
		version: checked.version,
		name: checked.name,
		kind: checked.kind,
		fields,
		anchors: [...(checked.anchors ?? [])],
		beats: checked.beats === undefined ? null : [...checked.beats],
		beatDur: checked.beatDur ?? DEFAULT_BEAT_DUR,
		continuable: checked.continuable ?? false,
		variantOf: checked.variantOf ?? null
	};
}

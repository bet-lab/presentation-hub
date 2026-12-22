// 현재 세대의 장면 메타. 계약 시험이 scene-kit과 stage-build의 출력을 나란히 확인한다.
/** 장면이 선언한 칸. 적지 않은 열쇠는 빠지지 않고 null·false 로 채워져 있다 */
export type FieldJson =
	| { kind: 'text'; label: string }
	| { kind: 'media'; label: string; pixels: boolean }
	| { kind: 'list'; item: FieldJson }
	| { kind: 'beat'; label: string }
	| { kind: 'variant'; label: string; tag: string; cases: Record<string, Record<string, FieldJson>> }
	| { kind: 'number'; label: string; min: number | null; max: number | null; step: number | null }
	| { kind: 'color'; label: string; options: string[] }
	| { kind: 'select'; label: string; options: string[] };

/** 장면 메타 하나. fields 의 열쇠 차례는 선언한 차례다 */
export type SceneMetaJson = {
	id: string;
	version: number;
	name: string;
	kind: 'continuous' | 'slide';
	fields: Record<string, FieldJson>;
	anchors: string[];
	beats: number[] | null;
	beatDur: number;
	continuable: boolean;
	variantOf: string | null;
};

/** 한 세대의 장면 메타 전부. id 순이다 */
export type SceneMetaListJson = { scenes: SceneMetaJson[] };

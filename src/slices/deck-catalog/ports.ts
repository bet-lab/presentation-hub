// 밖에서 받는 값. 배선이 stage-build 의 sceneMetasOf(지금 세대의 장면 메타)를 openDeck·listDecks 에 넘긴다.
// 슬라이스끼리 import하지 않으므로 꼴을 JSON 으로 다시 적는다. 정본은 scene-kit 의 meta.ts 이고,
// 계약 시험(tests/contract/scene-meta.test.ts)이 셋의 타입이 같은지와 빌더가 낸 목록을 이 슬라이스가 읽는지 본다.
// 받은 목록은 scene-meta.wire.ts 가 다시 읽는다.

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

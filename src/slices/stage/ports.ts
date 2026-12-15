// 밖에서 받는 함수의 꼴. 배선(src/apps/player/main.ts)이 timeline 의 expandDeck·moveProgress·ease 를 넘긴다.
// 슬라이스끼리 import하지 않으므로 timeline 이 내고 받는 꼴(TimelineJson 전체, 장면 메타 목록, 거절)을 여기 다시 적는다.
// 무대는 펴 놓은 덱을 받은 그대로 들고 있다가 moveProgress 에 넘기므로, 읽는 칸만이 아니라 꼴 전체가 같아야 한다.
// 계약 시험(tests/contract/stage-ports.test.ts)이 두 쪽의 타입이 서로 대입되는지와, timeline 이 편 덱을 무대가 읽는지 본다.
// 무대가 받은 JSON 은 deck-plan.wire.ts·frame.wire.ts 가 값으로 읽는다.

/** JSON 값 하나 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** 장면이 선언한 칸. 적지 않은 열쇠는 빠지지 않고 null·false 로 채워져 있다 */
export type FieldJson =
	| { kind: 'text'; label: string }
	| { kind: 'media'; label: string; pixels: boolean }
	| { kind: 'list'; item: FieldJson }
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

/** 정지 자리 하나. segment 는 구간 번호(0부터), at 은 기준 시각(초), dur 는 앞 자리에서 여기까지의 이동 시간(ms)이다 */
export type StopJson = { segment: number; progress: number; at: number; dur: number; ease: string; autoAfter: number | null };

/** 구간의 계획. continueFrom 은 짝이 맞는 이어 가기의 원본 구간 번호다. props·params 는 받은 덱의 객체를 그대로 가리킨다 */
export type SegmentPlanJson = {
	id: string;
	scene: string;
	sceneFound: boolean;
	sceneVersion: number;
	seed: number;
	props: JsonValue;
	range: [number, number];
	enter: { kind: string; dur: number; ease: string; params: JsonValue | null };
	continueFrom: number | null;
	warnings: string[];
};

/** 펴 놓은 덱. 정지 자리는 덱 차례이고 번호(0부터)로 가린다 */
export type TimelineJson = {
	canvas: { w: 1280; h: 720 | 800 };
	theme: string;
	segments: SegmentPlanJson[];
	stops: StopJson[];
};

/** 펴지 못한 덱. 찾은 것마다 규칙 이름, 파일 안의 자리(JSON 포인터, 문서 전체는 ""), 한국어 글이다 */
export type TimelineRejectedJson = { errors: { rule: string; path: string; message: string }[] };

/**
 * 덱을 편다. 펴지 못하는 덱은 거절로 돌려준다. 장면 메타 목록의 꼴이 맞지 않으면 덱이 아니라 배선이나 판의 결함이라 던지고,
 * 무대는 그것을 받아 deck-rejected 로 답한다. 받은 덱의 값은 바꾸지 않는다.
 */
export type ExpandDeck = (deck: JsonValue, scenes: SceneMetaListJson) => TimelineJson | TimelineRejectedJson;

/**
 * 같은 구간 안에서 to 앞 자리에서 to 자리까지 가는 움직임이 t(0–1)만큼 지났을 때의 진행도. 구간의 첫 자리는 전환으로 들어오므로
 * t 와 상관없이 그 자리의 진행도다. 덱 밖의 자리 번호와 NaN 에는 던진다(무대는 정지 자리가 없는 덱에서 부르지 않는다).
 */
export type MoveProgress = (timeline: TimelineJson, to: number, t: number) => number;

/** 이징 이름과 진행 t(0–1)로 곡선의 값을 얻는다. 전환을 그릴 때 쓴다 */
export type Ease = (name: string, t: number) => number;

/**
 * 무대가 그리는 한 장면. move 는 이동 번호(준비됨이 이 번호로 묶인다), stop 은 가는 정지 자리, t 는 그 자리까지의 이동이 시간으로
 * 얼마나 왔는지(0–1, 도착하면 1), time 은 장면에 줄 시각(초)이다. 진행도는 무대가 MoveProgress 로 얻는다. transition 은 구간이
 * 바뀌는 이동에서 나가는 구간 번호와 전환의 t(이징 전)이고, 구간 안의 이동과 건너뛰기에서는 null 이다.
 */
export type FrameJson = { move: number; stop: number; t: number; time: number; transition: { from: number; t: number } | null };

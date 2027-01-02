// 배선(src/apps/cli/draw-scenes.ts)이 덱 펴기, 매체 확인과 전송, 캡처 문서 짓기와 정지 자리 찍기를 넘긴다.
// 슬라이스끼리 import하지 않으므로 timeline 이 받고 내는 꼴(장면 메타 목록, 펴 놓은 덱, 거절)을 여기 다시 적는다.

/** JSON 값 하나 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** 장면이 선언한 칸. 적지 않은 열쇠는 빠지지 않고 null·false 로 채워져 있다 */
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
	| { kind: 'color'; label: string; description: string | null; options: string[] }
	| { kind: 'select'; label: string; description: string | null; options: string[] };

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

/** 덱을 펼 때 넘기는 장면 메타 목록 */
export type SceneMetaListJson = { scenes: SceneMetaJson[] };

/**
 * 정지 자리 하나. segment 는 구간 번호(0부터), at 은 기준 시각(초), dur 는 앞 자리에서 여기까지의 이동 시간(ms)이다.
 * pageFrame 은 그 구간의 쪽 틀(쪽 번호와 출처 줄)이다. 장면 검사가 짓는 덱은 쪽 틀을 켜지 않으므로 늘 null 이다
 */
export type StopJson = {
	segment: number;
	progress: number;
	at: number;
	dur: number;
	ease: string;
	autoAfter: number | null;
	pageFrame: { page: number | null; source: string | null; footer?: string } | null;
};

/** 구간의 계획 */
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
	morphCandidates: string[];
	warnings: string[];
};

/** 펴 놓은 덱. 정지 자리는 덱 차례이고 번호(0부터)로 가린다 */
export type TimelineJson = {
	firstPage?: number;
	canvas: { w: 1280; h: 720 | 800 };
	theme: string;
	segments: SegmentPlanJson[];
	stops: StopJson[];
};

/** 펴지 못한 덱. 찾은 것마다 규칙 이름, 파일 안의 자리(JSON 포인터), 한국어 글이다 */
export type TimelineRejectedJson = { errors: { rule: string; path: string; message: string }[] };

/**
 * 덱을 편다. 검사는 장면마다 만든 한 구간짜리 덱을 펴서, 찍을 진행도가 어느 정지 자리인지를 플레이어와 같은 계산으로 얻는다.
 * 펴지 못하는 덱은 거절로 돌려준다
 */
export type ExpandDeck = (deck: JsonValue, scenes: SceneMetaListJson) => TimelineJson | TimelineRejectedJson;

/** 요청한 범위의 응답. 본문을 읽지 않고 끝낼 때에도 흐름을 취소한다. */
export type ServeMedia = (sha256: string, range: string | null) => Promise<{
	status: number;
	headers: Record<string, string>;
	body: ReadableStream<Uint8Array> | null;
}>;

/** 미리보기에서 가리키는 매체의 존재를 확인한다. */
export type HasMedia = (sha256: string) => Promise<boolean>;

/** 캡처 문서에 싣는 덱. 지금 판의 deck.json 꼴이다 */
export type CaptureDeckJson = { title: string; theme: string; [key: string]: JsonValue };

/**
 * 검사하는 세대의 플레이어 문서에 캡처 모드의 부트 값과 이 덱을 넣은 문서 글. 문서는 세대의 파일을 /g/<세대 id>/ 아래에서,
 * 매체를 /media/<sha256> 에서 찾는다. 문서에 부트 값을 넣는 일은 세대를 만든 쪽이 한다
 */
export type CaptureDocument = (deck: CaptureDeckJson) => Promise<string>;

/** 새 문서에서 지정한 순서로 정지 자리를 찍는다. inspect가 켜진 자리만 넘침을 재고, names가 켜진 자리만 물체의 이름을 본다. */
export type CaptureScreens = (request: {
	url: string;
	canvas: { w: number; h: number };
	stops: number;
	steps: { at: number; inspect: boolean; names?: boolean }[];
}) => Promise<
	| { ok: true; shots: { png: Uint8Array; findings: string[]; misnamed: string[] }[] }
	| { ok: false; stop: number | null; message: string }
>;

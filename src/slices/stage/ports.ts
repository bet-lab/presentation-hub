// 밖에서 받는 함수의 꼴. 배선(src/apps/player/main.ts)이 timeline 의 expandDeck·moveProgress·ease 와 playback 의
// initialPlayback·stepPlayback·keyCommand 를 넘긴다.
// 슬라이스끼리 import하지 않으므로 timeline 이 내고 받는 꼴(TimelineJson 전체, 장면 메타 목록, 거절)과 재생의 사건·효과의 꼴을 여기
// 다시 적는다. 무대는 펴 놓은 덱을 받은 그대로 들고 있다가 moveProgress 에 넘기므로, 읽는 칸만이 아니라 꼴 전체가 같아야 한다.
// 계약 시험(tests/contract/stage-ports.test.ts, tests/contract/playback.test.ts)이 두 쪽의 타입이 서로 대입되는지와, timeline 이 편 덱을
// 무대가 읽는지 본다. 무대가 받은 JSON 은 deck-plan.wire.ts·frame.wire.ts 가 값으로 읽는다.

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

/** 한 세대의 장면 메타 전부. id 순이다 */
export type SceneMetaListJson = { scenes: SceneMetaJson[] };

/** 정지 자리에 그릴 쪽 틀. page 는 쪽 번호(구간 차례, 1부터)이고, 출처 줄을 적지 않은 구간은 source 가 null 이다 */
export type PageFrameJson = { page: number | null; source: string | null; footer?: string };

/**
 * 정지 자리 하나. segment 는 구간 번호(0부터), at 은 기준 시각(초), dur 는 앞 자리에서 여기까지의 이동 시간(ms)이다.
 * pageFrame 은 그 구간의 쪽 틀이고, 덱이 쪽 틀을 켜지 않았거나 구간이 껐으면 null 이다
 */
export type StopJson = {
	segment: number;
	progress: number;
	at: number;
	dur: number;
	ease: string;
	autoAfter: number | null;
	pageFrame: PageFrameJson | null;
};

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
	morphCandidates: string[];
	warnings: string[];
	/** 구간을 만든 비율. 적지 않은 구간에는 없다 */
	canvas?: { [key: string]: JsonValue };
	/** 요소마다 덧씌운 값. 적지 않은 구간에는 없다 */
	adjust?: { [key: string]: JsonValue }[];
	links?: { [key: string]: JsonValue }[];
	marks?: { at: string; text: string; nth?: number; bold?: true; accent?: true }[];
};

/** 펴 놓은 덱. 정지 자리는 덱 차례이고 번호(0부터)로 가린다 */
export type TimelineJson = {
	firstPage?: number;
	canvas: { w: 1280; h: 720 | 800 };
	theme: string;
	/** 덱 전체 글자. 적지 않은 덱에는 없다 */
	type?: { [key: string]: JsonValue };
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

/** 재생의 상태. 무대에게는 뜻 모르는 JSON 이다. 받은 그대로 들고 있다가 다음 PlaybackStep 에 넘기고, 안을 읽지 않는다 */
export type PlaybackJson = JsonValue;

/**
 * 재생에 넣는 사건. 다음·앞·처음·끝·정지 자리로 건너뛰기(seek), 지금 시각(ms, 처음 상태와 같은 시계)의 틱, 이동 번호의 settle 결과,
 * 이동 번호가 건 자동 진행 대기의 끝이다
 */
export type PlaybackEventJson =
	| { next: true }
	| { prev: true }
	| { first: true }
	| { last: true }
	| { seek: number }
	| { tick: number }
	| { settled: number; result: 'ready' | 'cancelled' | 'timeout' | 'failed' }
	| { autoDue: number };

/**
 * 재생이 낸 효과. 그릴 프레임, 그 이동 번호의 준비됨(settle)을 돌리라는 것, ms 뒤에 그 이동의 autoDue 를 넣으라는 것, 정지 자리에
 * 닿았다는 것(허브에 stop 으로 답한다)이다
 */
export type PlaybackEffectJson = { frame: FrameJson } | { settle: number } | { autoAfter: { move: number; ms: number } } | { arrived: number };

/**
 * 처음 상태. 펴 놓은 덱과 처음 서는 정지 자리, 지금 시각(ms)을 받는다. 이동 번호 0 으로 그 자리에 서 있고 효과를 내지 않는다(무대가 그
 * 자리로 seek 해 첫 프레임을 얻는다). 덱의 꼴이 틀리거나 자리·시각이 맞지 않으면 던진다
 */
export type PlaybackInitial = (timeline: TimelineJson, at: number, now: number) => PlaybackJson;

/** 사건 하나를 받아 다음 상태와 효과를 정한다. 효과가 없는 사건은 빈 효과다. 상태나 사건의 꼴이 틀리면 던진다 */
export type PlaybackStep = (state: PlaybackJson, event: PlaybackEventJson, loopMs?: number) => { state: PlaybackJson; effects: PlaybackEffectJson[] };

/** 키(물리 키의 code)가 일으키는 사건. 되풀이되는 키와 목록 밖의 키는 null 이다 */
export type KeyCommand = (key: { code: string; repeat: boolean }) => PlaybackEventJson | null;

// ---------- 발표 주소의 해시와 발표자 보기를 잇는 쪽(presenter-link) ----------
// 무대는 presenter-link 를 import하지 않는다. 배선이 무대가 내는 면(LinkSource)을 presenter-link 의 startStageLink 에 넘기고, 그것이
// 돌려준 해시의 자리와 해시에 적는 함수를 무대의 start 에 넘긴다. 꼴이 presenter-link 의 StageSource 와 서로 대입되는지는 계약 시험
// (tests/contract/stage-link.test.ts)이 본다.

/**
 * 청중 화면에 그림이 나오지 않은 자리. failed 가 거짓이면 불러오는 중이고 참이면 불러오지 못했다. next 는 가던 쪽으로 다시 누르면 갈 자리(덱의
 * 끝이면 null)이고, blank 면 청중 화면에 남은 그림도 없다
 */
export type UnseenJson = { at: number; failed: boolean; next: number | null; blank: boolean };

/** 무대의 지금 자리. at 은 정지 자리 번호(0부터), total 은 정지 자리 수, time 은 장면 시각(초), elapsedMs 는 발표 시계(ms)다 */
export type LinkSnapshotJson = {
	at: number;
	total: number;
	/** 발표 시계를 아직 재지 않는다. 그때 elapsedMs 는 0 이다 */
	clockWaiting?: true;
	looping?: true;
	loopSeconds?: number;
	loopPaused?: true;
	time: number;
	elapsedMs: number;
	/** 작업 공간에서 노트를 뺀 화면 서명 */
	screen?: string;
	/** 청중 화면의 정지 자리와 전환 중에만 있는 출발 자리 */
	spot?: { id: string; progress: number; from?: number };
	/** 지금 보이는 장면에서 읽지 못한 매체가 있을 때만 보낸다 */
	mediaUnread?: true;
	/** 청중 화면에 그림이 나오지 않은 자리. at 은 청중이 보는 자리 그대로다 */
	unseen?: UnseenJson;
	/** 화면을 가렸으면 그 색 */
	cover?: 'black' | 'white';
	/** 확대해 보이고 있으면 그 영역 */
	zoom?: ZoomJson;
	/** 확대의 차례. 바뀌면 그 전에 시작한 고르기와 옮기기는 끝난 것이다 */
	zoomTurn?: number;
	fullscreen?: 'on' | 'off';
	tool?: DrawingTool;
};

/** 확대해 보는 영역. 덱 캔버스의 좌표(px)라 두 창의 크기와 상관없이 같은 곳이다 */
export type ZoomJson = { x: number; y: number; w: number; h: number };

/**
 * 발표자 보기가 보낸 명령. goto 는 at 을 싣는다. cover 로 시작하는 둘은 그 색으로 가리고, 이미 그 색이면 푼다. aim 은 발표자가 자리
 * at 을 보며 확대할 곳을 고르고 있다는 알림이다. zoom 은 보고 고른 자리 at 과 그 영역을 싣고, unzoom 은 고르기를 그만두고 원래 크기로
 * 되돌린다. 이 셋은 보낸 발표자 보기(win)와 그 창이 보고 있던 확대의 차례(turn)를 함께 싣는다
 */
export type LinkOrderJson = {
	action: 'next' | 'prev' | 'goto' | 'resetClock' | 'pauseLoop' | 'resumeLoop' | 'endLoop' | 'coverBlack' | 'coverWhite' | 'enterFullscreen' | 'exitFullscreen' | 'aim' | 'zoom' | 'unzoom' | DrawingTool; at?: number; zoom?: ZoomJson; win?: string; turn?: number;
};

export type DrawingTool = 'off' | 'laser' | 'pen';
export type TraceJson =
	| { kind: 'laser'; point: { x: number; y: number } | null }
	| { kind: 'start' | 'add'; points: { x: number; y: number }[] }
	| { kind: 'end' | 'undo' | 'clear' | 'keep' };
/** 무대가 내는 면: 지금 자리를 읽게 하고 명령을 받는다 */
export type LinkSource = {
	sourceStops?: readonly number[];
	fallbackStops?: readonly [number, number][];
	state(): LinkSnapshotJson;
	onCommand(order: LinkOrderJson): void;
	onTrace?(win: string, turn: number, data: TraceJson): void;
	left?(win: string): void;
	lines?(): readonly { x: number; y: number }[][];
};

/** 주소의 해시에 토큰과 지금 자리를 적는다(presenter-link 의 remember) */
export type RememberPlace = () => void;
export type RelayTrace = (turn: number, data: TraceJson) => void;

/** 발표자 보기를 연다(presenter-link 의 openPresenter). 브라우저가 창을 막으면 blocked 다 */
export type OpenPresenter = () => 'opened' | 'blocked';

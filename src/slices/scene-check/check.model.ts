import type { Canvas, Detail, MediaHash, PixelCount, Progress, SceneName, Screen, ThemeName } from './check.values.ts';

// 그려 보는 검사의 상태와 결과. 경우마다 클래스다.

// ---------- 화면에 닿은 길 ----------

/** 앞 진행도부터 차례로 걸어 처음 닿았다. 첫 진행도는 문서를 열어 선 화면이다. 견줄 때의 기준이다 */
export class Walked {
	declare private readonly nominal: void;
}

/** 더 뒤의 진행도까지 갔다가 되감아 다시 닿았다. 견줄 기준은 걸어서 닿은 화면이다 */
export class Rewound {
	declare private readonly nominal: void;
}

/** 새 문서에서 사이의 진행도를 거치지 않고 바로 건너뛰어 닿았다. 견줄 기준은 걸어서 닿은 화면이다 */
export class Jumped {
	declare private readonly nominal: void;
}

/** 바로 건너뛰어 닿은 진행도를, 같은 문서에서 다른 진행도를 거친 뒤 다시 밟았다. 견줄 기준은 그 문서가 처음 밟은 화면(Jumped)이다 */
export class Revisited {
	declare private readonly nominal: void;
}

/**
 * 그 진행도를 본 적 없는 문서가 더 뒤의 진행도에서 처음 돌아와 닿았다. 견줄 기준은 그 진행도를 본 뒤 더 뒤에서 되감아 온
 * 화면(Rewound)이다. 둘 다 뒤에서 왔고 지나온 길만 다르다
 */
export class Returned {
	declare private readonly nominal: void;
}

export type Route = Walked | Rewound | Jumped | Revisited | Returned;

/** 한 진행도에 한 길로 닿아 찍은 화면 */
export class Shot {
	declare private readonly nominal: void;
	constructor(
		readonly progress: Progress,
		readonly route: Route,
		readonly screen: Screen
	) {}
}

// ---------- 견준 결과 ----------

/**
 * 다른 진행도를 거쳐 같은 진행도로 다시 닿은 화면이 처음 닿았을 때와 다르다. shot 은 되감아 오거나(Rewound) 다시 밟은(Revisited)
 * 화면, reference 는 그 길이 견주는 처음 화면이다
 */
export class RewindMismatch {
	declare private readonly nominal: void;
	constructor(
		readonly reference: Shot,
		readonly shot: Shot,
		readonly differing: PixelCount
	) {}
}

/**
 * 같은 진행도에 다른 길로 닿은 화면이 다르다. shot 은 바로 건너뛰었거나(Jumped) 그 진행도를 본 적 없이 뒤에서 돌아온(Returned)
 * 화면, reference 는 그 길이 견주는 화면이다
 */
export class PathMismatch {
	declare private readonly nominal: void;
	constructor(
		readonly reference: Shot,
		readonly shot: Shot,
		readonly differing: PixelCount
	) {}
}

export type Mismatch = RewindMismatch | PathMismatch;

// ---------- 장면에서 찾은 것 ----------

/** 그리지 못했다. 덱을 펴지 못했거나, 문서·장면이 실패했거나, 받지 못한 파일이 있다. canvas 는 어느 캔버스의 일인지다 */
export class RenderFailed {
	declare private readonly nominal: void;
	constructor(
		readonly canvas: Canvas,
		readonly what: Detail
	) {}
}

/** 그릴 덱을 만들지 못했다. 세대에 그 장면이 없거나, 미리보기가 칸을 담은 객체가 아니거나, 장면 메타의 꼴이 맞지 않다 */
export class NotDrawable {
	declare private readonly nominal: void;
	constructor(readonly what: Detail) {}
}

/** 견준 두 화면이 달랐다 */
export class ScreensDiffer {
	declare private readonly nominal: void;
	constructor(
		readonly canvas: Canvas,
		readonly mismatch: Mismatch
	) {}
}

/** 캔버스 밖으로 나간 요소가 있다. elements 는 요소마다 한 줄이다 */
export class CanvasOverflow {
	declare private readonly nominal: void;
	constructor(
		readonly canvas: Canvas,
		readonly progress: Progress,
		readonly screen: Screen,
		readonly elements: readonly Detail[]
	) {}
}

/** 장면이 물체에 붙인 이름이 틀렸다. problems 는 잘못마다 한 줄이다 */
export class ObjectsMisnamed {
	declare private readonly nominal: void;
	constructor(
		readonly canvas: Canvas,
		readonly progress: Progress,
		readonly problems: readonly Detail[]
	) {}
}

/** 미리보기가 가리키는 매체가 매체 폴더에 없다 */
export class PreviewMediaMissing {
	declare private readonly nominal: void;
	constructor(readonly hash: MediaHash) {}
}

/** 미리보기의 매체 칸을 읽지 못했다(매체 참조 꼴이 아니다, 매체 메타가 깨졌다) */
export class PreviewMediaUnreadable {
	declare private readonly nominal: void;
	constructor(readonly what: Detail) {}
}

export type Finding =
	| RenderFailed
	| NotDrawable
	| ScreensDiffer
	| CanvasOverflow
	| ObjectsMisnamed
	| PreviewMediaMissing
	| PreviewMediaUnreadable;

// ---------- 한 캔버스에서 그린 결과 ----------

/** 한 캔버스에서 모든 길을 찍었다. overflows 와 misnamed 는 걸어서 닿은 화면마다 본 넘침과 틀린 이름이다 */
export class Drawn {
	declare private readonly nominal: void;
	constructor(
		readonly canvas: Canvas,
		readonly shots: readonly Shot[],
		readonly overflows: readonly CanvasOverflow[],
		readonly misnamed: readonly ObjectsMisnamed[] = []
	) {}
}

export type Rendering = Drawn | RenderFailed;

// ---------- 장면마다의 결과 ----------

/** 그려 본 장면. theme이 없으면 그리기 전의 공통 문제다. findings가 비었으면 통과다. */
export class Checked {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneName,
		readonly findings: readonly Finding[],
		readonly theme: ThemeName | null = null
	) {}
}

/** 미리보기(preview.json)가 없어 그려 보지 않은 장면 */
export class Skipped {
	declare private readonly nominal: void;
	constructor(readonly scene: SceneName) {}
}

export type SceneResult = Checked | Skipped;

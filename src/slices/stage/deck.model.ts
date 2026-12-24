import type { DeckIssue } from './boot.model.ts';
import type { LogicalCanvas } from './canvas.values.ts';
import type { DeckSource, Detail, FieldName, KeyCode, SegmentIndex, StopIndex, ThemeName } from './deck.values.ts';
import type { ChunkUrl, LoadSeq, Progress, SceneName, SceneTime } from './scene-input.values.ts';
import type { NoReplyTarget, SceneChunks } from './load.model.ts';
import type { DeckType } from './overlay.model.ts';
import type { NoPageFrame, PageFrame, SegmentPlan } from './segment.model.ts';

// 허브 화면이 플레이어에 보내는 deck·key·theme 과 읽지 못한 deck 의 거절, 편 덱의 정지 자리, 테마를 건 결과.

/** deck 이 싣는 세대의 장면 청크. 장면 id 마다 하나다 */
export class SceneLibrary {
	declare private readonly nominal: void;
	constructor(readonly scenes: readonly SceneChunks[]) {}

	find(name: SceneName): SceneChunks | null {
		return this.scenes.find((scene) => scene.name.is(name)) ?? null;
	}
}

/** 구운 파일은 세대의 주소 없이 내장 모듈 표에서 장면 이름으로 찾는다. */
export class BakedScenes {
	declare private readonly nominal: void;
	constructor(private readonly names: readonly SceneName[]) {}

	/** 모듈이 없으면 허브와 같은 장면 누락 처리를 한다. */
	find(name: SceneName): SceneName | null {
		return this.names.find((candidate) => candidate.is(name)) ?? null;
	}
}

/** 세대에 실린 테마 하나: 테마 CSS 와 그 CSS 가 싣는 글꼴 파일 */
export class ThemeFiles {
	declare private readonly nominal: void;
	constructor(
		readonly name: ThemeName,
		readonly css: ChunkUrl,
		readonly fonts: readonly ChunkUrl[]
	) {}
}

/** deck 이 싣는 세대의 테마. 테마 id 마다 하나다 */
export class ThemeLibrary {
	declare private readonly nominal: void;
	constructor(readonly themes: readonly ThemeFiles[]) {}

	find(name: ThemeName): ThemeFiles | null {
		return this.themes.find((theme) => theme.name.is(name)) ?? null;
	}
}

/** 덱 하나를 펴서 정지 자리 at 을 그리라는 메시지 */
export class DeckMessage {
	declare private readonly nominal: void;
	constructor(
		readonly seq: LoadSeq,
		readonly source: DeckSource,
		readonly scenes: SceneLibrary | BakedScenes,
		readonly themes: ThemeLibrary | ThemeName,
		readonly at: StopIndex
	) {}
}

/** 답을 보낼 곳: 그 deck 의 번호 */
export class DeckReplyTarget {
	declare private readonly nominal: void;
	constructor(readonly seq: LoadSeq) {}
}

/** 틀린 칸을 모두 담는다. 번호를 읽었으면 그 deck 에 답한다 */
export class DeckRejected {
	declare private readonly nominal: void;
	constructor(
		readonly fields: readonly FieldName[],
		readonly replyTo: DeckReplyTarget | NoReplyTarget
	) {}
}

// ---------- key: 재생의 사건이 되는 키 ----------

/** 허브가 넘긴 키 하나. 무엇을 할지(다음·이전·처음·끝)는 재생의 keyCommand 가 정한다 */
export class KeyPress {
	declare private readonly nominal: void;
	constructor(readonly key: KeyCode) {}
}

/** 지금 그린 자리의 테마를 바꿔 걸라는 메시지(테마 범위 시험용) */
export class ThemeChange {
	declare private readonly nominal: void;
	constructor(readonly theme: ThemeName) {}
}

/**
 * 플레이어가 할 일이 없는 메시지: 모르는 type(플레이어 자신의 답 등), 꼴이 틀린 key·theme, 모르는 키.
 * key 와 theme 에는 번호가 없어 답할 곳이 없으므로 버린다.
 */
export class OtherMessage {
	declare private readonly nominal: void;
}

// ---------- 편 덱 ----------

/**
 * 정지 자리 하나: 그 자리의 구간과 그 자리의 기준 화면을 그리는 값(진행도, 기준 시각), 그 화면 위에 그릴 쪽 틀. 장면과 props·seed 는
 * 구간(SegmentPlan)에 있다
 */
export class StopPlan {
	declare private readonly nominal: void;
	constructor(
		readonly segment: SegmentIndex,
		readonly progress: Progress,
		readonly time: SceneTime,
		readonly pageFrame: PageFrame | NoPageFrame
	) {}
}

/** 편 덱. 구간과 정지 자리는 덱 차례다 */
export class DeckPlan {
	declare private readonly nominal: void;
	constructor(
		readonly canvas: LogicalCanvas,
		readonly theme: ThemeName,
		readonly segments: readonly SegmentPlan[],
		readonly stops: readonly StopPlan[],
		/** 덱 전체 글자. 적지 않은 덱이면 null 이다 */
		readonly typography: DeckType | null
	) {}
}

/** 덱을 펴지 못했다(펴는 함수의 거절이나, 편 값이 이 무대가 읽는 꼴이 아니다) */
export class PlanRejected {
	declare private readonly nominal: void;
	constructor(readonly detail: Detail) {}
}

// ---------- 덱을 열지 못했거나 내린 까닭 ----------

/**
 * 덱 파일의 문제로 덱을 열지 못했다: 덱 파일에서 찾은 것(서버나 펴는 함수가 찾은 규칙·자리·말), 또는 정지 자리가 하나도 없는 덱
 * (찾은 것이 없다). detail 은 그 까닭을 이은 한 줄이다
 */
export class DeckFileProblem {
	declare private readonly nominal: void;
	constructor(
		readonly detail: Detail,
		readonly issues: readonly DeckIssue[]
	) {}
}

/** 덱 파일이 아니라 무대가 덱을 재생하지 못했다: 넘겨받은 값이나 펴는 함수, 재생과 어긋났다 */
export class PlayerFault {
	declare private readonly nominal: void;
	constructor(readonly detail: Detail) {}
}

// ---------- 테마를 건 결과 ----------

/** 테마 뿌리에 테마를 달지 않는다(테마를 싣지 않은 load, 그리고 고른 테마도 default 도 걸지 못한 load·덱) */
export class NoTheme {
	declare private readonly nominal: void;
}

/** 고른 테마를 걸지 못했다(세대에 없거나 테마 CSS 를 읽지 못했다). requested 는 고른 id 다 */
export class ThemeUnavailable {
	declare private readonly nominal: void;
	constructor(readonly requested: ThemeName) {}
}

/** 건 테마의 글꼴 파일 가운데 한도 안에 받지 못한 것. theme 은 실제로 건 id 이고 fonts 는 덱이 적은 차례다 */
export class FontsUnavailable {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName,
		readonly fonts: readonly ChunkUrl[]
	) {}
}

export type ThemeNotice = ThemeUnavailable | FontsUnavailable;

/** 테마를 걸어 본 결과: 테마 뿌리에 달 테마와 허브에 알릴 것(알릴 차례) */
export class ThemeOutcome {
	declare private readonly nominal: void;
	constructor(
		readonly theme: ThemeName | NoTheme,
		readonly notices: readonly ThemeNotice[]
	) {}
}

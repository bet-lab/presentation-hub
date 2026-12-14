import type { ChunkUrl, DeckSource, FieldName, LoadSeq, SceneName, StopIndex, ThemeName } from './canvas.values.ts';
import type { NoReplyTarget, SceneChunks } from './load.model.ts';

// 허브 화면이 플레이어에 보내는 deck·key·theme 과, 읽지 못한 deck 의 거절.

/** deck 이 싣는 세대의 장면 청크. 장면 id 마다 하나다 */
export class SceneLibrary {
	declare private readonly nominal: void;
	constructor(readonly scenes: readonly SceneChunks[]) {}

	find(name: SceneName): SceneChunks | null {
		return this.scenes.find((scene) => scene.name.is(name)) ?? null;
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
		readonly scenes: SceneLibrary,
		readonly themes: ThemeLibrary,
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

// ---------- key: 정지 자리 건너뛰기 ----------

/** 다음 정지 자리(ArrowRight, ArrowDown, Space, PageDown) */
export class NextStop {
	declare private readonly nominal: void;
}

/** 앞 정지 자리(ArrowLeft, ArrowUp, PageUp) */
export class PreviousStop {
	declare private readonly nominal: void;
}

/** 첫 정지 자리(Home) */
export class FirstStop {
	declare private readonly nominal: void;
}

/** 마지막 정지 자리(End) */
export class LastStop {
	declare private readonly nominal: void;
}

export type StopMove = NextStop | PreviousStop | FirstStop | LastStop;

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

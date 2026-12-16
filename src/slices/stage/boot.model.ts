import type { GenerationName, IssuePath, IssueRule } from './boot.values.ts';
import type { SceneLibrary, ThemeLibrary } from './deck.model.ts';
import type { DeckSource, Detail, FieldName, FontTimeout } from './deck.values.ts';

// 플레이어 문서의 부트 값. 서버가 HTML 에 넣는 <script type="application/json" id="ph-boot"> 다.
// 허브 화면의 iframe(embed)은 부트 값을 받지 않거나 글꼴 한도만 받고, 덱은 부모 창의 메시지로 받는다.
// 발표 주소(present)와 캡처 화면(capture)은 서버가 연 덱이나 열지 못한 까닭을 부트 값으로 받는다.

/**
 * 서버가 문서에 실은 덱. 덱과 장면 메타 목록은 deck 메시지처럼 뜯어보지 않고 덱을 펴는 함수에 넘긴다.
 * 장면·테마 주소는 문서와 출처가 같고 이 세대 폴더(/g/<세대 id>/) 아래다
 */
export class BootDeck {
	declare private readonly nominal: void;
	constructor(
		readonly source: DeckSource,
		readonly generation: GenerationName,
		readonly scenes: SceneLibrary,
		readonly themes: ThemeLibrary
	) {}
}

/** 덱 파일에서 찾은 것 하나(deck-catalog 의 DeckIssueJson) */
export class DeckIssue {
	declare private readonly nominal: void;
	constructor(
		readonly rule: IssueRule,
		readonly path: IssuePath,
		readonly message: Detail
	) {}
}

/** 서버가 덱을 열지 못했다. 찾은 것은 하나 이상이다 */
export class DeckUnopened {
	declare private readonly nominal: void;
	constructor(
		readonly first: DeckIssue,
		readonly rest: readonly DeckIssue[]
	) {}

	get issues(): readonly DeckIssue[] {
		return [this.first, ...this.rest];
	}
}

/** 허브 화면에 넣은 플레이어(iframe). 부모 창의 메시지로 움직인다 */
export class EmbedMode {
	declare private readonly nominal: void;
}

/** 발표 주소로 연 발표 화면 */
export class PresentMode {
	declare private readonly nominal: void;
	constructor(readonly deck: BootDeck | DeckUnopened) {}
}

/** check:scenes 와 5단계의 캡처 화면 */
export class CaptureMode {
	declare private readonly nominal: void;
	constructor(readonly deck: BootDeck | DeckUnopened) {}
}

export type PlayerMode = EmbedMode | PresentMode | CaptureMode;

export class Boot {
	declare private readonly nominal: void;
	constructor(
		readonly mode: PlayerMode,
		/** 테마 글꼴을 기다리는 한도. 모든 모드가 받는다 */
		readonly fontTimeout: FontTimeout
	) {}
}

/** 읽지 못한 부트 값. 틀린 칸을 모두 담는다 */
export class BootRejected {
	declare private readonly nominal: void;
	constructor(readonly fields: readonly FieldName[]) {}
}

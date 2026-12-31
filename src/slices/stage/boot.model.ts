import type { DeckId, DeckInput, DeckScreen, GenerationName, HubPath, IssuePath, IssueRule, ReferenceLine, RequestPictures, SourceStops } from './boot.values.ts';
import type { MediaHash } from './canvas.values.ts';
import type { BakedScenes, SceneLibrary, ThemeLibrary } from './deck.model.ts';
import type { DeckSource, Detail, FieldName, FontTimeout, StopIndex, ThemeName } from './deck.values.ts';

// 플레이어 문서의 부트 값. 서버가 HTML 에 넣는 <script type="application/json" id="ph-boot"> 다.
// 허브 화면의 iframe(embed)은 부트 값을 받지 않거나 글꼴 한도만 받고, 덱은 부모 창의 메시지로 받는다.
// 발표 주소(present)와 캡처 화면(capture)은 서버가 연 덱이나 열지 못한 까닭을 부트 값으로 받는다.

/** 원본 하나에 서버가 고른 파생본. play 는 영상의 재생용, poster 는 포스터 그림이다(없으면 null) */
export class DerivedOriginal {
	declare private readonly nominal: void;
	constructor(
		readonly original: MediaHash,
		readonly play: MediaHash | null,
		readonly poster: MediaHash | null
	) {}
}

/**
 * 덱이 가리키는 원본마다 서버가 고른 파생본의 표. 덱과 장면은 언제나 원본을 가리키고, 플레이어가 주소를 줄 때 이 표를 본다.
 * 표에 없는 원본(그림, 파생본이 없는 영상)은 원본 그대로 쓴다
 */
export class DerivedMedia {
	declare private readonly nominal: void;
	constructor(private readonly rows: readonly DerivedOriginal[]) {}

	/** 파생본이 하나도 없는 표. 부트 값으로 덱을 받지 않은 문서(embed, 덱을 열지 못한 문서)가 쓴다 */
	static none(): DerivedMedia {
		return new DerivedMedia([]);
	}

	/** 장면이 그 원본의 주소를 달라고 할 때 줄 매체. 재생용 파생본이 있으면 그것이고, 없으면 원본이다 */
	playable(original: MediaHash): MediaHash {
		return this.rows.find((row) => row.original.equals(original))?.play ?? original;
	}
}

/** 구간 하나를 에이전트에게 가리키는 글. edit 는 그 구간을 연 편집 화면의 주소이고, 뒤에 멈춤점(&beat=)을 붙인다 */
export class SlideReference {
	declare private readonly nominal: void;
	constructor(
		readonly line: ReferenceLine,
		readonly edit: HubPath
	) {}
}

/** 발표 화면에서 복사할 에이전트용 주소. 덱을 적은 첫 줄과, 덱 차례대로 구간마다의 글이다 */
export class DeckReferences {
	declare private readonly nominal: void;
	constructor(
		readonly deck: ReferenceLine,
		readonly slides: readonly SlideReference[],
		readonly sourceStops: SourceStops | null = null
	) {}
}

/** 발표 화면에서 이 덱에 요청을 남기는 곳. 가리킬 구간과 멈춤점은 편 덱에서 읽는다 */
export class SlideRequests {
	declare private readonly nominal: void;
	constructor(
		readonly url: HubPath,
		readonly deck: DeckId,
		/** 요청의 상태, 덱, 빌드가 바뀐 것을 알리는 곳 */
		readonly events: HubPath,
		/** 요청을 받아 고칠 에이전트의 대화에 사람이 붙여 넣을 말 */
		readonly ask: Detail,
		/** 이전 문서에는 구간별 확인 값이 없다. */
		readonly pictures: RequestPictures | null
	) {}
}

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
		readonly themes: ThemeLibrary,
		readonly derived: DerivedMedia,
		/** 발표 문서가 발표자 보기를 여는 주소. 서버가 싣지 않았으면 null 이다(제 주소에 발표자 보기의 해시를 붙여 연다) */
		readonly presenter: HubPath | null,
		readonly input: DeckInput | null,
		readonly screen: DeckScreen | null,
		/** 에이전트용 주소. 발표 문서에만 있고, 서버가 싣지 않았으면 null 이다(그 문서에는 복사 단추를 두지 않는다) */
		readonly references: DeckReferences | null,
		/** 요청을 남기는 곳. 발표 문서에만 있고, 서버가 싣지 않았으면 null 이다(그 문서에는 요청 단추를 두지 않는다) */
		readonly requests: SlideRequests | null
	) {}
}

/** 구운 덱은 세대 주소 없이, 한 문서에 묶인 장면 이름과 이미 걸린 테마 이름만 싣는다. */
export class BakedDeck {
	declare private readonly nominal: void;
	constructor(
		readonly source: DeckSource,
		readonly scenes: BakedScenes,
		readonly themes: ThemeName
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
	constructor(readonly deck: BootDeck | BakedDeck | DeckUnopened) {}
}

/** check:scenes 와 5단계의 캡처 화면 */
export class CaptureMode {
	declare private readonly nominal: void;
	constructor(readonly deck: BootDeck | BakedDeck | DeckUnopened, readonly onlyAt: StopIndex | null = null) {}
}

/** 발표자 보기 문서. 무대는 아무것도 그리지 않는다(그 문서는 presenter-view 가 그린다) */
export class PresenterMode {
	declare private readonly nominal: void;
}

export type PlayerMode = EmbedMode | PresentMode | CaptureMode | PresenterMode;

export class Boot {
	declare private readonly nominal: void;
	constructor(
		readonly mode: PlayerMode,
		/** 테마 글꼴을 기다리는 한도. 모든 모드가 받는다 */
		readonly fontTimeout: FontTimeout
	) {}

	/** 이 문서의 덱에 서버가 고른 파생본의 표. 부트 값으로 덱을 받지 않았으면 빈 표다 */
	get derived(): DerivedMedia {
		const deck = this.mode instanceof PresentMode || this.mode instanceof CaptureMode ? this.mode.deck : null;
		return deck instanceof BootDeck ? deck.derived : DerivedMedia.none();
	}

	/** 청중 창에서 그대로 전송할 판이다. 구운 파일과 이전 문서에는 없다. */
	get input(): DeckInput | null {
		const deck = this.mode instanceof PresentMode ? this.mode.deck : null;
		return deck instanceof BootDeck ? deck.input : null;
	}

	/** 발표 문서가 발표자 보기를 여는 주소. 발표 문서가 아니거나 서버가 싣지 않았으면 null 이다 */
	get presenter(): HubPath | null {
		const deck = this.mode instanceof PresentMode ? this.mode.deck : null;
		return deck instanceof BootDeck ? deck.presenter : null;
	}
}

/** 읽지 못한 부트 값. 틀린 칸을 모두 담는다 */
export class BootRejected {
	declare private readonly nominal: void;
	constructor(readonly fields: readonly FieldName[]) {}
}

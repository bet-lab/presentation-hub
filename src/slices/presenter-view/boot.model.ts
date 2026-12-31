import type { BakedSource, StopAnchor, BeatIndex, CanvasShape, DeckTitle, DisplayPage, FieldName, FrameAddress, IssueText, NoteSource, NoteText, PictureAddress, RequestPictures, SegmentIndex } from './boot.values.ts';

// 발표자 보기 문서의 부트 값. 서버가 HTML 에 넣는 <script type="application/json" id="ph-boot"> 이고 모드가 presenter 다.
// 같은 플레이어 문서가 다른 모드로도 뜨므로, 모드가 presenter 가 아니면 이 슬라이스는 아무것도 하지 않는다.

/** 정지 자리 하나의 노트. 구간 노트는 그 구간의 모든 자리에 같고, 멈춤점 노트는 그 멈춤점에서만 보인다(도착 화면에는 없다) */
export class StopNotes {
	declare private readonly nominal: void;
	constructor(
		readonly segment: SegmentIndex,
		readonly beat: BeatIndex,
		readonly notes: NoteText | null,
		readonly beatNotes: NoteText | null,
		readonly anchor: StopAnchor | null = null,
		/** 허브에서 구간의 첫 자리에만 싣는 슬라이드 제목 */
		readonly title: DeckTitle | null = null,
		readonly page: DisplayPage | null = null
	) {}
}

/** 서버가 연 덱. 정지 자리는 덱 차례이고 번호(0부터)로 가린다 */
export class PresenterDeck {
	declare private readonly nominal: void;
	constructor(
		readonly title: DeckTitle,
		readonly canvas: CanvasShape,
		readonly stops: readonly StopNotes[],
		readonly frame: FrameAddress,
		/** 전체 보기의 그림. 구운 덱처럼 받을 곳이 없으면 null 이고 번호와 글로 보인다 */
		readonly pictures: PictureAddress | null,
		readonly source: NoteSource | null = null,
		readonly baked: BakedSource | null = null,
		readonly requestPictures: RequestPictures | null = null
	) {}
}

/** 덱 파일에서 찾은 것 하나 */
export class PresenterIssue {
	declare private readonly nominal: void;
	constructor(
		readonly rule: IssueText,
		readonly path: IssueText,
		readonly message: IssueText
	) {}
}

/** 서버가 덱을 열지 못했다. 찾은 것은 하나 이상이다 */
export class PresenterUnopened {
	declare private readonly nominal: void;
	constructor(
		readonly first: PresenterIssue,
		readonly rest: readonly PresenterIssue[]
	) {}

	get issues(): readonly PresenterIssue[] {
		return [this.first, ...this.rest];
	}
}

/** 발표자 보기 문서가 아니다(부트 값이 없거나 다른 모드다) */
export class NotPresenter {
	declare private readonly nominal: void;
}

/** 읽지 못한 부트 값. 틀린 칸을 모두 담는다 */
export class PresenterBootRejected {
	declare private readonly nominal: void;
	constructor(readonly fields: readonly FieldName[]) {}
}

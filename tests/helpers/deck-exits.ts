// 덱의 내용이 편집 화면 밖으로 나가는 출구의 목록. tests/contract/takes-leak.test.ts 가 출구마다 열어 쓰지 않는 버전이 새지 않는지 본다.
// 출구를 더하는 곳은 셋이다. 허브의 답(HubApp), 서버와 명령의 배선(src/apps), 편집 화면이 브라우저에서 보내는 미리보기. 앞의 둘은 여기 적지
// 않으면 시험이나 형 검사에 걸리고, 미리보기는 src/slices/deck-editing/preview.test.ts 가 본다.
import type { HubApp } from '../../src/apps/hub-server/compose.ts';

/** 시험이 하나씩 여는 출구 */
export const DECK_EXITS = [
	'present', 'presenter', 'presenter-card', 'card', 'capture', 'stops', 'inspection', 'thumbnail', 'version-capture', 'version-stops', 'version-thumbnail',
	'picture', 'version-picture', 'embed', 'list', 'slides', 'bake-input', 'baked-file', 'pdf', 'png', 'check', 'review', 'final'
] as const;
export type DeckExit = (typeof DECK_EXITS)[number];

/** 덱의 내용을 싣지 않는 답 */
type NoDeck = { without: string };
/** 덱 파일을 고치는 화면에 원문을 주는 답. 쓰지 않는 버전도 들어 있어야 한다 */
type ForEditing = { editing: string; exits: readonly DeckExit[] };

/** 허브가 답하는 것 전부. HubApp 에 이름이 늘거나 줄면 형 검사가 여기서 실패한다. 새 답이 덱을 실으면 출구를 더하고 시험에서 연다 */
export const HUB_ANSWERS = {
	present: ['present'], workspacePresent: ['present'],
	presenter: ['presenter', 'presenter-card'], workspacePresenter: ['presenter'],
	card: ['card', 'presenter-card'], workspaceCard: ['card'],
	capture: ['capture', 'stops', 'inspection', 'version-capture', 'version-stops'],
	workspaceCapture: ['capture', 'stops', 'inspection', 'version-capture', 'version-stops'],
	thumbnail: ['thumbnail', 'version-thumbnail'], workspaceThumbnail: ['thumbnail', 'version-thumbnail'],
	// 편집 화면이 쓰지 않는 버전을 골라 청하면 그 버전 하나를 그린다. 고르지 않은 버전은 나가지 않는다
	picture: ['picture', 'version-picture'], workspacePicture: ['picture', 'version-picture'],
	embedTestPage: ['embed'],
	// 구워 둔 HTML 이나 ZIP 파일을 그대로 내려준다
	offline: ['baked-file'],
	// PDF 는 PDF 명령과 같은 함수로 열고 같은 요청을 지어 찍는다. 실험의 HTML 과 ZIP 은 굽기 명령이 만든다
	exportDeck: ['pdf', 'png', 'baked-file'],
	decks: ['list', 'bake-input'], workspaceDecks: ['list'],
	slides: ['slides'], workspaceSlides: ['slides'],
	// 원문이 아닌 답은 실험을 견준 것과 검사한 후보를 찍는 명령(썸네일과 같은 길), 보관한 최종본(HTML 은 자동 굽기와 같은 길)이다
	writes: { editing: '편집 화면과 명령이 덱과 지난 판의 원문을 받고, 발표자 보기는 노트를 저장할 때 덱 원문을 받는다', exits: ['review', 'thumbnail', 'final', 'baked-file'] },
	stage: { without: '장면과 테마' }, workspaceStage: { without: '장면과 테마' },
	editorStage: { without: '장면과 테마' }, workspaceEditorStage: { without: '장면과 테마' },
	lacksDeck: { without: '덱이 있는지' }, workspaceLacksDeck: { without: '덱이 있는지' },
	update: { without: '이 기기의 업데이트 상태' },
	summary: { without: '세대의 요약' }, workspaceShell: { without: '이름과 세대의 요약' },
	events: { without: '세대와 구운 판이 바뀐 알림' }, workspaceEvents: { without: '세대가 바뀐 알림' },
	file: { without: '세대의 파일' }, media: { without: '매체의 바이트' },
	workspaces: { without: '작업 공간의 목록' }, workspaceHome: { without: '작업 공간의 이름' },
	closeStreams: { without: '연결을 닫는다' }, close: { without: '허브를 닫는다' }
} as const satisfies Record<keyof HubApp, readonly DeckExit[] | NoDeck | ForEditing>;

/** 덱 슬라이스에서 덱 파일의 글을 읽는 함수. 배선의 열기 함수는 시험이 그 모듈에서 스스로 찾는다 */
export const DECK_READERS = [
	'openDeckText', 'openDeckVersion', 'openUsedVersion', 'readDeckShape', 'readerFor', 'deckReviewApi', 'deckSaveApi', 'keptDeck', 'reopenedDeck'
];

/**
 * 배선에서 덱을 여는 자리와 그 함수. 새로 여는 곳이 생기면 시험이 여기 없다고 알린다. 밖으로 나가면 쓰지 않는 버전을 뗀 openDeck 이나
 * listDecks 로 열고 출구를 더한다.
 */
export const DECK_OPENED_AT: Record<string, readonly string[]> = {
	'src/apps/decks.server.ts': ['readerFor'],
	'src/apps/open-deck.server.ts': ['openDeckSource', 'openInspectionDeck', 'openOriginalSource'],
	'src/apps/deck-version.server.ts': ['openUsedVersion'],
	'src/apps/look-picture.server.ts': ['openDeckVersion', 'openDeckWithTakes'],
	// 매체 검사는 쓰지 않는 버전의 매체까지 이름만 모은다
	'src/apps/library.server.ts': ['listDeckMedia'],
	'src/apps/cli/check-media.ts': ['listDeckMedia'],
	'src/apps/requests.server.ts': ['readDeckShape'],
	// 애셋을 지워도 되는지 볼 때 덱의 제목과 매체 이름만 읽는다. 쓰지 않는 버전의 매체도 쓰는 것으로 센다
	'src/apps/hub-server/library-api.server.ts': ['readDeckShape'],
	'src/apps/cli/bake-ports.ts': ['openBakeDeck'],
	'src/apps/cli/hub.ts': ['openCheckedDeck', 'openDeckText', 'openPrintDeck', 'readDeckShape'],
	'src/apps/cli/pdf.ts': ['openPrintDeck'],
	'src/apps/cli/print-deck.ts': ['openDeckToCheck', 'openDeckWithMedia'],
	'src/apps/hub-server/authoring.server.ts': ['openDeckWithMedia'],
	'src/apps/hub-server/compose.ts': [
		'deckReviewApi', 'deckSaveApi', 'keptDeck', 'listDecksForScreen', 'listSlides', 'openBakeDeck', 'openDeck', 'openDeckText', 'openDeckWithMedia',
		'openInspectionWithMedia', 'openLookWithMedia', 'openPdfDeck', 'openPresentation', 'openVersionWithMedia', 'reopenedDeck'
	],
	// 미리 찍을 그림을 고르려고 읽는다. 그림은 썸네일과 편집 화면의 그림을 청할 때와 같은 길로 찍는다
	'src/apps/hub-server/listed-pictures.server.ts': ['listDecks', 'openDeckWithTakes'],
	'src/apps/hub-server/validate-write.server.ts': ['listDecksToCheck'],
	// 비교 화면에서 고른 판을 열고, 편집기와 같은 미리보기로 쓰는 버전만 틀에 보낸다.
	'src/routes/(hub)/w/[name]/changes/+page.svelte': ['openDeckText']
};

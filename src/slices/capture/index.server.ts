// PDF 명령은 모든 정지 자리를 한 쪽씩 찍는다. 장면 검사는 지정한 순서대로 화면과 검사 결과를 받는다. 허브는 같은 경로로 썸네일을 찍고 저장한다.
export { capturePdf, capturePng, type CapturePdfInputJson, type CapturePdfJson, type PdfEngine } from './pdf.server.ts';
export type { InspectScreen, MeasureBody, ReadTextSizes, ServeMedia } from './ports.ts';
export type { DeckStopJson } from './deck-stop-order.server.ts';
export { captureDeckStops, type DeckStopsInputJson } from './deck-stops.server.ts';
export { captureScreens, type ScreenRequest, type ScreenResult } from './stops.server.ts';
export { createThumbnails } from './thumbnails.server.ts';
export { createPicturesAhead, type ListedPictures } from './pictures-ahead.server.ts';
export type { ReadThumbnail, ThumbnailInput } from './ports.ts';
export { createBakeVerifier, type BakeVerifier } from './bake-verifier.server.ts';
export type { BakeCheck, BakeComparison, BakeComparisonInput, BakeFailure, BakeVersion } from './bake-comparison.server.ts';
export { samePlaybacks } from './same-playbacks.server.ts';
export type { SamePlaybackInput } from './same-playback.server.ts';

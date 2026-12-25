// PDF 명령과 덱 검사(stage-build 의 pdfMain, deckCheckMain)에 거는 함수. 덱은 deck-catalog 가 열고, 그 덱이 가리키는 원본을 deck-catalog 가 골라 내용 뿌리를
// 묶은 media 의 창구에 파생본을 묻는다(발표 화면의 배선 src/apps/hub-server/compose.ts 의 deckPage 와 같은 길). 찍는 일은 capture 가
// 하고, 매체는 같은 뿌리의 창구에서 읽는다.
import { captureDeckStops, capturePdf } from '../../slices/capture/index.server.ts';
import { openDeckWithMedia } from '../open-deck.server.ts';
import { captureMedia } from '../../platform/capture-server.server.ts';
import { openMediaShelf } from '../../slices/media/index.server.ts';
import { overflowsInPage } from '../../slices/scene-check/index.server.ts';
import type { CapturePdf, DrawDeckStops, OpenPrintDeck } from '../../slices/stage-build/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';

export const openPrintDeck: OpenPrintDeck = (o) =>
	openDeckWithMedia(o, openMediaShelf({ contentRoot: o.contentRoot, hubRoot: o.hubRoot }, { readCheckout }));

export const printDeck: CapturePdf = (o) => {
	const shelf = openMediaShelf({ contentRoot: o.contentRoot, hubRoot: o.hubRoot }, { readCheckout });
	return capturePdf(o, { serveMedia: captureMedia(shelf.serve) });
};

export const drawDeckStops: DrawDeckStops = (o) => {
	const shelf = openMediaShelf({ contentRoot: o.contentRoot, hubRoot: o.hubRoot }, { readCheckout });
	return captureDeckStops(o, { serveMedia: captureMedia(shelf.serve), inspect: overflowsInPage });
};

// PDF 명령(stage-build 의 pdfMain)에 거는 함수. 덱은 deck-catalog 가 열고, 그 덱이 가리키는 원본을 deck-catalog 가 골라 내용 뿌리를
// 묶은 media 의 창구에 파생본을 묻는다(발표 화면의 배선 src/apps/hub-server/compose.ts 의 deckPage 와 같은 길). 찍는 일은 capture 가
// 하고, 매체는 같은 뿌리의 창구에서 읽는다.
import { capturePdf } from '../../slices/capture/index.server.ts';
import { openDeck, openedDeckMediaUses } from '../../slices/deck-catalog/index.server.ts';
import { openMediaShelf } from '../../slices/media/index.server.ts';
import type { CapturePdf, OpenPrintDeck } from '../../slices/stage-build/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';

export const openPrintDeck: OpenPrintDeck = async (o) => {
	const opened = await openDeck({ contentRoot: o.contentRoot, id: o.id, scenes: o.scenes });
	const shelf = openMediaShelf({ contentRoot: o.contentRoot, hubRoot: o.hubRoot }, { readCheckout });
	return { opened, derived: await shelf.derived({ contentRoot: o.contentRoot, uses: openedDeckMediaUses(opened, o.scenes) }) };
};

export const printDeck: CapturePdf = (o) => {
	const shelf = openMediaShelf({ contentRoot: o.contentRoot, hubRoot: o.hubRoot }, { readCheckout });
	return capturePdf(o, { readMedia: (sha256) => shelf.read(sha256) });
};

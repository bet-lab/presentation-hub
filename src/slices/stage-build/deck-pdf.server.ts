import * as v from 'valibot';
import { deckIsMissing, sceneMetasOf, type DerivedMediaJson, type GenerationsJson, type OpenedDeckJson, type SceneMetaListJson } from './generation.wire.ts';
import { preparePdf, type ExpandPrintDeck, type PdfEngineJson, type PdfPagesJson, type PdfRequestJson, type PdfResultJson } from './pdf-request.server.ts';
import { deckFile, plainText } from './serve.server.ts';

// 허브가 요청을 받을 때마다 라이브 덱의 PDF 를 찍어 내려준다. HTML 과 ZIP 은 저장할 때 구워 두지만(live-bakes), PDF 는 받는 사람이
// 있을 때만 만든다. 찍는 동안에는 쓰기를 막지 않는다: 덱과 세대를 읽는 구간만 라이브의 읽기 안에서 돈다.

const Wanted = v.strictObject({ pages: v.picklist(['slide', 'stop']) });

/** PDF 를 찍는 데 받는 것. read 는 라이브의 세대와 내용 폴더를 함께 읽는 구간이고, capturePdf 는 signal 이 끊기면 찍기를 그만두고 던진다 */
export type DeckPdfPorts = {
	hubRoot: string;
	read<T>(use: (snapshot: GenerationsJson, contentRoot: string) => Promise<T>): Promise<T>;
	openDeck(o: { contentRoot: string; id: string; scenes: SceneMetaListJson }): Promise<{ opened: OpenedDeckJson; derived: DerivedMediaJson }>;
	expandDeck: ExpandPrintDeck;
	capturePdf(o: PdfRequestJson, signal: AbortSignal): Promise<PdfResultJson>;
};

/** 요청 본문의 쪽을 가르는 단위. JSON 이 아니거나 꼴이 다르면 null 이다. 다른 사이트의 폼은 JSON 을 보낼 수 없다 */
async function wantedPages(request: Request) {
	if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return null;
	const body: unknown = await request.json().catch(() => null);
	return v.is(Wanted, body) ? body.pages : null;
}

/** work 를 기다리되, signal 이 끊기면 곧바로 그 까닭을 던진다. 이미 시작한 work 의 한 걸음은 뒤에서 끝난다 */
const unlessAborted = <T>(signal: AbortSignal, work: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
	const leave = (): void => reject(signal.reason);
	if (signal.aborted) leave();
	signal.addEventListener('abort', leave, { once: true });
	void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave));
});

/** 내보내기 창이 선택한 덱의 사본과 쪽 나눔. 오프라인 파일 창과 촬영 자리를 공유한다. */
type ExportSource = { read: DeckPdfPorts['read']; pages: PdfPagesJson; engine: PdfEngineJson };

/** 지금 저장된 덱으로 찍을 요청, 또는 찍지 않는 까닭을 적은 답. */
const prepare = (o: DeckPdfPorts, id: string, pages: PdfPagesJson, signal: AbortSignal, source?: ExportSource) => (source?.read ?? o.read)(async (snapshot, contentRoot): Promise<PdfRequestJson | Response> => {
	// 읽을 차례를 기다리는 동안 끊은 요청이 라이브의 쓰기를 붙들지 않게 한다
	signal.throwIfAborted();
	const { generation } = snapshot;
	const { opened, derived } = await o.openDeck({ contentRoot, id, scenes: sceneMetasOf(snapshot) });
	signal.throwIfAborted();
	if (deckIsMissing(opened) !== null) return plainText(404, '덱을 찾을 수 없습니다.');
	if (generation === null) return plainText(503, '허브가 아직 덱을 열 수 없습니다. 잠시 뒤 다시 받아 주세요.');
	const prepared = await preparePdf({
		id, generation, opened, derived, pages, engine: source?.engine ?? 'chromium', contentRoot, hubRoot: o.hubRoot, expandDeck: o.expandDeck
	});
	return prepared.ok ? prepared.request : plainText(409, '덱에 문제가 있어 PDF를 만들지 못했습니다. 덱 목록에서 문제를 확인해 주세요.');
});

/**
 * 라이브 덱의 PDF 를 찍어 주는 함수. 브라우저를 띄우는 일이라 한 번에 하나만 찍고, 그동안 온 요청은 429 로 답한다. 받는 쪽이 끊으면
 * 덱을 읽는 중이어도 자리를 바로 비운다. 그림이나 글꼴을 읽지 못한 화면이 있으면 409 와 그 번호를 알리고 파일을 내려주지 않는다
 */
export function createDeckPdf(o: DeckPdfPorts) {
	let busy = false;
	return async (request: Request, id: string, source?: ExportSource): Promise<Response> => {
		const pages = source?.pages ?? await wantedPages(request);
		if (pages === null) return plainText(400, 'PDF의 쪽을 나누는 방법을 읽지 못했습니다.');
		if (busy) return plainText(429, '다른 PDF를 만드는 중입니다. 끝난 뒤 다시 받아 주세요.');
		busy = true;
		try {
			const ready = await unlessAborted(request.signal, prepare(o, id, pages, request.signal, source));
			if (ready instanceof Response) return ready;
			const result = await o.capturePdf(ready, request.signal);
			if (result.ok) return deckFile(id, 'pdf', { bytes: Buffer.from(result.pdf), size: result.pdf.length });
			console.error(`${id} 덱의 PDF 를 찍지 못했다(${result.stop === null ? '덱을 열지 못했다' : `정지 자리 ${result.stop + 1}`}): ${result.message}`);
			return plainText(409, result.stop === null
				? '덱을 열지 못해 PDF를 만들지 못했습니다. 덱 목록에서 문제를 확인해 주세요.'
				: `${result.stop + 1}번째 장면의 그림이나 글꼴을 읽지 못해 PDF를 만들지 못했습니다. 편집기에서 그 장면을 확인해 주세요.`);
		} catch (error) {
			// 받는 쪽이 창을 닫았으면 알릴 곳이 없다
			if (!request.signal.aborted) console.error(`${id} 덱의 PDF 를 찍지 못했다`, error);
			return plainText(503, '허브가 PDF를 만들지 못했습니다. 잠시 뒤 다시 받아 주세요.');
		} finally {
			busy = false;
		}
	};
}

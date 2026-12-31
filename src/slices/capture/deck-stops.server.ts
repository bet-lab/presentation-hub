import type { Page } from 'playwright';
import { withCaptureBrowser } from '../../platform/capture-browser.server.ts';
import { startCaptureServer } from '../../platform/capture-server.server.ts';
import { drawInOrder, type DeckStopJson, type MissingJson } from './deck-stop-order.server.ts';
import type { BodyGapsJson, InspectScreen, MeasureBody, ReadTextSizes, ServeMedia, TextSizesJson } from './ports.ts';
import { takeStops } from './stops.server.ts';

/**
 * 문서마다 그려 볼 자리(indices)와, 내용이 다 든 모습이라 본문의 균형을 잴 자리(settled. 재지 않을 문서는 null). 문서의 덱은 모두 정지
 * 자리가 stops 개다
 */
export type DeckStopsInputJson = {
	generationDir: string;
	generationId: string;
	canvas: { w: number; h: number };
	stops: number;
	documents: { document: string; indices: number[]; settled: number | null }[];
};

export const missingInPage = (): MissingJson[] => {
	const deck: { missing(): readonly MissingJson[] } = Reflect.get(window, '__deck');
	return deck.missing().map(({ segment, item, font }) => ({ segment, item, font }));
};

/** 옮기지 못한 구간에 무대가 놓는 상자(stage 의 unmigratedBox). 제목 줄과 까닭 줄을 잇는다 */
export const unmigratedInPage = (scope: 'visible' | 'all') => {
	const boxes = document.querySelectorAll<HTMLElement>('[data-unmigrated-scene]');
	const box = [...boxes].find((item) => scope === 'all' || item.checkVisibility({ opacityProperty: true }));
	return box ? {
		segmentId: box.dataset.unmigratedSegment,
		text: [...box.querySelectorAll('p')].map((line) => line.textContent).join('. ')
	} : null;
};

/** 본문을 찍는 한도. 준비를 마친 화면이라 바로 찍힌다 */
const BODY_LIMIT = 5_000;
/** 쪽 번호와 출처 줄은 장면의 그림이 아니다. Playwright 는 이 스타일을 찍는 동안만, 무대의 그림자 트리 안까지 건다 */
const NO_PAGE_FRAME = '.ph-page-frame { visibility: hidden !important }';

/** 본문의 위아래 빈자리. 이 값은 경고에만 쓰므로, 재지 못한 것을 그 자리의 실패로 만들지 않는다 */
async function bodyGaps(page: Page, body: MeasureBody): Promise<BodyGapsJson | null> {
	try {
		const clip = await page.evaluate(body.find);
		if (clip === null) return null;
		const { x, y, width, height } = clip;
		return await body.measure(await page.screenshot({ clip: { x, y, width, height }, style: NO_PAGE_FRAME, timeout: BODY_LIMIT }), clip);
	} catch {
		return null;
	}
}

/** 보이는 글의 크기. 본문의 균형처럼 경고에만 쓰므로, 읽지 못한 것을 그 자리의 실패로 만들지 않는다 */
const readType = (page: Page, { tokens, read }: ReadTextSizes): Promise<TextSizesJson | null> => page.evaluate(read, tokens).catch(() => null);

/**
 * 멈춤점마다 그려 보고 잰다. 준비하지 못한 자리는 그 까닭을 적고 문서를 새로 열어 이으며, 어디서 그만둘지는 drawInOrder 가 정한다.
 * 그래서 돌려준 자리가 청한 자리보다 적을 수 있다. 브라우저를 띄우지 못하는 것처럼 덱과 무관한 실패는 던진다
 */
export async function captureDeckStops(
	o: DeckStopsInputJson, ports: { serveMedia: ServeMedia; inspect: InspectScreen; body: MeasureBody; type: ReadTextSizes }
): Promise<DeckStopJson[]> {
	const server = await startCaptureServer({ generationDir: o.generationDir, generationId: o.generationId, serveMedia: ports.serveMedia });
	try {
		return await withCaptureBrowser('chromium', async (withPage) => {
			const urls = o.documents.map(({ document }) => server.add(document));
			return drawInOrder(o.documents.map(({ indices }) => indices), async (document, indices) => {
				const drawn: DeckStopJson[] = [];
				const result = await withPage(o.canvas, (page) =>
					takeStops(page, urls[document] ?? '', { stops: o.stops, indices }, async (at) => {
						const unmigrated = await page.evaluate(unmigratedInPage, 'all' as const);
						if (unmigrated !== null) {
							drawn.push({ at, ok: true, findings: [], missing: [], unmigrated: unmigrated.text });
							return;
						}
						const findings = await page.evaluate(ports.inspect, { ...o.canvas, quote: true });
						if (typeof findings === 'string') throw new Error(findings);
						const missing = await page.evaluate(missingInPage);
						const body = at === o.documents[document]?.settled ? await bodyGaps(page, ports.body) : null;
						const type = await readType(page, ports.type);
						drawn.push({ at, ok: true, findings, missing, ...(body && { body }), ...(type && { type }) });
					})
				);
				return { drawn, failure: result.ok ? null : result };
			});
		});
	} finally {
		await server.close();
	}
}

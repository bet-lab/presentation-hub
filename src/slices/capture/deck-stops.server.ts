import { withCaptureBrowser } from '../../platform/capture-browser.server.ts';
import { startCaptureServer } from '../../platform/capture-server.server.ts';
import { drawInOrder, type DeckStopJson, type MissingJson } from './deck-stop-order.server.ts';
import type { InspectScreen, ServeMedia } from './ports.ts';
import { takeStops } from './stops.server.ts';

/** 문서마다 그려 볼 자리(indices). 문서의 덱은 모두 정지 자리가 stops 개다 */
export type DeckStopsInputJson = {
	generationDir: string;
	generationId: string;
	canvas: { w: number; h: number };
	stops: number;
	documents: { document: string; indices: number[] }[];
};

const missingInPage = (): MissingJson[] => {
	const deck: { missing(): readonly MissingJson[] } = Reflect.get(window, '__deck');
	return deck.missing().map(({ segment, item, font }) => ({ segment, item, font }));
};

/** 옮기지 못한 구간에 무대가 놓는 상자(stage 의 unmigratedBox). 제목 줄과 까닭 줄을 잇는다 */
const unmigratedInPage = (): string | null => {
	const box = document.querySelector('[data-unmigrated-scene]');
	return box && [...box.querySelectorAll('p')].map((line) => line.textContent).join('. ');
};

/**
 * 멈춤점마다 그려 보고 잰다. 준비하지 못한 자리는 그 까닭을 적고 문서를 새로 열어 이으며, 어디서 그만둘지는 drawInOrder 가 정한다.
 * 그래서 돌려준 자리가 청한 자리보다 적을 수 있다. 브라우저를 띄우지 못하는 것처럼 덱과 무관한 실패는 던진다
 */
export async function captureDeckStops(
	o: DeckStopsInputJson, ports: { serveMedia: ServeMedia; inspect: InspectScreen }
): Promise<DeckStopJson[]> {
	const server = await startCaptureServer({ generationDir: o.generationDir, generationId: o.generationId, serveMedia: ports.serveMedia });
	try {
		return await withCaptureBrowser('chromium', async (withPage) => {
			const urls = o.documents.map(({ document }) => server.add(document));
			return drawInOrder(o.documents.map(({ indices }) => indices), async (document, indices) => {
				const drawn: DeckStopJson[] = [];
				const result = await withPage(o.canvas, (page) =>
					takeStops(page, urls[document] ?? '', { stops: o.stops, indices }, async (at) => {
						const unmigrated = await page.evaluate(unmigratedInPage);
						if (unmigrated !== null) {
							drawn.push({ at, ok: true, findings: [], missing: [], unmigrated });
							return;
						}
						const findings = await page.evaluate(ports.inspect, { ...o.canvas, quote: true });
						if (typeof findings === 'string') throw new Error(findings);
						drawn.push({ at, ok: true, findings, missing: await page.evaluate(missingInPage) });
					})
				);
				return { drawn, failure: result.ok ? null : result };
			});
		});
	} finally {
		await server.close();
	}
}

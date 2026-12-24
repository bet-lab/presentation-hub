import { withCaptureBrowser } from '../../platform/capture-browser.server.ts';
import { startCaptureServer } from '../../platform/capture-server.server.ts';
import type { InspectScreen, ServeMedia } from './ports.ts';
import { takeStops } from './stops.server.ts';

/** 잇달아 이만큼 실패하면 멈춘다. 덱 전체에 걸친 문제라면 자리마다 한도까지 기다리게 된다 */
const FAILURES_IN_A_ROW = 3;

type MissingJson = { segment: number | null; item: number | null; font: string | null };

/** 문서마다 그려 볼 자리(indices). 문서의 덱은 모두 정지 자리가 stops 개다 */
export type DeckStopsInputJson = {
	generationDir: string;
	generationId: string;
	canvas: { w: number; h: number };
	stops: number;
	documents: { document: string; indices: number[] }[];
};

/**
 * 그려 본 자리마다의 결과. findings 는 넘친 곳, missing 은 걸지 못한 덧씌운 값이다. unmigrated 는 장면 대신 놓인 안내 상자의 글이고,
 * 그때는 넘친 곳과 걸지 못한 값을 적지 않는다
 */
export type DeckStopJson = { at: number } & (
	{ ok: true; findings: string[]; missing: MissingJson[]; unmigrated?: string } | { ok: false; message: string }
);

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
 * 멈춤점마다 그려 보고 잰다. 준비하지 못한 자리는 그 까닭을 적고 문서를 새로 열어 다음 자리부터 잇는다. 세 자리가 잇달아 실패하면
 * 멈추므로, 돌려준 자리가 청한 자리보다 적을 수 있다. 브라우저를 띄우지 못하는 것처럼 덱과 무관한 실패는 던진다
 */
export async function captureDeckStops(
	o: DeckStopsInputJson, ports: { serveMedia: ServeMedia; inspect: InspectScreen }
): Promise<DeckStopJson[]> {
	const server = await startCaptureServer({ generationDir: o.generationDir, generationId: o.generationId, serveMedia: ports.serveMedia });
	try {
		return await withCaptureBrowser('chromium', async (withPage) => {
			const done: DeckStopJson[] = [];
			let failures = 0;
			for (const { document, indices } of o.documents) {
				const url = server.add(document);
				let left = indices;
				while (left.length > 0) {
					const drawn: DeckStopJson[] = [];
					const result = await withPage(o.canvas, (page) =>
						takeStops(page, url, { stops: o.stops, indices: left }, async (at) => {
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
					if (result.ok) {
						done.push(...drawn);
						failures = 0;
						break;
					}
					// 문서를 열지 못했거나 처음 연 자리에서 실패했으면 다음에 그릴 자리의 실패다
					const at = left.find((index) => index === result.stop) ?? left[0] ?? 0;
					const before = drawn.filter((stop) => stop.at < at);
					done.push(...before, { at, ok: false, message: result.message });
					failures = before.length > 0 ? 1 : failures + 1;
					if (failures === FAILURES_IN_A_ROW) return done;
					left = left.filter((index) => index > at);
				}
			}
			return done;
		});
	} finally {
		await server.close();
	}
}

import type { Page } from 'playwright';
import { startCaptureServer } from '../../platform/capture-server.server.ts';
import { imagePages, joinPages, pageCount } from './assemble.server.ts';
import { redrawOnNetworkChange, takeStops, unmigratedInPage } from './stops.server.ts';
import { missingInPage } from './deck-stops.server.ts';
import { printScript, type ScriptPrintJson } from './script.server.ts';
import { withCaptureBrowser, type WithPage } from '../../platform/capture-browser.server.ts';
import type { ServeMedia } from './ports.ts';

// 덱의 정지 자리마다 한 쪽인 PDF 를 찍는다. 찍을 자리(path)를 받으면 그 자리만 찍는다. 허브 서버 없이 돈다: 이 기기의 빈 포트에 캡처 서버를 띄워 캡처 문서와 그 세대의
// 파일, 매체를 내주고, 브라우저로 그 문서를 연다. 정지 자리마다 캡처 창구(window.__deck)로 그 자리에 가서(seek) 준비되기를
// 기다린다(ready: 장면의 준비 약속, 문서의 글꼴, 프레임 둘). 그 자리에서 받지 못한 파일, 받았지만 그리지 못하는 그림, 읽지 못한
// 영상, 페이지 오류, 장면 대신 놓인 안내 상자(지금 허브의 판으로 옮기지 못한 구간)가 있으면 그 정지 자리 번호와 함께 실패한다.
// - chromium: Chrome 의 page.pdf 로 한 쪽을 찍는다. 쪽 크기는 논리 캔버스, 여백 0, 배율 1, 배경 인쇄, 화면 매체다. 글은 글로 남는다.
//   찍은 것이 한 쪽인지 본 뒤 차례로 잇는다.
// - webkit: WebKit 이 찍은 화면을 한 쪽에 하나씩 깐 그림 PDF 다. 두 엔진의 결과를 견주는 데만 쓴다.
// Playwright 는 찍을 때만 불러온다.

export type PdfEngine = 'chromium' | 'webkit';

/**
 * 찍을 것. generationDir 와 generationId 는 빌드한 세대, document 는 그 세대의 플레이어 문서에 캡처 모드의 부트 값을 넣은 글,
 * canvas 는 덱의 논리 캔버스(px), title 은 PDF 의 제목이다. path 는 찍을 정지 자리(indices)와 덱의 정지 자리 수(stops)이고, null 이면
 * 모든 자리를 찍는다
 */
export type CapturePdfInputJson = {
	generationDir: string;
	generationId: string;
	document: string;
	canvas: { w: number; h: number };
	title: string;
	engine: PdfEngine;
	path: { stops: number; indices: number[] } | null;
	/** 범위 PDF와 PNG는 이 자리에서 시작하고 보이는 장만 그린다. */
	captureAt?: number;
	script?: ScriptPrintJson;
};

/** 찍은 PDF 와 쪽 수, 또는 실패한 정지 자리(0부터. 덱을 열지 못했으면 null)와 까닭 */
export type CapturePdfJson = { ok: true; pdf: Uint8Array; pages: number } | { ok: false; stop: number | null; segmentId?: string; message: string };

/** 지금 화면을 한 쪽으로 찍는다. 한 쪽짜리 PDF(chromium)나 PNG(webkit), 한 쪽이 아니면 실패한다 */
async function shoot(page: Page, o: CapturePdfInputJson): Promise<Uint8Array> {
	// 무대는 옮기지 못한 구간을 실패로 치지 않는다. 그대로 찍으면 오류 안내가 든 PDF 를 다 만든 것으로 알린다
	const unmigrated = await page.evaluate(unmigratedInPage);
	if (unmigrated !== null) throw Object.assign(new Error(unmigrated.text), { segmentId: unmigrated.segmentId });
	if (o.script) {
		// 172pt 폭으로 인쇄할 때 약 300dpi다. 글과 도식은 PNG로 또렷하게 두고, 사진처럼 JPEG가 절반보다 작은 장만 줄인다.
		const { default: sharp } = await import('sharp');
		const small = sharp(await page.screenshot()).resize(720);
		const [png, jpeg] = await Promise.all([small.clone().png().toBuffer(), small.clone().jpeg({ quality: 90, chromaSubsampling: '4:4:4' }).toBuffer()]);
		return jpeg.length * 2 < png.length ? jpeg : png;
	}
	if (o.engine === 'webkit') return page.screenshot();
	const pdf = await page.pdf({
		width: `${o.canvas.w}px`,
		height: `${o.canvas.h}px`,
		margin: { top: '0', right: '0', bottom: '0', left: '0' },
		scale: 1,
		printBackground: true
	});
	const pages = await pageCount(pdf);
	if (pages !== 1) throw new Error(`찍은 것이 한 쪽이 아니다(${pages}쪽)`);
	return pdf;
}

type Ports = { serveMedia: ServeMedia; signal?: AbortSignal };

/** PDF와 한 장의 PNG가 같은 문서와 준비 검사, 재시도, 취소를 쓴다. 논리 캔버스는 그대로 둔다. */
async function capturePages(o: CapturePdfInputJson, ports: Ports, withPage: WithPage, take: (page: Page) => Promise<Uint8Array>) {
	const { signal } = ports;
	signal?.throwIfAborted();
	const server = await startCaptureServer({ generationDir: o.generationDir, generationId: o.generationId, serveMedia: ports.serveMedia });
	try {
		const url = server.add(o.document);
		return await redrawOnNetworkChange(url, o.canvas, withPage, async (page) => {
			const stop = (): void => { void page.close().catch(() => {}); };
			signal?.addEventListener('abort', stop, { once: true });
			try {
				signal?.throwIfAborted();
				return await takeStops(page, url, o.path, () => take(page), o.captureAt);
			} finally {
				signal?.removeEventListener('abort', stop);
			}
		});
	} finally {
		await server.close();
	}
}

/**
 * 덱의 PDF 를 찍는다. 준비되지 않거나(한도 안에 준비 신호가 오지 않았다, 장면이 준비되지 못했다) 매체를 읽지 못한 정지 자리가
 * 있으면 그 자리에서 멈추고 그 번호와 까닭을 돌려준다. 브라우저를 띄우지 못하는 것처럼 덱과 무관한 실패는 던진다. signal 이 끊기면
 * 찍던 쪽을 닫고 그 까닭을 던진다
 */
export async function capturePdf(o: CapturePdfInputJson, ports: Ports): Promise<CapturePdfJson> {
	return withCaptureBrowser(o.engine, async (withPage): Promise<CapturePdfJson> => {
		let lang = '';
		const result = await capturePages(o, ports, withPage, async (page) => {
			const shot = await shoot(page, o);
			// 언어는 찍은 문서가 실제로 쓴 값을 따른다. HTML 과 PDF 가 달라지지 않는다.
			lang = await page.evaluate(() => document.documentElement.lang);
			return shot;
		});
		ports.signal?.throwIfAborted();
		if (!result.ok) return result;
		const { shots } = result;
		if (o.script) {
			const script = o.script;
			return withPage(o.canvas, page => printScript(page, o.title, script, shots, ports.signal));
		}
		const about = { title: o.title, lang };
		const pdf = o.engine === 'webkit' ? await imagePages(shots, o.canvas, about) : await joinPages(shots, about);
		return { ok: true, pdf, pages: shots.length };
	});
}

/** 한 장을 받을 때는 빠진 장면의 안내 상자나 대체 글꼴을 원래 화면으로 내주지 않는다. */
export async function capturePng(o: CapturePdfInputJson, ports: Ports) {
	if (o.path?.indices.length !== 1) throw new Error('PNG로 찍을 자리는 하나여야 합니다.');
	const result = await withCaptureBrowser(o.engine, withPage => capturePages(o, ports, withPage, async (page) => {
		const failure = await page.evaluate(() => document.querySelector<HTMLElement>('[data-capture-failure]')?.dataset.captureFailure);
		if (failure || (await page.evaluate(missingInPage)).some(({ font }) => font !== null)) throw new Error('테마나 글꼴을 읽지 못했습니다.');
		const broken = await page.evaluate(unmigratedInPage);
		if (broken) throw Object.assign(new Error('장면의 버전을 옮기지 못했습니다. ' + broken.text), { segmentId: broken.segmentId });
		return page.screenshot({ type: 'png' });
	}), 2);
	ports.signal?.throwIfAborted();
	return result.ok ? { ok: true as const, png: result.shots[0] } : result;
}

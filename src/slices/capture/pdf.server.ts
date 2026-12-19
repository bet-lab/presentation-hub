import type { Page } from '@playwright/test';
import { startCaptureServer } from '../../platform/capture-server.server.ts';
import { imagePages, joinPages, pageCount } from './assemble.server.ts';
import type { ReadMedia } from './ports.ts';

// 덱의 정지 자리마다 한 쪽인 PDF 를 찍는다. 허브 서버 없이 돈다: 이 기기의 빈 포트에 캡처 서버를 띄워 캡처 문서와 그 세대의
// 파일, 매체를 내주고, 브라우저로 그 문서를 연다. 정지 자리마다 캡처 창구(window.__deck)로 그 자리에 가서(seek) 준비되기를
// 기다린다(ready: 장면의 준비 약속, 문서의 글꼴, 프레임 둘). 그 자리에서 받지 못한 파일, 받았지만 그리지 못하는 그림, 읽지 못한
// 영상, 페이지 오류가 있으면 그 정지 자리 번호와 함께 실패한다.
// - chromium: Chrome 의 page.pdf 로 한 쪽을 찍는다. 쪽 크기는 논리 캔버스, 여백 0, 배율 1, 배경 인쇄, 화면 매체다. 글은 글로 남는다.
//   찍은 것이 한 쪽인지 본 뒤 차례로 잇는다.
// - webkit: WebKit 이 찍은 화면을 한 쪽에 하나씩 깐 그림 PDF 다. 두 엔진의 결과를 견주는 데만 쓴다.
// Playwright 는 찍을 때만 불러온다(capturePdf 안의 import()).

export type PdfEngine = 'chromium' | 'webkit';

/**
 * 찍을 것. generationDir 와 generationId 는 빌드한 세대, document 는 그 세대의 플레이어 문서에 캡처 모드의 부트 값을 넣은 글,
 * canvas 는 덱의 논리 캔버스(px), title 은 PDF 의 제목이다
 */
export type CapturePdfInputJson = {
	generationDir: string;
	generationId: string;
	document: string;
	canvas: { w: number; h: number };
	title: string;
	engine: PdfEngine;
};

/** 찍은 PDF 와 쪽 수, 또는 실패한 정지 자리(0부터. 덱을 열지 못했으면 null)와 까닭 */
export type CapturePdfJson = { ok: true; pdf: Uint8Array; pages: number } | { ok: false; stop: number | null; message: string };

/** 정지 자리 하나를 기다리는 한도(ms). 캡처 창구의 준비 한도(15초)와 장면을 불러오는 한도(15초)를 넉넉히 덮는다 */
const STOP_LIMIT = 60_000;
/** 그림을 기다리는 한도(ms). 캡처 창구의 준비 한도와 같다 */
const IMAGE_LIMIT = 15_000;

/**
 * 문서 안에서 돈다. at 이 있으면 그 정지 자리로 가고, 준비되기를 기다린 뒤 덱의 정지 자리 수를 돌려준다. 캡처 창구가 거절하면
 * 까닭의 이름과 글을 돌려준다(no-deck, deck-rejected, seek-out-of-range, seek-superseded, ready-timeout, ready-failed)
 */
const settleInPage = async (at: number | null): Promise<number | string> => {
	const isDeck = (raw: unknown): raw is { stops(): number; seek(to: number): Promise<void>; ready(): Promise<void> } =>
		typeof raw === 'object' && raw !== null && 'stops' in raw && 'seek' in raw && 'ready' in raw;
	const deck: unknown = Reflect.get(window, '__deck');
	if (!isDeck(deck)) return '플레이어 문서에 캡처 창구(window.__deck)가 없다';
	try {
		if (at !== null) await deck.seek(at);
		await deck.ready();
		return deck.stops();
	} catch (reason) {
		return reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
	}
};

/**
 * 문서 안에서 돈다. 출처를 가진 그림(<img>)이 아직 받는 중이면 null, 모두 끝났으면 받았지만 그리지 못하는 그림(폭이 0)의 주소와
 * 오류가 난 영상의 주소다. 준비 신호로 그림을 기다리지 않는 장면도 그림이 든 쪽으로 찍히게 한다. 숨겨 미리 띄운 앞뒤 구간의 것도
 * 센다(캡처 창구가 그 구간의 실패를 그 자리의 실패로 보는 것과 같다)
 */
const brokenMediaInPage = (): string[] | null => {
	const sourced = (img: HTMLImageElement): boolean =>
		img.currentSrc !== '' ||
		(img.getAttribute('src') ?? '') !== '' ||
		(img.getAttribute('srcset') ?? '') !== '' ||
		(img.parentElement instanceof HTMLPictureElement && img.parentElement.querySelector('source[srcset]') !== null);
	const where = (url: string): string => (url === '' ? '(주소 없음)' : new URL(url).pathname);
	const images = [...document.images].filter(sourced);
	if (images.some((img) => img.loading !== 'lazy' && !img.complete)) return null;
	const brokenImages = images.filter((img) => img.complete && img.naturalWidth === 0).map((img) => `그림 ${where(img.currentSrc || img.src)}`);
	const brokenVideos = [...document.querySelectorAll('video')]
		.filter((video) => video.error !== null)
		.map((video) => `영상 ${where(video.currentSrc || video.src)}(오류 ${video.error?.code ?? '?'})`);
	return [...brokenImages, ...brokenVideos];
};

/** 캡처 서버가 내주는 자리(세대 폴더와 매체)의 요청인지. 그 밖의 요청(브라우저가 스스로 청하는 것)은 세지 않는다 */
const isOurs = (url: string): boolean => {
	const path = new URL(url).pathname;
	return path.startsWith('/g/') || path.startsWith('/media/');
};

/** work 가 ms 안에 끝나지 않으면 what 으로 거절한다 */
async function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
	let timer: NodeJS.Timeout | undefined;
	const limit = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(what)), ms);
	});
	try {
		return await Promise.race([work, limit]);
	} finally {
		clearTimeout(timer);
	}
}

/** 받지 못한 파일과 페이지 오류를 problems 에 적는다. 캡처 창구는 받지 못한 테마 스타일·글꼴·매체를 알리지 않으므로 요청을 직접 듣는다 */
function watch(page: Page, problems: string[]): void {
	page.on('pageerror', (error) => problems.push(`페이지 오류: ${error.message}`));
	page.on('response', (response) => {
		if (response.status() >= 400 && isOurs(response.url())) {
			problems.push(`받지 못한 파일(${response.status()}): ${new URL(response.url()).pathname}`);
		}
	});
	page.on('requestfailed', (request) => {
		if (isOurs(request.url())) problems.push(`끊긴 요청(${request.failure()?.errorText ?? '까닭 모름'}): ${new URL(request.url()).pathname}`);
	});
}

/** 준비되지 못한 까닭 뒤에 그때까지 모은 받지 못한 파일과 페이지 오류를 붙인다. 장면은 어느 매체를 읽지 못했는지 알리지 않는다 */
const withProblems = (reason: string, problems: readonly string[]): string => [...new Set([reason, ...problems])].join('; ');

/** 그 자리로 가서 준비되기를 기다린다. 정지 자리 수, 또는 실패의 까닭이다 */
async function settle(page: Page, at: number | null, problems: readonly string[]): Promise<number | string> {
	const settled = await within(page.evaluate(settleInPage, at), STOP_LIMIT, `${STOP_LIMIT / 1000}초 안에 준비되지 않았다`);
	if (typeof settled === 'string') return withProblems(settled, problems);
	const media = await page.waitForFunction(brokenMediaInPage, undefined, { timeout: IMAGE_LIMIT });
	// 빈 목록도 참이라, 받는 중(null)이 아니게 된 때 끝난다
	const broken = (await media.jsonValue()) ?? [];
	await media.dispose();
	const found = [...new Set([...problems, ...broken.map((what) => `읽지 못한 매체: ${what}`)])];
	return found.length > 0 ? found.join('; ') : settled;
}

/** 지금 화면을 한 쪽으로 찍는다. 한 쪽짜리 PDF(chromium)나 PNG(webkit), 또는 실패의 까닭이다 */
async function shoot(page: Page, o: CapturePdfInputJson): Promise<Uint8Array | string> {
	if (o.engine === 'webkit') return page.screenshot();
	const pdf = await page.pdf({
		width: `${o.canvas.w}px`,
		height: `${o.canvas.h}px`,
		margin: { top: '0', right: '0', bottom: '0', left: '0' },
		scale: 1,
		printBackground: true
	});
	const pages = await pageCount(pdf);
	return pages === 1 ? pdf : `찍은 것이 한 쪽이 아니다(${pages}쪽)`;
}

/** 문서를 열고 정지 자리마다 한 쪽씩 찍어 묶는다 */
async function shootAll(page: Page, url: string, o: CapturePdfInputJson): Promise<CapturePdfJson> {
	const problems: string[] = [];
	watch(page, problems);
	if (o.engine === 'chromium') await page.emulateMedia({ media: 'screen' });
	await page.goto(url);
	// 캡처 문서는 정지 자리 0 에서 연다. 준비되지 못했으면 그 자리의 실패이고, 덱을 펴지 못했으면 자리 없는 실패다.
	// 연 자리의 받지 못한 파일과 그리지 못한 매체는 아래 첫 자리에서 센다
	const stops = await within(page.evaluate(settleInPage, null), STOP_LIMIT, `${STOP_LIMIT / 1000}초 안에 덱을 열지 못했다`);
	if (typeof stops === 'string') return { ok: false, stop: stops.startsWith('ready-') ? 0 : null, message: withProblems(stops, problems) };
	const shots: Uint8Array[] = [];
	for (let at = 0; at < stops; at++) {
		const settled = await settle(page, at, problems);
		if (typeof settled === 'string') return { ok: false, stop: at, message: settled };
		const shot = await shoot(page, o);
		if (typeof shot === 'string') return { ok: false, stop: at, message: shot };
		// 찍는 사이에 온 받지 못한 파일과 페이지 오류도 그 자리의 실패다(준비된 뒤라 그 전의 것은 settle 이 이미 걸렀다)
		if (problems.length > 0) return { ok: false, stop: at, message: [...new Set(problems)].join('; ') };
		shots.push(shot);
	}
	const pdf = o.engine === 'webkit' ? await imagePages(shots, o.canvas, o.title) : await joinPages(shots, o.title);
	return { ok: true, pdf, pages: shots.length };
}

/**
 * 덱의 PDF 를 찍는다. 준비되지 않거나(한도 안에 준비 신호가 오지 않았다, 장면이 준비되지 못했다) 매체를 읽지 못한 정지 자리가
 * 있으면 그 자리에서 멈추고 그 번호와 까닭을 돌려준다. 브라우저를 띄우지 못하는 것처럼 덱과 무관한 실패는 던진다
 */
export async function capturePdf(o: CapturePdfInputJson, ports: { readMedia: ReadMedia }): Promise<CapturePdfJson> {
	const server = await startCaptureServer({ generationDir: o.generationDir, generationId: o.generationId, readMedia: ports.readMedia });
	try {
		const url = server.add(o.document);
		const { chromium, webkit } = await import('@playwright/test');
		const browser = o.engine === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' });
		try {
			const context = await browser.newContext({ viewport: { width: o.canvas.w, height: o.canvas.h }, deviceScaleFactor: 1 });
			return await shootAll(await context.newPage(), url, o);
		} finally {
			await browser.close();
		}
	} finally {
		await server.close();
	}
}

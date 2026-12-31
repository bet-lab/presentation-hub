import type { Browser, LaunchOptions, Page } from 'playwright';

// 한 작업의 문서들이 브라우저 하나를 함께 쓴다. 그릴 일이 없으면 Playwright도 불러오지 않는다.
type Canvas = { w: number; h: number };
export type WithPage = <T>(canvas: Canvas, run: (page: Page) => Promise<T>) => Promise<T>;

/**
 * 촬영용 Chrome 의 실행 옵션. 장면 검사·썸네일·PDF 를 찍는 브라우저와 굽기 검증기가 함께 쓴다. 같은 문서를 다시 그려도 화소가 같게 한다.
 * - `--disable-gpu-rasterization`: macOS 의 Chrome 은 약 162px 보다 큰 글자를 GPU 로 그려 그릴 때마다 가장자리가 한 단계씩 다르다.
 *   문서의 래스터만 CPU 로 돌리고 WebGL 과 합성은 그대로 둔다.
 * - `--disable-accelerated-2d-canvas`: 2D 캔버스는 위 옵션과 따로 GPU 로 그려져, 캔버스에 쓴 큰 글자에도 같은 차이가 난다. 이것도 CPU 로 돌린다.
 * - `--disable-partial-raster`: CPU 래스터는 바뀐 사각형만 다시 그려 앞 그림에 이어 붙인다. 그러면 둥근 모서리처럼 반쯤 칠한 화소가
 *   처음부터 그린 그림과 다를 수 있어, 바뀐 타일을 통째로 다시 그리게 한다.
 */
export const CAPTURE_CHROME: LaunchOptions = {
	channel: 'chrome',
	args: ['--disable-gpu-rasterization', '--disable-accelerated-2d-canvas', '--disable-partial-raster']
};

export function createCaptureBrowser(engine: 'chromium' | 'webkit', deviceScaleFactor = 1) {
	let opening: Promise<Browser> | undefined;
	let closed = false;
	const launch = async (): Promise<Browser> => {
		const { chromium, webkit } = await import('playwright');
		const browser = await (engine === 'webkit' ? webkit.launch() : chromium.launch(CAPTURE_CHROME));
		browser.once('disconnected', () => { opening = undefined; });
		return browser;
	};
	const get = async (): Promise<Browser> => {
		if (closed) throw new Error('촬영 브라우저가 닫혔습니다.');
		return opening ??= launch().catch((error: unknown) => {
			opening = undefined;
			throw error;
		});
	};
	const withPage: WithPage = async (canvas, shoot) => {
		const browser = await get();
		const context = await browser.newContext({ viewport: { width: canvas.w, height: canvas.h }, deviceScaleFactor });
		try {
			const page = await context.newPage();
			await page.emulateMedia({ media: 'screen' });
			return await shoot(page);
		} finally {
			await context.close();
		}
	};
	return {
		withPage,
		version: async () => engine + '/' + (await get()).version(),
		running: () => opening !== undefined,
		/** Playwright는 채널로 띄운 Chrome의 자리를 알려 주지 않아 Chrome에 묻는다. WebKit은 시험에만 쓰므로 답하지 않는다. */
		executable: async (): Promise<string | null> => {
			if (engine === 'webkit' || !opening) return null;
			const session = await (await opening).newBrowserCDPSession();
			try {
				const { commandLine } = await session.send('SystemInfo.getInfo');
				return /^(\/.+?) --/.exec(commandLine)?.[1] ?? null;
			} finally {
				await session.detach();
			}
		},
		close: async () => {
			closed = true;
			const browser = await opening?.catch(() => undefined);
			await browser?.close();
		}
	};
}

/** version은 브라우저를 띄워 그 종류와 판을 읽는다. */
export async function withCaptureBrowser<T>(
	engine: 'chromium' | 'webkit', run: (withPage: WithPage, version: () => Promise<string>) => Promise<T>, deviceScaleFactor = 1
): Promise<T> {
	const browser = createCaptureBrowser(engine, deviceScaleFactor);
	try {
		return await run(browser.withPage, browser.version);
	} finally {
		await browser.close();
	}
}

const IMAGE_LIMIT = 15_000;

/** 공유 해독이 실패하면 무대가 장면을 거둬 mediaProblems가 볼 그림이 사라진다.
 * 장면 검사에서만 해독 실패와 성공 응답을 대조해, 404나 끊긴 요청과 구분한다. */
export async function watchImageDecoding(page: Page): Promise<() => string[]> {
	const received = new Set<string>();
	const broken = new Set<string>();
	page.on('response', (response) => {
		if (response.ok() && response.request().resourceType() === 'image') received.add(response.url());
	});
	page.on('requestfailed', (request) => received.delete(request.url()));
	await page.exposeFunction('__reportBrokenImage', (url: string) => { broken.add(url); });
	await page.addInitScript(() => {
		if (window !== window.top) return;
		document.addEventListener('ph:image-decode-failed', (event) => {
			if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return;
			const notify: (url: string) => Promise<void> = Reflect.get(window, '__reportBrokenImage');
			void notify(event.detail);
		});
	});
	return () => [...broken].filter((url) => received.has(url))
		.map((url) => `받았지만 그리지 못하는 그림이 있다: ${new URL(url).pathname}`);
}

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
	const brokenImages = images.filter((img) => img.complete && img.naturalWidth === 0).map((img) => `받았지만 그리지 못하는 그림이 있다: ${where(img.currentSrc || img.src)}`);
	const brokenVideos = [...document.querySelectorAll('video')]
		.filter((video) => video.error !== null)
		.map((video) => `읽지 못한 매체: 영상 ${where(video.currentSrc || video.src)}(오류 ${video.error?.code ?? '?'})`);
	return [...brokenImages, ...brokenVideos];
};

/** 캡처 서버가 내주는 자리(세대 폴더와 매체)의 요청인지. 그 밖의 요청(브라우저가 스스로 청하는 것)은 세지 않는다 */
export const isOurs = (url: string): boolean => {
	const path = new URL(url).pathname;
	return path.startsWith('/g/') || path.startsWith('/media/');
};

/** 받는 중인 그림이 없을 때까지 기다리고, 완료된 그림과 영상의 오류를 확인한다. */
export async function mediaProblems(page: Page): Promise<string[]> {
	const media = await page.waitForFunction(brokenMediaInPage, undefined, { timeout: IMAGE_LIMIT }).catch((error: unknown) => {
		if (error instanceof Error && error.name === 'TimeoutError') throw new Error(`그림을 ${IMAGE_LIMIT / 1000}초 안에 받지 못했다`);
		throw error;
	});
	try {
		return (await media.jsonValue()) ?? [];
	} finally {
		await media.dispose();
	}
}

/** work 가 ms 안에 끝나지 않으면 what 으로 거절한다 */
export async function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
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

/**
 * 브라우저가 스스로 끊은 요청인지. 파일을 받지 못한 것이 아니다.
 * - Chrome 은 색인이 파일 끝에 있는 MP4 를 열 때 앞에서부터 받던 요청을 끊고 끝부분을 따로 청한다. 읽지 못한 영상은 mediaProblems 가
 *   영상의 오류로 찾는다
 * - 옛 Chrome(138 에서 봤다)은 크기만 묻는 HEAD 의 답을 받고도 끊겼다고 알린다. 없는 파일은 그 답의 상태로 드러난다
 */
export const droppedByBrowser = (request: {
	method(): string; resourceType(): string; failure(): { errorText: string } | null; existingResponse(): object | null;
}): boolean => request.failure()?.errorText === 'net::ERR_ABORTED' &&
	(request.resourceType() === 'media' || (request.method() === 'HEAD' && request.existingResponse() !== null));

/** 받지 못한 파일과 페이지 오류를 problems 에 적는다. 캡처 창구는 받지 못한 테마 스타일·글꼴·매체를 알리지 않으므로 요청을 직접 듣는다 */
export function watchPage(page: Page, problems: string[]): void {
	page.on('pageerror', (error) => problems.push(`페이지 오류: ${error.message}`));
	page.on('response', (response) => {
		if (response.status() >= 400 && isOurs(response.url())) {
			problems.push(`받지 못한 파일(${response.status()}): ${new URL(response.url()).pathname}`);
		}
	});
	page.on('requestfailed', (request) => {
		if (isOurs(request.url()) && !droppedByBrowser(request)) problems.push(`끊긴 요청(${request.failure()?.errorText ?? '까닭 모름'}): ${new URL(request.url()).pathname}`);
	});
}

/** 문서 안에서 돈다. 문서 전체를 감췄다 되돌려 다시 그리게 한다. 프레임을 두 번씩 기다려 감춘 화면과 되돌린 화면이 모두 그려진 뒤 끝난다 */
export const repaintInPage = async (): Promise<void> => {
	const frame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()));
	document.body.style.setProperty('visibility', 'hidden');
	await frame();
	await frame();
	document.body.style.removeProperty('visibility');
	await frame();
	await frame();
};

/** 캡처는 뒤 구간의 첫 장면과 앞 구간의 마지막 장면도 미리 그린다. 구간을 가릴 수 없으면 촬영 중이던 자리다. */
export function failedCaptureStop(segmentIds: readonly string[], at: number, segmentId?: string): number {
	if (!segmentId || segmentIds[at] === segmentId) return at;
	const next = segmentIds.indexOf(segmentId, at);
	if (next !== -1) return next;
	const previous = segmentIds.lastIndexOf(segmentId, at);
	return previous === -1 ? at : previous;
}

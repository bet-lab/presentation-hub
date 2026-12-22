/** A fresh Chrome context whose HTTP reads use the anonymous reference transport. */
import type { Page, Request, Response, Route } from 'playwright';
import type { IncomingMessage } from 'node:http';
import { within } from '../../platform/capture-browser.server.ts';
import { openWeb, readWebBody, type WebBodyBudget, type WebCollectionOptions } from './site-network.server.ts';
import { WebBodyError } from './site-network.values.ts';

export const viewport = { width: 1280, height: 720 };
const resourceLimit = 32 * 1024 * 1024;
const pageLimit = 192 * 1024 * 1024;
const requestLimit = 500;

const forwardedHeaders = [
	'accept', 'accept-language', 'range', 'user-agent'
];
const strippedHeaders = new Set([
	'connection', 'content-encoding', 'content-length', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
	'set-cookie', 'transfer-encoding', 'upgrade', 'www-authenticate'
]);

/** Fulfills a browser request without sending credentials or allowing Chromium to connect to the destination itself. */
async function fulfillRead(route: Route, response: IncomingMessage, budget: WebBodyBudget): Promise<void> {
	try {
		const body = route.request().method() === 'HEAD' ? Buffer.alloc(0) : await readWebBody(response, resourceLimit, budget);
		await route.fulfill({
			status: response.statusCode, body,
			headers: Object.fromEntries(Object.entries(response.headers).flatMap(([name, value]) =>
				typeof value === 'string' && !strippedHeaders.has(name) ? [[name, value]] : []
			))
		});
	} finally {
		response.destroy();
	}
}

/** Popup navigations have no frame yet, and a broken iframe must not reject the page around it. */
function isMainDocument(request: Request, page: Page): boolean {
	if (!request.isNavigationRequest()) return false;
	try {
		return request.frame() === page.mainFrame();
	} catch {
		return false;
	}
}

/** Runs capture against a loaded HTML document and closes Chrome even if a request or capture fails. */
export async function withSitePage<T>(
	source: { url: URL; response: IncomingMessage }, options: WebCollectionOptions, capture: (page: Page) => Promise<T>
): Promise<T> {
	const { chromium } = await import('playwright');
	const browser = await chromium.launch({
		channel: 'chrome',
		args: ['--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=<-loopback>',
			'--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp']
	});
	try {
		const context = await browser.newContext({ viewport, deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: false });
		const cancelled = new AbortController();
		try {
			const budget = { transferred: pageLimit, decoded: pageLimit };
			let requests = requestLimit;
			let navigationError: unknown;
			let captureError: Error | undefined;
			let initial: IncomingMessage | undefined = source.response;
			let latest: Response | undefined;
			const page = await context.newPage();
			page.setDefaultTimeout(15_000);
			await context.route('**/*', async (route) => {
				try {
					requests -= 1;
					if (requests < 0) throw WebBodyError.from('requestLimit');
					const request = route.request();
					const url = new URL(request.url());
					url.hash = '';
					if (initial && request.isNavigationRequest() && url.href === source.url.href.split('#')[0]) {
						const response = initial;
						initial = undefined;
						await fulfillRead(route, response, budget);
					} else {
						const headers = request.headers();
						const { response } = await openWeb(url, options, request.method(), Object.fromEntries(
							forwardedHeaders.flatMap((name) => headers[name] === undefined ? [] : [[name, headers[name]]])
						), cancelled.signal);
						await fulfillRead(route, response, budget);
					}
				} catch (error) {
					const request = route.request();
					if (isMainDocument(request, page)) navigationError = error;
					if (error instanceof WebBodyError || request.resourceType() === 'stylesheet') {
						captureError ??= error instanceof Error ? error : new Error('페이지 리소스를 받지 못했다.', { cause: error });
					}
					await route.abort().catch(() => undefined);
				}
			});
			await context.routeWebSocket('**/*', (socket) => socket.close());
			page.on('response', (response) => {
				if (isMainDocument(response.request(), page)) latest = response;
			});
			// Scripts and refreshes can leave a page that loaded, and Chrome's own error page renders like any other.
			const confirmDocument = () => {
				if (captureError) throw captureError;
				if (navigationError) throw navigationError;
				const type = latest?.headers()['content-type']?.split(';')[0]?.trim().toLowerCase();
				if (!latest?.ok() || !/^https?:/.test(page.url()) || (type !== 'text/html' && type !== 'application/xhtml+xml')) {
					throw new Error('공개 HTML 페이지를 열지 못했다.');
				}
				return latest;
			};
			await page.goto(source.url.href, { waitUntil: 'load' }).catch((error: unknown) => {
				throw captureError ?? navigationError ?? error;
			});
			const loaded = confirmDocument();
			const confirmSame = () => {
				if (confirmDocument() !== loaded) throw new Error('수집하는 동안 페이지가 다른 주소로 이동했다. 이동한 주소로 다시 수집한다.');
			};
			try {
				await within(page.evaluate(() => document.fonts.ready.then(() => undefined)), 10_000, '페이지 서체를 기다리는 시간이 넘었다.');
				await page.evaluate(() => {
					document.documentElement.style.setProperty('scroll-snap-type', 'none', 'important');
					document.body?.style.setProperty('scroll-snap-type', 'none', 'important');
				});
				const result = await capture(page);
				confirmSame();
				return result;
			} catch (error) {
				// A navigation interrupts the running step with an internal message, so report where it led instead.
				confirmSame();
				throw error;
			}
		} finally {
			cancelled.abort();
			await context.close();
		}
	} finally {
		await browser.close();
	}
}

/** Returns document height in CSS pixels, bounded to keep capture and frame encoding finite. */
export async function documentHeight(page: Page): Promise<number> {
	const height = await page.evaluate(() => document.scrollingElement?.scrollHeight ?? 0);
	if (height < viewport.height || height > 40 * viewport.height) throw new Error('지원하는 페이지 높이 범위를 벗어났다.');
	return height;
}

/** Scrolls the root document and returns Chromium’s actual offset after paint. */
export async function scrollPage(page: Page, top: number): Promise<number> {
	return within(page.evaluate(async (position) => {
		window.scrollTo({ top: position, behavior: 'instant' });
		await new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready)));
		return window.scrollY;
	}, top), 5_000, '페이지가 스크롤 위치를 그리는 시간이 넘었다.');
}

/** Waits for visible images after each viewport move, including images loaded lazily below the fold. */
export async function waitForVisibleImages(page: Page): Promise<void> {
	await page.waitForFunction(() => [...document.images].every((image) => {
		const box = image.getBoundingClientRect();
		return box.bottom <= 0 || box.top >= innerHeight || image.complete;
	}));
}

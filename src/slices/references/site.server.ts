/** Captures a public HTML page as successive viewport bands and a playable scroll recording. */
import { mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import type { Page } from 'playwright';
import sharp from 'sharp';
import { encodeScrollFrames, temporaryCollection } from './effect-video.server.ts';
import { openWeb, webUrl, type WebCollectionOptions } from './site-network.server.ts';
import { documentHeight, scrollPage, viewport, waitForVisibleImages, withSitePage } from './site-page.server.ts';

export type { WebCollectionOptions } from './site-network.server.ts';

/** A PNG and its covered CSS pixel band, starting at the given document offset. */
export type SiteCapture = { path: string; top: number; width: number; height: number };

/** Collected files and descriptive text for the caller to ingest before disposal. */
export type SiteCollection = {
	url: string; title: string; notes: string; colors: string[]; fonts: string[];
	captures: SiteCapture[]; recording: string;
};

/** Reads visible DOM text and a bounded sample of computed styles, without adding text to the page. */
async function pageNotes(page: Page, height: number) {
	const { documentTitle, headings, colors, fonts } = await page.evaluate(() => {
		const colors = new Set<string>();
		const fonts = new Set<string>();
		const headings = new Set<string>();
		const swatch = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
		if (!swatch) throw new Error('페이지 색을 읽을 수 없다.');
		const color = (css: string) => {
			swatch.clearRect(0, 0, 1, 1);
			swatch.fillStyle = css;
			swatch.fillRect(0, 0, 1, 1);
			const [r, g, b, alpha] = swatch.getImageData(0, 0, 1, 1).data;
			if (alpha > 0) colors.add('#' + [r, g, b].map((value) => value.toString(16).padStart(2, '0')).join(''));
		};
		const walker = document.createTreeWalker(document, NodeFilter.SHOW_ELEMENT);
		for (let entry = 0; walker.nextNode() && entry < 5_000; entry += 1) {
			const element = walker.currentNode;
			if (!(element instanceof HTMLElement) || !element.getClientRects().length) continue;
			const style = getComputedStyle(element);
			if (style.visibility !== 'visible') continue;
			if (colors.size < 24) color(style.backgroundColor);
			const text = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
			if (text) {
				if (fonts.size < 24) fonts.add(style.fontFamily);
				if (colors.size < 24) color(style.color);
			}
			if (headings.size < 12 && /^H[1-6]$/.test(element.tagName)) {
				const heading = element.innerText.trim().replace(/\s+/g, ' ').slice(0, 180);
				if (heading) headings.add(heading);
			}
		}
		return { documentTitle: document.title.trim().slice(0, 240), headings: [...headings], colors: [...colors], fonts: [...fonts] };
	});
	return {
		title: documentTitle || headings[0] || new URL(page.url()).hostname,
		colors, fonts,
		notes: [`화면 ${viewport.width}×${viewport.height}px, 문서 높이 ${height}px`,
			...headings.map((heading) => `제목 ${heading}`)].join('\n')
	};
}

/** Visits the document in contiguous bands. On the last band the browser clamps, so trim its already covered rows. */
async function captureBands(page: Page, directory: string, saveImages: boolean): Promise<SiteCapture[]> {
	const captures: SiteCapture[] = [];
	let height = await documentHeight(page);
	for (let top = 0; top < height; top += viewport.height) {
		let actualTop = await scrollPage(page, top);
		await waitForVisibleImages(page);
		height = await documentHeight(page);
		const expectedTop = Math.min(top, height - viewport.height);
		if (actualTop !== expectedTop) actualTop = await scrollPage(page, top);
		if (actualTop !== expectedTop) throw new Error('페이지를 캡처할 위치로 스크롤하지 못했다.');
		if (!saveImages) continue;
		const bandHeight = Math.min(viewport.height, height - top);
		const path = join(directory, `capture-${captures.length + 1}.png`);
		const pixels = await page.screenshot({ type: 'png' });
		await sharp(pixels).extract({ left: 0, top: top - actualTop, width: viewport.width, height: bandHeight }).toFile(path);
		captures.push({ path, top, width: viewport.width, height: bandHeight });
	}
	return captures;
}

/** Captures visible frames at evenly spaced scroll positions and holds the first and last views for inspection. */
async function recordScroll(page: Page, directory: string): Promise<string> {
	const frames = await mkdtemp(join(directory, 'frames-'));
	try {
		const height = await documentHeight(page);
		const bottom = height - viewport.height;
		const steps = Math.ceil(bottom / 48);
		for (let index = 0; index <= steps; index += 1) {
			const top = steps === 0 ? 0 : Math.round(index * bottom / steps);
			if (await scrollPage(page, top) !== top) throw new Error('녹화 중 페이지의 스크롤 위치가 달라졌다.');
			await page.screenshot({ path: join(frames, `frame-${String(index).padStart(5, '0')}.jpg`), quality: 88 });
		}
		if (await documentHeight(page) !== height) throw new Error('녹화 중 페이지 높이가 달라졌다.');
		const recording = join(directory, 'scroll.mp4');
		await encodeScrollFrames(join(frames, 'frame-%05d.jpg'), 24, recording);
		return recording;
	} finally {
		await rm(frames, { recursive: true, force: true });
	}
}

/** Records only the scroll video and description in the caller's staging directory for an effect clip. */
export async function recordSite(source: { url: URL; response: IncomingMessage }, directory: string, options: WebCollectionOptions) {
	return withSitePage(source, options, async (page) => {
		await captureBands(page, directory, false);
		const { title, notes } = await pageNotes(page, await documentHeight(page));
		return { title, notes, recording: await recordScroll(page, directory) };
	});
}

/** Collects a page into private temporary files. The caller disposes them after successful ingestion. */
export async function collectSite(input: string, options: WebCollectionOptions = {}): Promise<SiteCollection & { dispose(): Promise<void> }> {
	const url = webUrl(input);
	return temporaryCollection(async (directory) => {
		const source = await openWeb(url, options, 'GET', { accept: 'text/html,application/xhtml+xml' });
		try {
			return await withSitePage(source, options, async (page) => {
				const captures = await captureBands(page, directory, true);
				const height = await documentHeight(page);
				const finalBand = captures.at(-1);
				if (!finalBand || finalBand.top + finalBand.height !== height) throw new Error('캡처 중 페이지 높이가 달라졌다.');
				return {
					url: url.href, ...await pageNotes(page, height), captures, recording: await recordScroll(page, directory)
				};
			});
		} finally {
			source.response.destroy();
		}
	});
}

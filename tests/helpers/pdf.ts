import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { HUB } from './build.ts';

// PDF 를 읽는 시험 도우미. 글과 쪽 크기는 Node 에서 pdf.js 로 읽고, 쪽 그림은 시험의 브라우저 안에서 pdf.js 로 그린다.
// 그리는 문서는 가짜 출처(PDF_ORIGIN)에 두고 pdf.js 와 PDF 를 그 출처의 경로로 내준다. 바깥으로 나가는 요청은 없다.

const PDFJS = join(HUB, 'node_modules/pdfjs-dist');
const PDF_ORIGIN = 'http://pdf.test';

type PdfJs = typeof import('pdfjs-dist');

let loaded: Promise<PdfJs> | undefined;

/**
 * Node 에서는 그림을 그리지 않으므로 캔버스 없이 도는 legacy 판을 쓴다. 그 판은 불러올 때 캔버스 꾸러미가 없다는 경고를 console.warn
 * 으로 쓰는데, 글과 쪽 크기를 읽는 데는 상관없으므로 불러오는 동안만 그 경고를 받지 않는다
 */
async function loadPdfJs(): Promise<PdfJs> {
	const warn = console.warn;
	console.warn = () => {};
	try {
		return (await import(join(PDFJS, 'legacy/build/pdf.mjs'))) as PdfJs;
	} finally {
		console.warn = warn;
	}
}

const pdfjs = (): Promise<PdfJs> => (loaded ??= loadPdfJs());

/** 글 조각 하나의 글, 쪽의 왼쪽에서 잰 시작 자리와 글자 크기. 자리와 크기는 CSS px(0.75pt)이다 */
export type PdfRun = { text: string; x: number; size: number };

/** 쪽 하나: 크기(pt)와 그 쪽에서 뽑은 글 조각들(빈 조각은 뺀다) */
export type PdfPage = { width: number; height: number; text: string[]; runs: PdfRun[] };

/** PDF 의 문서 정보·XMP와 쪽들 */
export async function readPdf(bytes: Uint8Array): Promise<{
	title: string | null;
	metadata: { info: unknown; xmp: unknown };
	pages: PdfPage[];
}> {
	const lib = await pdfjs();
	const task = lib.getDocument({ data: bytes.slice(), verbosity: 0 });
	try {
		const doc = await task.promise;
		const meta = await doc.getMetadata();
		const info: unknown = meta.info;
		const title = typeof info === 'object' && info !== null && 'Title' in info && typeof info.Title === 'string' ? info.Title : null;
		const pages: PdfPage[] = [];
		for (let at = 1; at <= doc.numPages; at++) {
			const page = await doc.getPage(at);
			const view = page.getViewport({ scale: 1 });
			const content = await page.getTextContent();
			const runs = content.items.flatMap((item): PdfRun[] => {
				if (!('str' in item) || item.str.trim() === '') return [];
				const [, , c, d, x] = item.transform;
				return [{ text: item.str, x: x / 0.75, size: Math.hypot(c, d) / 0.75 }];
			});
			pages.push({ width: view.width, height: view.height, text: runs.map(({ text }) => text), runs });
		}
		return { title, metadata: { info, xmp: meta.metadata?.getRaw() ?? null }, pages };
	} finally {
		await task.destroy();
	}
}

/** 쪽의 글 조각을 이어 붙인 한 줄. 줄바꿈으로 나뉜 조각 사이의 빈칸은 하나로 친다 */
export const pageText = (page: PdfPage): string => page.text.join(' ').replace(/\s+/g, ' ');

/**
 * PDF 의 쪽마다 그린 PNG. scale 은 pt 에 곱하는 값이다(CSS px 은 0.75pt 이므로 4/3 이면 쪽이 캔버스의 px 크기다).
 * 그 브라우저의 pdf.js 가 그린 그림이다
 */
export async function drawPdf(page: Page, bytes: Uint8Array, scale: number): Promise<Buffer[]> {
	const files: Record<string, { body: Buffer; type: string }> = {
		'/': { body: Buffer.from('<!doctype html><meta charset="utf-8"><title>pdf</title>'), type: 'text/html' },
		'/pdf.mjs': { body: await readFile(join(PDFJS, 'build/pdf.mjs')), type: 'text/javascript' },
		'/pdf.worker.mjs': { body: await readFile(join(PDFJS, 'build/pdf.worker.mjs')), type: 'text/javascript' },
		'/doc.pdf': { body: Buffer.from(bytes), type: 'application/pdf' }
	};
	await page.route(`${PDF_ORIGIN}/**`, (route) => {
		const file = files[new URL(route.request().url()).pathname];
		return file === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ status: 200, contentType: file.type, body: file.body });
	});
	try {
		await page.goto(`${PDF_ORIGIN}/`);
		const urls = await page.evaluate(async (s) => {
			const lib = (await import(`${location.origin}/pdf.mjs`)) as PdfJs;
			lib.GlobalWorkerOptions.workerSrc = `${location.origin}/pdf.worker.mjs`;
			const task = lib.getDocument({ url: `${location.origin}/doc.pdf` });
			const doc = await task.promise;
			const out: string[] = [];
			for (let at = 1; at <= doc.numPages; at++) {
				const one = await doc.getPage(at);
				const view = one.getViewport({ scale: s });
				const canvas = document.createElement('canvas');
				canvas.width = Math.round(view.width);
				canvas.height = Math.round(view.height);
				const context = canvas.getContext('2d');
				if (context === null) throw new Error('캔버스의 2d 문맥을 얻지 못했다');
				await one.render({ canvas, canvasContext: context, viewport: view }).promise;
				out.push(canvas.toDataURL('image/png'));
			}
			await task.destroy();
			return out;
		}, scale);
		return urls.map((url) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
	} finally {
		await page.unroute(`${PDF_ORIGIN}/**`);
	}
}

/**
 * 두 그림이 얼마나 다른지.
 * - luma: 밝기 차이가 lumaLimit 를 넘는 픽셀의 몫(0–1)
 * - color: 채널(RGB) 하나라도 colorLimit 를 넘게 다른 픽셀의 몫(0–1)
 * - area: AREA 픽셀 네모 칸마다 채널의 평균을 견준 차이 가운데 가장 큰 값(0–255)
 * - shift: 그림 전체에서 채널의 평균을 견준 차이 가운데 가장 큰 값(0–255)
 */
export type PixelDifference = { luma: number; color: number; area: number; shift: number };

/** area 를 재는 네모 칸의 한 변(px) */
const AREA = 16;

/** 픽셀 하나의 밝기(Rec. 601) */
const lumaAt = (data: Buffer, at: number): number => 0.299 * (data[at] ?? 0) + 0.587 * (data[at + 1] ?? 0) + 0.114 * (data[at + 2] ?? 0);

/** 그림에서 [x0, x1)×[y0, y1) 칸의 채널마다 합 */
function channelSums(data: Buffer, width: number, x0: number, y0: number, x1: number, y1: number): [number, number, number] {
	const sums: [number, number, number] = [0, 0, 0];
	for (let y = y0; y < y1; y++) {
		for (let x = x0; x < x1; x++) {
			const at = (y * width + x) * 4;
			sums[0] += data[at] ?? 0;
			sums[1] += data[at + 1] ?? 0;
			sums[2] += data[at + 2] ?? 0;
		}
	}
	return sums;
}

/** 두 합을 픽셀 수로 나눈 평균의 채널 차이 가운데 가장 큰 값 */
const meanGap = (one: [number, number, number], two: [number, number, number], pixels: number): number =>
	Math.max(...one.map((sum, c) => Math.abs(sum - (two[c] ?? 0)) / pixels));

/**
 * 크기가 같은 두 그림의 차이. 글자의 가장자리처럼 그리는 길마다 조금씩 다른 픽셀은 한도 안에 들고, 빠지거나 옮겨 가거나 색이 바뀐
 * 그림은 넘는다. 밝기로 견주는 것은 글자의 서브픽셀 안티앨리어싱(가장자리에 색을 넣는다) 때문이다. 같은 글자를 회색조로 그린 그림과는
 * 채널마다 크게 다르지만 밝기는 가깝다. 밝기가 같은 다른 색(빨강과 초록)은 채널의 큰 한도로, 넓은 곳의 옅은 색 변화(흰 바탕이 연한
 * 노랑으로)는 칸과 그림 전체의 평균으로 잡는다. 글자 가장자리의 색은 몇 픽셀 안에서 서로 지워져 평균에는 거의 남지 않는다. 크기가
 * 다르면 던진다
 */
export function pixelDifference(a: Buffer, b: Buffer, lumaLimit: number, colorLimit: number): PixelDifference {
	const one = PNG.sync.read(a);
	const two = PNG.sync.read(b);
	if (one.width !== two.width || one.height !== two.height) {
		throw new Error(`그림의 크기가 다르다: ${one.width}×${one.height}, ${two.width}×${two.height}`);
	}
	let farLuma = 0;
	let farColor = 0;
	for (let at = 0; at < one.data.length; at += 4) {
		if (Math.abs(lumaAt(one.data, at) - lumaAt(two.data, at)) > lumaLimit) farLuma += 1;
		for (let c = 0; c < 3; c++) {
			if (Math.abs((one.data[at + c] ?? 0) - (two.data[at + c] ?? 0)) > colorLimit) {
				farColor += 1;
				break;
			}
		}
	}
	const { width, height } = one;
	let area = 0;
	for (let y = 0; y < height; y += AREA) {
		for (let x = 0; x < width; x += AREA) {
			const x1 = Math.min(width, x + AREA);
			const y1 = Math.min(height, y + AREA);
			const gap = meanGap(channelSums(one.data, width, x, y, x1, y1), channelSums(two.data, width, x, y, x1, y1), (x1 - x) * (y1 - y));
			area = Math.max(area, gap);
		}
	}
	const pixels = width * height;
	const shift = meanGap(channelSums(one.data, width, 0, 0, width, height), channelSums(two.data, width, 0, 0, width, height), pixels);
	return { luma: farLuma / pixels, color: farColor / pixels, area, shift };
}

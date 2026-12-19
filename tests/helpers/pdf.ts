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

/** 쪽 하나: 크기(pt)와 그 쪽에서 뽑은 글 조각들(빈 조각은 뺀다) */
export type PdfPage = { width: number; height: number; text: string[] };

/** PDF 의 제목과 쪽들 */
export async function readPdf(bytes: Uint8Array): Promise<{ title: string | null; pages: PdfPage[] }> {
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
			const text = content.items.flatMap((item) => ('str' in item && item.str.trim() !== '' ? [item.str] : []));
			pages.push({ width: view.width, height: view.height, text });
		}
		return { title, pages };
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
 * 크기가 같은 두 그림에서 채널(RGB) 하나라도 limit 보다 더 다른 픽셀의 몫(0–1). 글자의 가장자리처럼 그리는 길마다 조금씩 다른
 * 픽셀은 limit 안에 들고, 빠지거나 옮겨 간 그림은 넘는다. 크기가 다르면 던진다
 */
export function farPixelShare(a: Buffer, b: Buffer, limit: number): number {
	const one = PNG.sync.read(a);
	const two = PNG.sync.read(b);
	if (one.width !== two.width || one.height !== two.height) {
		throw new Error(`그림의 크기가 다르다: ${one.width}×${one.height}, ${two.width}×${two.height}`);
	}
	let far = 0;
	for (let at = 0; at < one.data.length; at += 4) {
		for (let c = 0; c < 3; c++) {
			if (Math.abs((one.data[at + c] ?? 0) - (two.data[at + c] ?? 0)) > limit) {
				far += 1;
				break;
			}
		}
	}
	return far / (one.width * one.height);
}

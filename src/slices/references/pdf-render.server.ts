import { fileURLToPath } from 'node:url';
import { dirname, join, sep } from 'node:path';
import { AnnotationMode, getDocument, type PDFDocumentProxy, type PDFPageProxy, type PageViewport } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { operators } from './pdf-operators.server.ts';
import type { ExtractedPdf, PdfPage } from './pdf.server.ts';

const ROOT = dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/package.json')));
const MiB = 1024 * 1024;

// PDF.js가 Node에서 고른 @napi-rs/canvas로 페이지와 임시 캔버스를 함께 그린다.
// PDFDocumentProxy.canvasFactory의 선언은 object라 필요한 Node 메서드만 경계에서 좁힌다.
type Surface = { canvas: HTMLCanvasElement & { toBuffer(format: 'image/png'): Buffer } };
type NodeCanvasFactory = { create(width: number, height: number): Surface; destroy(surface: Surface): void };

function nodeFactory(value: object): value is NodeCanvasFactory {
	return 'create' in value && typeof value.create === 'function' && 'destroy' in value && typeof value.destroy === 'function';
}

async function render(doc: PDFDocumentProxy, page: PDFPageProxy, viewport: PageViewport): Promise<Uint8Array> {
	const factory = doc.canvasFactory;
	if (!nodeFactory(factory)) throw new Error('PDF 쪽을 그릴 캔버스를 찾지 못했습니다.');
	const surface = factory.create(1280, Math.round(viewport.height));
	try {
		await page.render({ canvas: surface.canvas, viewport, annotationMode: AnnotationMode.DISABLE }).promise;
		return surface.canvas.toBuffer('image/png');
	} finally {
		factory.destroy(surface);
	}
}

export async function readPages(data: Uint8Array): Promise<ExtractedPdf> {
	const task = getDocument({
		data, verbosity: 0, stopAtErrors: true, maxImageSize: 25_000_000,
		disableFontFace: true, useSystemFonts: false, fontExtraProperties: true, useWorkerFetch: false,
		standardFontDataUrl: join(ROOT, 'standard_fonts') + sep, cMapUrl: join(ROOT, 'cmaps') + sep, cMapPacked: true,
		wasmUrl: join(ROOT, 'wasm') + sep, iccUrl: join(ROOT, 'iccs') + sep
	});
	try {
		const doc = await task.promise;
		if (doc.numPages < 1 || doc.numPages > 256) throw new Error('PDF는 1~256쪽이어야 합니다.');
		const visible = await doc.getOptionalContentConfig();
		const pages: PdfPage[] = [], pngs: Uint8Array[] = [];
		let pngBytes = 0, jsonBytes = Buffer.byteLength('{"v":1,"pages":[]}');
		// 한 쪽만 디코딩·렌더링하고 다음 쪽을 열기 전에 그리기 자원과 연산 목록을 놓는다.
		for (let number = 1; number <= doc.numPages; number++) {
			const page = await doc.getPage(number);
			try {
				const original = page.getViewport({ scale: 1 });
				const viewport = page.getViewport({ scale: 1280 / original.width });
				if (![original.width, original.height].every((v) => v > 0 && v <= 14400)
					|| !(viewport.height >= 1 && viewport.height <= 4096)) {
					throw new Error(`PDF ${number}쪽 크기가 허용 범위를 벗어났습니다.`);
				}
				const content = await operators(page, viewport, visible);
				jsonBytes += Buffer.byteLength(JSON.stringify(content)) + (number === 1 ? 0 : 1);
				if (jsonBytes > 64 * MiB) throw new Error('PDF 추출 JSON이 64 MiB를 넘습니다.');
				const png = await render(doc, page, viewport);
				pngBytes += png.byteLength;
				if (pngBytes > 160 * MiB) throw new Error('PDF 쪽 그림의 합계가 160 MiB를 넘습니다.');
				pages.push(content);
				pngs.push(png);
			} finally {
				page.cleanup();
			}
		}
		return { extraction: { v: 1, pages }, pngs };
	} finally {
		await task.destroy();
	}
}

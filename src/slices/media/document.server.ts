/** 원본 문서는 머리만 읽는 그림·영상 판별과 분리한다. 저장, 전송, 내주기가 같은 검사를 쓴다. */
import { createHash } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import { isExtraction, MAX_PAGE_HEIGHT, MAX_PDF_PAGES } from './extraction.wire.ts';
import { MediaType, UnsupportedFormat, type MediaHash } from './media-hash.values.ts';

export const MAX_DOCUMENT_BYTES = 64 * 1024 * 1024;

/** PDF나 쪽별 추출 결과로 명시된 메타만 문서 바이트 검사로 보낸다. */
export function isDocument(type: string): boolean {
	return type === MediaType.PDF.text || type === MediaType.EXTRACTION.text;
}

/** pdf.js의 자동 복구로 끝이 잘리거나 참조표가 없는 파일이 통과하지 않게 한다. */
function hasPdfTrailer(bytes: Uint8Array): boolean {
	const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(data.toString('latin1', 0, 12))) return false;
	const end = data.subarray(-1024).toString('latin1');
	const match = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(end);
	if (!match) return false;
	const at = Number(match[1]);
	if (!Number.isSafeInteger(at) || at < 9 || at >= data.length - match[0].length) return false;
	return /^(?:xref\s|\d+\s+\d+\s+obj\b)/.test(data.toString('latin1', at, at + 64));
}

/** 실제 카탈로그와 각 쪽을 읽는다. 렌더링·첨부 파일·스크립트는 실행하지 않는다. */
async function validPdf(bytes: Uint8Array): Promise<boolean> {
	if (!hasPdfTrailer(bytes)) return false;
	const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	// 서버 빌드가 pdf.mjs만 묶으면 그 옆에 워커가 없다. 설치된 같은 판의 워커를 Node에서 찾는다.
	if (GlobalWorkerOptions.workerSrc === './pdf.worker.mjs') {
		GlobalWorkerOptions.workerSrc = import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
	}
	const task = getDocument({
		data: new Uint8Array(bytes), verbosity: 0, stopAtErrors: true, enableXfa: false,
		useSystemFonts: false, disableFontFace: true, useWorkerFetch: false
	});
	try {
		const pdf = await task.promise;
		if (!Number.isSafeInteger(pdf.numPages) || pdf.numPages < 1 || pdf.numPages > MAX_PDF_PAGES) return false;
		for (let i = 1; i <= pdf.numPages; i++) {
			const page = await pdf.getPage(i);
			const { width, height } = page.getViewport({ scale: 1 });
			const normalized = page.getViewport({ scale: 1280 / width });
			if (![width, height].every((n) => n > 0 && n <= 14400) ||
				!(normalized.height >= 1 && normalized.height <= MAX_PAGE_HEIGHT)) return false;
		}
		return true;
	} catch {
		return false;
	} finally {
		await task.destroy();
	}
}

/** 상한 안의 원문 전체가 허용된 한 형식에 맞을 때만 그 형식을 돌려준다. */
export async function documentFormat(bytes: Uint8Array): Promise<MediaType | UnsupportedFormat> {
	if (bytes.length && bytes.length <= MAX_DOCUMENT_BYTES) {
		if (bytes[0] === 0x25) {
			if (await validPdf(bytes)) return MediaType.PDF;
		} else if (isExtraction(bytes)) return MediaType.EXTRACTION;
	}
	return new UnsupportedFormat();
}

/** 열린 일반 파일을 제한된 크기만 읽는다. 검증한 사본만 반환해 응답 전에 경로를 다시 열지 않는다. */
export async function readDocumentFile(file: FileHandle, hash: MediaHash) {
	const info = await file.stat({ bigint: true });
	if (!info.isFile() || info.nlink !== 1n || info.size <= 0n || info.size > MAX_DOCUMENT_BYTES) return null;
	const bytes = new Uint8Array(Number(info.size));
	let offset = 0;
	while (offset < bytes.length) {
		const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
		if (!bytesRead) return null;
		offset += bytesRead;
	}
	const after = await file.stat({ bigint: true });
	if (after.ctimeNs !== info.ctimeNs || after.size !== info.size ||
		createHash('sha256').update(bytes).digest('hex') !== hash.hex) return null;
	const type = await documentFormat(bytes);
	return type instanceof UnsupportedFormat ? null : { bytes, type };
}

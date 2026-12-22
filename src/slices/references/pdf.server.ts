// 추출 매체의 JSON 형식. 그림 바이트는 쪽 순서만 같고 별도 매체로 보관한다.
export type PdfBox = { x: number; y: number; width: number; height: number };
export type PdfText = {
	text: string;
	font: string;
	weight: number;
	italic: boolean;
	size: number;
	color: string;
	box: PdfBox;
	baseline: { x: number; y: number };
	angle: number;
};
export type PdfFill = { box: PdfBox; area: number; color: string };
export type PdfLine = {
	box: PdfBox;
	area: number;
	color: string;
	thickness: number;
	direction: 'horizontal' | 'vertical' | 'diagonal';
	x1: number;
	y1: number;
	x2: number;
	y2: number;
};
export type PdfImage = { box: PdfBox; area: number };
export type PdfPage = {
	page: number;
	width: number;
	height: number;
	aspectRatio: number;
	texts: PdfText[];
	fills: PdfFill[];
	lines: PdfLine[];
	images: PdfImage[];
	background: string | null;
};
export type PdfExtraction = { v: 1; pages: PdfPage[] };
export type ExtractedPdf = { extraction: PdfExtraction; pngs: Uint8Array[] };

export const MAX_PDF_BYTES = 64 * 1024 * 1024;

/** 저장할 원본을 그대로 둔다. PDF.js는 넘겨받은 버퍼의 소유권을 가져갈 수 있다. */
export async function extractPdf(bytes: Uint8Array): Promise<ExtractedPdf> {
	if (bytes.byteLength > MAX_PDF_BYTES) throw new Error('PDF 원본이 64 MiB를 넘습니다.');
	// PDF.js는 깨진 참조표도 복구해서 읽는다. 매체로 남길 수 없는 파일은 쪽을 그리기 전에 거절한다.
	const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const header = raw.toString('latin1', 0, 9);
	const end = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(raw.subarray(-1024).toString('latin1'));
	if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(header) || !end) throw new Error('PDF의 머리나 끝이 잘못됐습니다.');
	const offset = Number(end[1]);
	if (!Number.isSafeInteger(offset) || offset < 9 || offset >= bytes.length - end[0].length
		|| !/^(?:xref\s|\d+\s+\d+\s+obj\b)/.test(raw.toString('latin1', offset, offset + 64))) {
		throw new Error('PDF의 참조표 위치가 잘못됐습니다.');
	}
	// 다른 명령을 실행할 때는 PDF.js와 네이티브 캔버스를 불러오지 않는다.
	const { readPages } = await import('./pdf-render.server.ts');
	return readPages(Uint8Array.from(bytes));
}

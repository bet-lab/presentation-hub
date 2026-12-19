// 서버 면. 덱의 정지 자리마다 한 쪽인 PDF 를 찍는다. PDF 명령(pnpm pdf, 내용 폴더의 .hub/pdf)이 쓴다.
export { capturePdf, type CapturePdfInputJson, type CapturePdfJson, type PdfEngine } from './pdf.server.ts';
export type { ReadMedia } from './ports.ts';

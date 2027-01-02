import { PDFDocument, PDFName, StandardFonts, grayscale } from 'pdf-lib';
import type { HandoutJson } from './export-selection.wire.ts';

export type HandoutGrid = (slides: number, perPage: HandoutJson['perPage'], ruled: boolean) =>
	{ sheets: number; columns: number; rows: number };

const mm = 72 / 25.4;
const margin = 12 * mm;
const gap = 6 * mm;
const label = 14;
const border = 0.5;

/** 한 장씩 찍은 PDF를 그대로 축소해 글과 도형을 인쇄 배율에서도 선명하게 남긴다. 좌표는 왼쪽 아래가 원점인 pt다. */
export async function makeHandout(pdf: Uint8Array, options: HandoutJson & { numbers: number[] }, grid: HandoutGrid, signal: AbortSignal) {
	const { paper, perPage, ruled, numbers } = options;
	const { sheets, columns, rows } = grid(numbers.length, perPage, ruled);
	const width = paper === 'A4' ? 210 * mm : 612;
	const height = paper === 'A4' ? 297 * mm : 792;
	const cellWidth = (width - 2 * margin - (columns - 1) * gap) / columns;
	const cellHeight = (height - 2 * margin - (rows - 1) * gap) / rows;
	const source = await PDFDocument.load(pdf);
	if (source.getPageCount() !== numbers.length) throw new Error('촬영한 슬라이드와 표시 번호의 수가 다릅니다.');
	const doc = await PDFDocument.create({ updateMetadata: false });
	const title = source.getTitle();
	if (title) doc.setTitle(title);
	const lang = PDFName.of('Lang');
	const language = source.catalog.lookup(lang);
	if (language) doc.catalog.set(lang, language);
	const font = await doc.embedFont(StandardFonts.Helvetica);
	for (let sheet = 0; sheet < sheets; sheet++) {
		signal.throwIfAborted();
		const page = doc.addPage([width, height]);
		for (let slot = 0; slot < perPage; slot++) {
			const at = sheet * perPage + slot;
			if (at >= numbers.length) break;
			const slide = await doc.embedPage(source.getPage(at));
			const left = margin + (slot % columns) * (cellWidth + gap);
			const top = height - margin - Math.floor(slot / columns) * (cellHeight + gap);
			const available = ruled ? (cellWidth - gap) * 0.55 : cellWidth;
			const scale = Math.min((available - border) / slide.width, (cellHeight - label - border) / slide.height);
			const size = slide.scale(scale);
			const x = left + (ruled ? border / 2 : (cellWidth - size.width) / 2);
			// 필기할 줄과 윗선을 맞추고, 줄이 없으면 칸 가운데에 둔다.
			const y = ruled ? top - size.height - border / 2 : top - (cellHeight - label + size.height) / 2;
			page.drawPage(slide, { x, y, ...size });
			page.drawRectangle({ x, y, ...size, borderColor: grayscale(0.68), borderWidth: border });
			page.drawText(String(numbers[at]), { x, y: y - 11, font, size: 9, color: grayscale(0.3) });
			if (ruled) {
				// 슬라이드 높이에서 멈추면 2장이나 4장이나 적을 자리가 같아진다. 칸 끝까지 긋는다.
				for (let line = top - 8 * mm; line >= top - cellHeight + label; line -= 8 * mm) {
					page.drawLine({
						start: { x: x + size.width + gap, y: line }, end: { x: width - margin, y: line },
						thickness: 0.4, color: grayscale(0.8)
					});
				}
			}
		}
	}
	return doc.save();
}

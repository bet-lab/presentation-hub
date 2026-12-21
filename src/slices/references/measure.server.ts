import sharp from 'sharp';
import { measurePage, summarizePages } from './measure.decide.ts';
import type { MeasuredPage } from './measure.model.ts';
import { Picture, PrintedPage, type Bounds, type VectorPage } from './measure.values.ts';
import { measurementJson } from './measure.wire.ts';

export type MeasuredPdf = ReturnType<typeof measurementJson> & { overlays: Uint8Array[] };
type ExtractedPdf = { extraction: { pages: VectorPage[] }; pngs: Uint8Array[] };

/** 바탕을 칠하거나 설명을 더하지 않고, 쪽마다 네 종류의 직각 테두리만 그린다. */
function outline(rgb: Uint8Array, page: MeasuredPage) {
	const { width, height } = page.coverage;
	const frame = (bounds: Bounds, color: number[], dashed = false) => {
		const box = bounds.clip(width, height);
		if (!box) return;
		const x0 = Math.floor(box.x), x1 = Math.ceil(box.right) - 1;
		const y0 = Math.floor(box.y), y1 = Math.ceil(box.bottom) - 1;
		const pixel = (x: number, y: number) => rgb.set(color, (y * width + x) * 3);
		for (let x = x0; x <= x1; x++) {
			if (dashed && (x - x0) % 12 >= 7) continue;
			pixel(x, y0);
			pixel(x, y1);
			if (y1 > y0) {
				pixel(x, y0 + 1);
				pixel(x, y1 - 1);
			}
		}
		for (let y = y0; y <= y1; y++) {
			if (dashed && (y - y0) % 12 >= 7) continue;
			pixel(x0, y);
			pixel(x1, y);
			if (x1 > x0) {
				pixel(x0 + 1, y);
				pixel(x1 - 1, y);
			}
		}
	};
	const { content, printed } = page;
	if (printed?.title) frame(printed.title, [124, 58, 237]);
	for (const column of printed?.columns ?? []) frame(column, [0, 133, 102]);
	if (printed?.chart) frame(printed.chart.box, [0, 102, 204]);
	if (content) frame(content, [194, 65, 12], true);
}

/** 원본 PNG를 한 장씩 풀어 쪽을 잰 뒤 같은 크기의 확인 그림으로 돌려준다. */
export async function measurePdf({ extraction, pngs }: ExtractedPdf): Promise<MeasuredPdf> {
	const pages: MeasuredPage[] = [], overlays: Uint8Array[] = [];
	if (!pngs.length || pngs.length !== extraction.pages.length) throw new Error('추출한 쪽과 그림 수가 맞지 않다');
	for (const [i, sheet] of extraction.pages.entries()) {
		const png = pngs[i];
		if (!png?.length) throw new Error('쪽 그림이 비어 있다');
		const image = sharp(png);
		const { width, height, format } = await image.metadata();
		if (format !== 'png' || sheet.width !== width || sheet.height !== height) throw new Error('쪽 그림 형식이나 크기가 맞지 않다');
		const rgb = await image.flatten({ background: '#ffffff' }).toColourspace('srgb').raw().toBuffer();
		const page = measurePage(PrintedPage.from(sheet) ?? Picture.from(width, height, rgb));
		pages.push(page);
		outline(rgb, page);
		overlays.push(await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer());
	}
	return { ...measurementJson(summarizePages(pages)), overlays };
}

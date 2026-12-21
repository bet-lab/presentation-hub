import { Util } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { bounds, finite, intersect, point, rectangle, type Matrix } from './pdf-geometry.server.ts';
import type { PdfBox, PdfText } from './pdf.server.ts';

// PDF.js의 서체 객체에서 이름·메트릭만 읽는다. 서체 바이트나 실행 가능한 글꼴은 다루지 않는다.
type Font = {
	name?: string;
	fallbackName?: string;
	bold?: boolean;
	black?: boolean;
	italic?: boolean;
	vertical?: boolean;
	ascent?: number;
	descent?: number;
	fontMatrix?: Matrix;
	cssFontInfo?: { fontWeight?: string; italicAngle?: string };
};
type Glyph = { unicode: string; width: number; isSpace: boolean; vmetric?: number[] };

function weightOf(font: Font, name: string): number {
	const weight = Number(font.cssFontInfo?.fontWeight);
	if (weight >= 1 && weight <= 1000) return weight;
	if (font.black || /black|heavy/i.test(name)) return 900;
	if (/extra.?bold|ultra.?bold/i.test(name)) return 800;
	if (/semi.?bold|demi/i.test(name)) return 600;
	if (font.bold || /bold/i.test(name)) return 700;
	if (/medium/i.test(name)) return 500;
	if (/thin|hairline/i.test(name)) return 100;
	if (/extra.?light|ultra.?light/i.test(name)) return 200;
	return /light/i.test(name) ? 300 : 400;
}

export function textState() {
	const font: Font = {};
	return {
		font, size: 0, mode: 0, leading: 0, rise: 0, scale: 1, charSpace: 0, wordSpace: 0,
		matrix: [1, 0, 0, 1, 0, 0], lineX: 0, lineY: 0, x: 0, y: 0
	};
}

type TextState = ReturnType<typeof textState>;

export function move(state: TextState, dx: number, dy: number) {
	state.x = state.lineX += dx;
	state.y = state.lineY += dy;
}

// getTextContent는 색이 바뀌어도 같은 줄의 조각을 합칠 수 있다. showText가 그리는 글 묶음마다
// 현재 색과 기준점을 기록하고, 글자 폭·자간·단어 간격과 TJ 배열의 숫자만큼 다음 시작점을 옮긴다.
export function showText(state: TextState, glyphs: (Glyph | number)[], ctm: Matrix, clip: PdfBox, color: string | null): PdfText | null {
	const { font, size, scale, x, y } = state;
	const vertical = font.vertical;
	const unit = Math.abs(size) * (font.fontMatrix?.[0] ?? 0.001);
	let text = '', advance = 0, leading = 0;
	for (const glyph of glyphs) {
		if (typeof glyph === 'number') {
			advance += (vertical ? 1 : -1) * glyph * Math.abs(size) / 1000;
			if (!text) leading = advance;
		} else {
			text += glyph.unicode;
			if (text.length > 100_000) throw new Error('PDF의 한 글 묶음이 너무 깁니다.');
			const spacing = state.charSpace + (glyph.isSpace ? state.wordSpace : 0);
			const width = vertical && glyph.vmetric ? -glyph.vmetric[0] : glyph.width;
			advance += width * unit + (vertical ? -1 : 1) * Math.sign(size) * spacing;
		}
	}
	const horizontal = scale * Math.sign(size);
	if (vertical) state.y -= advance;
	else state.x += advance * horizontal;
	if (!color || !size || !text.trim()) return null;
	const matrix = Util.transform(ctm, state.matrix);
	const baseline = point(matrix, x + (vertical ? 0 : leading * horizontal), y + state.rise - (vertical ? leading : 0));
	const ascent = (Number.isFinite(font.ascent) ? Number(font.ascent) : 0.8) * size;
	const descent = (Number.isFinite(font.descent) ? Number(font.descent) : -0.2) * size;
	const corners = vertical
		? rectangle(matrix, x - size / 2, y + state.rise - leading, x + size / 2, y + state.rise - advance)
		: rectangle(matrix, x + leading * horizontal, y + state.rise + descent, state.x, y + state.rise + ascent);
	const box = intersect(bounds(corners), clip);
	if (!box.width || !box.height) return null;
	const name = (font.name || font.fallbackName || 'unknown').replace(/^[A-Z]{6}\+/, '');
	if (name.length > 512) throw new Error('PDF 서체 이름이 너무 깁니다.');
	const angle = vertical ? Math.atan2(-matrix[3], -matrix[2]) : Math.atan2(matrix[1] * horizontal, matrix[0] * horizontal);
	return {
		text, font: name, weight: weightOf(font, name),
		italic: !!(font.italic || Number(font.cssFontInfo?.italicAngle) || /italic|oblique|slanted/i.test(name)),
		size: finite(Math.abs(size) * Math.hypot(matrix[2], matrix[3])), color, box, baseline,
		angle: angle * 180 / Math.PI
	};
}

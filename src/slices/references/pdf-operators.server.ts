import { AnnotationMode, OPS, Util, type PDFDocumentProxy, type PDFPageProxy, type PageViewport } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { coversPage } from './measure.values.ts';
import { bounds, finite, intersect, paths, rectangle, region, segment, type Matrix } from './pdf-geometry.server.ts';
import { move, showText, textState } from './pdf-text.server.ts';
import type { PdfPage } from './pdf.server.ts';

const FILL = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke, OPS.rawFillPath]);
const STROKE = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);

function rgb(value: string) {
	if (!/^#[\da-f]{6}$/i.test(value)) throw new Error('PDF의 단색을 읽지 못했습니다.');
	return value.toLowerCase();
}

/** 아래 색 위에 불투명도를 적용해 칠한 색. */
function painted(below: string, color: string, alpha: number): string {
	const mixed = [1, 3, 5].map((at) => {
		const [under, over] = [below, color].map((hex) => parseInt(hex.slice(at, at + 2), 16));
		return Math.round(under + (over - under) * Math.min(1, alpha)).toString(16).padStart(2, '0');
	});
	return '#' + mixed.join('');
}

type Visibility = Awaited<ReturnType<PDFDocumentProxy['getOptionalContentConfig']>>;

export async function operators(page: PDFPageProxy, viewport: PageViewport, visible: Visibility): Promise<PdfPage> {
	const { width, height, transform } = viewport;
	const result: PdfPage = {
		page: page.pageNumber, width: 1280, height: Math.round(height), aspectRatio: width / height,
		texts: [], fills: [], lines: [], images: [], background: null
	};
	const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
	if (fnArray.length > 200_000) throw new Error('PDF 한 쪽의 연산이 20만 개를 넘습니다.');
	let state = {
		matrix: transform, clip: { x: 0, y: 0, width, height },
		fill: '#000000', stroke: '#000000', fillAlpha: 1, strokeAlpha: 1, lineWidth: 1,
		text: textState(), mask: false
	};
	const stack: (typeof state)[] = [];
	const marked: boolean[] = [];
	let clipping = false, textLength = 0;
	const save = () => {
		if (stack.length >= 256) throw new Error('PDF의 변환 중첩이 너무 깊습니다.');
		stack.push({ ...state, text: { ...state.text } });
	};
	const form = (matrix?: Matrix, box?: Matrix) => {
		if (matrix) state.matrix = Util.transform(state.matrix, matrix).map(finite);
		if (box) state.clip = intersect(state.clip, bounds(rectangle(state.matrix, box[0], box[1], box[2], box[3])));
	};
	const font = (name: string, size: number) => {
		state.text.font = page.commonObjs.get(name);
		state.text.size = finite(size);
	};
	const limit = () => {
		if (result.texts.length + result.images.length + result.lines.length + result.fills.length > 50_000 || textLength > 1_000_000) {
			throw new Error('PDF 한 쪽의 글이나 도형이 너무 많습니다.');
		}
	};

	for (let i = 0; i < fnArray.length; i++) {
		const op = fnArray[i], args = argsArray[i] ?? [];
		const { matrix, clip, text } = state;
		const show = !state.mask && (marked.at(-1) ?? true);
		const fill = show && state.fillAlpha > 0 ? state.fill : '';
		const stroke = show && state.strokeAlpha > 0 ? state.stroke : '';
		const image = (placement: Matrix) => {
			if (!show || !state.fillAlpha) return;
			const part = region(rectangle(placement, 0, 0, 1, 1), clip);
			if (part) result.images.push(part);
			limit();
		};
		switch (op) {
			case OPS.save: save(); break;
			case OPS.beginGroup: {
				save();
				const group = args[0];
				state.mask ||= !!group.smask;
				// 그룹의 행렬은 바로 뒤 paintFormXObjectBegin에서 한 번만 곱한다.
				if (group.bbox) {
					form(group.matrix, group.bbox);
					state.matrix = matrix;
				}
				break;
			}
			case OPS.paintFormXObjectBegin: save(); form(args[0], args[1]); break;
			case OPS.restore:
			case OPS.endGroup:
			case OPS.paintFormXObjectEnd: state = stack.pop() ?? state; break;
			case OPS.beginMarkedContent:
			case OPS.beginMarkedContentProps:
				marked.push((marked.at(-1) ?? true) && (args[0] !== 'OC' || visible.isVisible(args[1])));
				break;
			case OPS.endMarkedContent: marked.pop(); break;
			case OPS.transform: form(args); break;
			case OPS.setLineWidth: state.lineWidth = finite(args[0]); break;
			case OPS.setGState:
				for (const [key, value] of args[0]) {
					if (key === 'LW') state.lineWidth = finite(value);
					if (key === 'ca') state.fillAlpha = finite(value);
					if (key === 'CA') state.strokeAlpha = finite(value);
					if (key === 'Font') font(value[0], value[1]);
				}
				break;
			case OPS.setFillRGBColor: state.fill = rgb(args[0]); break;
			case OPS.setStrokeRGBColor: state.stroke = rgb(args[0]); break;
			// 무늬·그라데이션에 직전 단색이 남지 않게 한다. 실제 모습은 PNG에 남는다.
			case OPS.setFillColorN:
			case OPS.setFillTransparent: state.fill = ''; break;
			case OPS.setStrokeColorN:
			case OPS.setStrokeTransparent: state.stroke = ''; break;
			case OPS.clip:
			case OPS.eoClip: clipping = true; break;
			case OPS.constructPath: {
				const [paint, [data], extents] = args;
				if (data && show && paint !== OPS.endPath) {
					for (const path of paths(data, matrix)) {
						if (fill && FILL.has(paint)) {
							const part = region(path, clip);
							if (part) {
								result.fills.push({ ...part, color: fill });
								// 쪽 전체를 덮는 면은 넓이가 모두 같다. 나중에 칠한 면이 위에 놓이고, 맨 아래는 흰 종이다.
								if (coversPage(viewport, part.area)) result.background = painted(result.background ?? '#ffffff', fill, state.fillAlpha);
								limit();
							}
						}
						if (stroke && STROKE.has(paint)) {
							for (let k = 1; k < path.length; k++) {
								const line = segment(path[k - 1], path[k], matrix, clip, state.lineWidth, stroke);
								if (line) result.lines.push(line);
								limit();
							}
						}
					}
				}
				if (clipping) {
					if (extents) form(undefined, extents);
					else state.clip = { x: 0, y: 0, width: 0, height: 0 };
					clipping = false;
				}
				break;
			}
			case OPS.beginText:
				text.matrix = [1, 0, 0, 1, 0, 0];
				text.x = text.lineX = text.y = text.lineY = 0;
				break;
			case OPS.setFont: font(args[0], args[1]); break;
			case OPS.setTextRenderingMode: text.mode = args[0] & 3; break;
			case OPS.setTextRise: text.rise = finite(args[0]); break;
			case OPS.setHScale: text.scale = finite(args[0]) / 100; break;
			case OPS.setCharSpacing: text.charSpace = finite(args[0]); break;
			case OPS.setWordSpacing: text.wordSpace = finite(args[0]); break;
			case OPS.setTextMatrix:
				text.matrix = Array.from<number>(args[0]).map(finite);
				text.x = text.lineX = text.y = text.lineY = 0;
				break;
			case OPS.setLeading: text.leading = -finite(args[0]); break;
			case OPS.setLeadingMoveText:
			case OPS.moveText:
				if (op === OPS.setLeadingMoveText) text.leading = args[1];
				move(text, args[0], args[1]);
				break;
			case OPS.nextLine: move(text, 0, text.leading); break;
			case OPS.showText: {
				const color = text.mode === 3 ? null : text.mode === 1 ? stroke : fill || (text.mode === 2 ? stroke : null);
				const run = showText(text, args[0], matrix, clip, color);
				if (run) {
					textLength += run.text.length;
					result.texts.push(run);
					limit();
				}
				break;
			}
			case OPS.paintImageXObject:
			case OPS.paintInlineImageXObject:
			case OPS.paintImageMaskXObject:
			case OPS.paintSolidColorImageMask: image(matrix); break;
			case OPS.paintImageMaskXObjectGroup:
			case OPS.paintInlineImageXObjectGroup:
				for (const item of args.at(-1)) image(Util.transform(matrix, item.transform));
				break;
			case OPS.paintImageXObjectRepeat:
			case OPS.paintImageMaskXObjectRepeat: {
				const positions = args.at(-1);
				const linear = op === OPS.paintImageXObjectRepeat ? [args[1], 0, 0, args[2]] : args.slice(1, 5);
				for (let j = 0; j < positions.length; j += 2) {
					image(Util.transform(matrix, [...linear, positions[j], positions[j + 1]]));
				}
				break;
			}
		}
	}
	return result;
}

import { AnnotationMode, OPS, Util, type PDFDocumentProxy, type PDFPageProxy, type PageViewport } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { laid, type Cover } from './pdf-background.server.ts';
import { bounds, covers, fillsPage, finite, intersect, paths, rectangle, region, segment, type Matrix } from './pdf-geometry.server.ts';
import { move, showText, textState } from './pdf-text.server.ts';
import type { PdfPage } from './pdf.server.ts';

const FILL = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke, OPS.rawFillPath]);
const EVEN_ODD = new Set([OPS.eoFill, OPS.eoFillStroke, OPS.closeEOFillStroke]);
const STROKE = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);

function rgb(value: string) {
	if (!/^#[\da-f]{6}$/i.test(value)) throw new Error('PDF의 단색을 읽지 못했습니다.');
	return value.toLowerCase();
}

type Visibility = Awaited<ReturnType<PDFDocumentProxy['getOptionalContentConfig']>>;

/** 쪽의 글·도형·그림. cover는 쪽을 덮는 면을 모두 얹은 결과이고, 그런 면이 없으면 null이다. */
export async function operators(
	page: PDFPageProxy, viewport: PageViewport, visible: Visibility
): Promise<{ content: PdfPage; cover: Cover | null }> {
	const { width, height, transform } = viewport;
	const sheet = { x: 0, y: 0, width, height };
	const result: PdfPage = {
		page: page.pageNumber, width: 1280, height: Math.round(height), aspectRatio: width / height,
		texts: [], fills: [], lines: [], images: [], background: null
	};
	const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
	if (fnArray.length > 200_000) throw new Error('PDF 한 쪽의 연산이 20만 개를 넘습니다.');
	let state = {
		matrix: transform, clip: sheet,
		fill: '#000000', stroke: '#000000', fillAlpha: 1, strokeAlpha: 1, lineWidth: 1,
		// open은 자르기가 쪽을 가리지 않는 동안만 참이다. mixed는 혼합 모드, soft는 부드러운 마스크가 걸렸다는 뜻이다.
		text: textState(), hidden: false, open: true, mixed: false, soft: false
	};
	const stack: (typeof state)[] = [];
	const marked: boolean[] = [];
	let clipping = 0, textLength = 0, sized = false;
	// 맨 아래는 흰 종이다. 그룹 안의 면은 빈 종이에 따로 얹고, 그룹이 끝나면 바깥에 한 번에 얹는다.
	let paper: Cover = { color: '#ffffff', alpha: 1, sure: true };
	const outer: Cover[] = [];
	const lay = (above: Cover | null) => {
		// 그림·무늬·그라데이션(null)과 섞인 색은 셈하지 않는다. 그린 쪽에서 확인한다(pdf-render).
		paper = !above || state.mixed || state.soft ? { ...paper, sure: false } : laid(paper, { ...above, alpha: above.alpha * state.fillAlpha });
	};
	const save = () => {
		if (stack.length >= 256) throw new Error('PDF의 변환 중첩이 너무 깊습니다.');
		stack.push({ ...state, text: { ...state.text } });
	};
	const form = (matrix?: Matrix, box?: Matrix) => {
		if (matrix) state.matrix = Util.transform(state.matrix, matrix).map(finite);
		if (!box) return;
		const edges = rectangle(state.matrix, box[0], box[1], box[2], box[3]);
		state.open &&= covers([edges], sheet, false);
		state.clip = intersect(state.clip, bounds(edges));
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
		const show = !state.hidden && (marked.at(-1) ?? true);
		const filling = show && state.fillAlpha > 0;
		const fill = filling ? state.fill : '';
		const stroke = show && state.strokeAlpha > 0 ? state.stroke : '';
		const image = (placement: Matrix) => {
			const part = filling && region(rectangle(placement, 0, 0, 1, 1), clip);
			if (!part) return;
			result.images.push(part);
			if (state.open && fillsPage(sheet, part.area)) lay(null);
			limit();
		};
		switch (op) {
			case OPS.save: save(); break;
			case OPS.beginGroup: {
				save();
				const group = args[0];
				state.hidden ||= !!group.smask || !state.fillAlpha;
				// 그룹 안은 불투명도 1과 보통 혼합으로 새로 시작한다. 바깥의 값은 그룹을 통째로 얹을 때 걸린다.
				state.fillAlpha = state.strokeAlpha = 1;
				state.mixed = state.soft = false;
				outer.push(paper);
				paper = { color: '#ffffff', alpha: 0, sure: true };
				// 그룹의 행렬은 바로 뒤 paintFormXObjectBegin에서 한 번만 곱한다.
				if (group.bbox) {
					form(group.matrix, group.bbox);
					state.matrix = matrix;
				}
				break;
			}
			case OPS.paintFormXObjectBegin: save(); form(args[0], args[1]); break;
			case OPS.restore:
			case OPS.paintFormXObjectEnd: state = stack.pop() ?? state; break;
			case OPS.endGroup: {
				const group = paper;
				state = stack.pop() ?? state;
				paper = outer.pop() ?? paper;
				if (group.alpha || !group.sure) lay(group);
				break;
			}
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
					if (key === 'ca') state.fillAlpha = Math.min(1, Math.max(0, finite(value)));
					if (key === 'CA') state.strokeAlpha = Math.min(1, Math.max(0, finite(value)));
					if (key === 'BM') state.mixed = value !== 'source-over';
					if (key === 'SMask') state.soft = !!value;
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
			case OPS.eoClip: clipping = op; break;
			case OPS.constructPath: {
				const [paint, [data], extents] = args;
				if (data && show && paint !== OPS.endPath) {
					const shapes = paths(data, matrix);
					let whole = false;
					for (const path of shapes) {
						if (filling && FILL.has(paint)) {
							const part = region(path, clip);
							if (part) {
								if (fill) result.fills.push({ ...part, color: fill });
								whole ||= fillsPage(sheet, part.area);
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
					sized ||= whole && !!fill;
					// 구멍이 있거나 잘린 면은 바탕을 바꾸지 않는다. 비거나 잘린 자리로 아래의 색이 보인다.
					if (whole && state.open && covers(shapes, sheet, EVEN_ODD.has(paint))) lay(fill ? { color: fill, alpha: 1, sure: true } : null);
				}
				if (clipping) {
					if (extents) form(undefined, extents);
					else state.clip = { x: 0, y: 0, width: 0, height: 0 };
					// 쪽을 덮는 사각형보다 훨씬 복잡한 경로는 풀어 보지 않는다.
					state.open &&= !!extents && data.length < 1000 && covers(paths(data, matrix), sheet, clipping === OPS.eoClip);
					clipping = 0;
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
			case OPS.shadingFill: if (filling && state.open) lay(null); break;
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
	return { content: result, cover: sized ? paper : null };
}

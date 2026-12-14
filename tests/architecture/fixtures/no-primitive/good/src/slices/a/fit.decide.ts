import { Canvas } from './canvas.model.ts';
import type { Width } from './width.values.ts';

export const fit = (canvas: Canvas, width: Width): Canvas => canvas.widen(width);

export function keep(canvas: Canvas) {
	const count = canvas.tags.length;
	return count > 0 ? canvas : canvas;
}

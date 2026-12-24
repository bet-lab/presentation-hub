import type { PdfBox, PdfImage, PdfLine } from './pdf.server.ts';

export type Matrix = ArrayLike<number>;
export type Point = { x: number; y: number };

export function finite(value: number): number {
	if (!Number.isFinite(value) || Math.abs(value) > 1e9) throw new Error('PDF 좌표나 크기가 범위를 벗어났습니다.');
	return value;
}

export function point(m: Matrix, x: number, y: number): Point {
	return { x: finite(m[0] * x + m[2] * y + m[4]), y: finite(m[1] * x + m[3] * y + m[5]) };
}

export const rectangle = (m: Matrix, x: number, y: number, right: number, top: number): Point[] =>
	[point(m, x, y), point(m, right, y), point(m, right, top), point(m, x, top)];

export function bounds(points: Point[]): PdfBox {
	let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
	for (const p of points) {
		x = Math.min(x, p.x);
		y = Math.min(y, p.y);
		right = Math.max(right, p.x);
		bottom = Math.max(bottom, p.y);
	}
	return { x, y, width: right - x, height: bottom - y };
}

export function intersect(a: PdfBox, b: PdfBox): PdfBox {
	const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
	return {
		x, y,
		width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
		height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y)
	};
}

// 잘림 사각형의 각 변을 지날 때 교점을 넣고 바깥 꼭짓점을 뺀다. 회전한 그림·삼각형의 면적은 외접 상자보다 작다.
function trim(input: Point[], axis: keyof Point, edge: number, sign: 1 | -1): Point[] {
	const out: Point[] = [];
	let prev = input.at(-1);
	if (!prev) return out;
	for (const next of input) {
		const a = sign * (prev[axis] - edge), b = sign * (next[axis] - edge);
		if ((a < 0) !== (b < 0)) {
			const t = a / (a - b);
			out.push(axis === 'x'
				? { x: edge, y: prev.y + (next.y - prev.y) * t }
				: { x: prev.x + (next.x - prev.x) * t, y: edge });
		}
		if (b >= 0) out.push(next);
		prev = next;
	}
	return out;
}

/** 다각형 넓이의 두 배. 부호는 도는 방향이다. */
function twice(points: Point[]): number {
	let sum = 0;
	for (let i = 0; i < points.length; i++) {
		const p = points[i], q = points[(i + 1) % points.length];
		sum += p.x * q.y - p.y * q.x;
	}
	return sum;
}

export function region(points: Point[], clip: PdfBox): PdfImage | null {
	if (!clip.width || !clip.height || points.length < 3) return null;
	let polygon = trim(points, 'x', clip.x, 1);
	polygon = trim(polygon, 'x', clip.x + clip.width, -1);
	polygon = trim(polygon, 'y', clip.y, 1);
	polygon = trim(polygon, 'y', clip.y + clip.height, -1);
	const area = Math.abs(twice(polygon)) / 2;
	return area > 0 ? { area, box: bounds(polygon) } : null;
}

/** 바탕색을 정할 때 쪽을 덮었다고 보는 넓이. 바탕을 쪽보다 1~2px 작게 그리는 도구가 있어, 도형을 잴 때(coversPage)보다 너그럽다. */
export function fillsPage(page: PdfBox, area: number): boolean {
	return area > page.width * page.height * 0.99;
}

/** 경로가 구멍 없이 쪽을 덮는가. 쪽에 걸친 하위 경로가 둘 이상이면, 모두 같은 방향으로 도는 nonzero일 때만 구멍이 없다고 본다. */
export function covers(shapes: Point[][], page: PdfBox, evenOdd: boolean): boolean {
	const parts = shapes.flatMap((shape) => {
		const area = region(shape, page)?.area;
		return area ? [{ whole: fillsPage(page, area), turn: Math.sign(twice(shape)) }] : [];
	});
	return parts.some(({ whole }) => whole) && (parts.length === 1 || (!evenOdd && parts.every(({ turn }) => turn === parts[0].turn)));
}

export function segment(a: Point, b: Point, matrix: Matrix, clip: PdfBox, width: number, color: string): PdfLine | null {
	if (!clip.width || !clip.height) return null;
	const dx = b.x - a.x, dy = b.y - a.y;
	const length = Math.hypot(dx, dy);
	if (length < 1e-7) return null;
	// 선 위의 매개 변수 범위 [0, 1]을 네 변 안으로 줄인다.
	let from = 0, to = 1;
	for (const [d, low, high] of [
		[dx, clip.x - a.x, clip.x + clip.width - a.x],
		[dy, clip.y - a.y, clip.y + clip.height - a.y]
	]) {
		if (d === 0) {
			if (low > 0 || high < 0) return null;
		} else {
			from = Math.max(from, (d > 0 ? low : high) / d);
			to = Math.min(to, (d > 0 ? high : low) / d);
		}
	}
	if (from >= to) return null;
	const p = { x: a.x + dx * from, y: a.y + dy * from };
	const q = { x: a.x + dx * to, y: a.y + dy * to };
	// 최종 선의 법선 방향으로 펜을 투영한다. 축별 배율이 다르거나 기울어져도 같은 공식이다.
	const scale = Math.hypot(matrix[1] * dx - matrix[0] * dy, matrix[3] * dx - matrix[2] * dy) / length;
	const thickness = width === 0 ? 1 : finite(Math.abs(width) * scale);
	if (thickness === 0) return null;
	return {
		x1: p.x, y1: p.y, x2: q.x, y2: q.y, box: bounds([p, q]), color, thickness,
		area: Math.hypot(q.x - p.x, q.y - p.y) * thickness,
		direction: Math.abs(dy) < 1e-6 ? 'horizontal' : Math.abs(dx) < 1e-6 ? 'vertical' : 'diagonal'
	};
}

// PDF.js 6.5의 constructPath는 DrawOPS와 좌표를 하나의 Float32Array에 섞어 준다.
// 한 경로에 모은 막대는 하위 경로마다 따로 센다. 베지에 곡선은 16개 선분으로 근사한다.
const MOVE = 0, LINE = 1, CUBIC = 2, QUADRATIC = 3, CLOSE = 4;

export function paths(data: Float32Array, m: Matrix): Point[][] {
	const paths: Point[][] = [];
	let current: Point[] = [];
	let i = 0, count = 0;
	const read = () => point(m, data[i++], data[i++]);
	while (i < data.length) {
		if (++count > 100_000) throw new Error('PDF 경로가 너무 복잡합니다.');
		const op = data[i++];
		if (op === MOVE) {
			current = [read()];
			paths.push(current);
		} else if (op === CLOSE) {
			if (current.length) current.push(current[0]);
		} else if (op === LINE) {
			current.push(read());
		} else if (op === CUBIC || op === QUADRATIC) {
			const a = current.at(-1);
			if (!a) throw new Error('PDF 곡선에 시작점이 없습니다.');
			const b = read(), c = read(), d = op === CUBIC ? read() : null;
			for (let j = 1; j <= 16; j++) {
				const t = j / 16, u = 1 - t;
				const axis = (k: keyof Point) => d
					? u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k]
					: u * u * a[k] + 2 * u * t * b[k] + t * t * c[k];
				current.push({ x: axis('x'), y: axis('y') });
			}
			count += 15;
		} else throw new Error('PDF 경로를 해석할 수 없습니다.');
	}
	return paths;
}

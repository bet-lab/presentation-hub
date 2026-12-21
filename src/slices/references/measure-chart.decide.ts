import type { Chart } from './measure.model.ts';
import { Bounds, Plot, Reading, mode, type PrintedPage, type Segment } from './measure.values.ts';

/** 왼쪽 세로축의 아래 끝과 가로축의 왼쪽 끝이 만나는 가장 큰 차트 후보를 찾는다. */
export function findPlot(page: PrintedPage): Plot | null {
	const { width, height, lines, texts, fills } = page.sheet;
	const near = (a: number, b: number) => Math.abs(a - b) <= 3;
	const horizontal = (line: Segment) => near(line.y1, line.y2) && line.box.width >= width * 0.1;
	const vertical = (line: Segment) => near(line.x1, line.x2) && line.box.height >= height * 0.08;
	const leftEdges = new Map<string, Segment>();
	const key = (x: number, y: number) => Math.floor(x / 4) + ',' + Math.floor(y / 4);
	for (const line of lines.filter(vertical)) {
		const k = key(line.box.x, line.box.y + line.box.height);
		if ((leftEdges.get(k)?.box.height ?? 0) < line.box.height) leftEdges.set(k, line);
	}
	let axes: Segment[] = [], area = 0;
	for (const base of lines.filter(horizontal)) {
		const { x, y, width } = base.box;
		for (const dx of [-4, 0, 4]) for (const dy of [-4, 0, 4]) {
			const side = leftEdges.get(key(x + dx, y + dy));
			if (!side || !near(side.box.x, x) || !near(side.box.y + side.box.height, y)) continue;
			if (width * side.box.height > area) {
				axes = [base, side];
				area = width * side.box.height;
			}
		}
	}
	const box = Bounds.of(axes.map((line) => line.box))?.clip(width, height);
	if (!box) return null;
	const within = (x: number, y: number) =>
		x >= box.x - 3 && x <= box.right + 3 && y >= box.y - 3 && y <= box.bottom + 3;
	const grid: Segment[] = [], series: string[] = [];
	for (const line of lines) {
		if (axes.includes(line) || !within(line.x1, line.y1) || !within(line.x2, line.y2)) continue;
		if ((horizontal(line) && near(line.box.width, box.width)) || (vertical(line) && near(line.box.height, box.height))) {
			grid.push(line);
		} else if (line.box.width >= 3 || line.box.height >= 3) series.push(line.color);
	}
	const bars = fills.filter(({ box: b, area }) =>
		b.width > 1 && b.height > 1 && area >= b.width * b.height * 0.9 &&
		within(b.x, b.y) && within(b.x + b.width, b.y + b.height) &&
		((near(b.y + b.height, box.bottom) && b.width < box.width / 2) ||
			(near(b.x, box.x) && b.height < box.height / 2)));
	const ticks = texts.filter(({ box: b, text, size }) => {
		if (!/^[+−-]?[\d.,\s]+%?$/.test(text.trim())) return false;
		const right = b.x + b.width, y = b.y + b.height / 2;
		const leftTick = right <= box.x + 3 && right >= box.x - 3 * size && y >= box.y - size && y <= box.bottom + size;
		const x = b.x + b.width / 2;
		const bottomTick = x >= box.x - size && x <= box.right + size && b.y >= box.bottom - 3 && b.y <= box.bottom + 3 * size;
		return leftTick || bottomTick;
	});
	// 테두리나 표의 격자만으로는 계열을 추정하지 않는다.
	if (!bars.length && !series.length && ticks.length < 2) return null;
	return Plot.of(box, axes, grid, bars.map((bar) => bar.color), series, ticks);
}

export function chartStyle(plots: readonly Plot[]): Chart {
	const result: Chart = {};
	if (!plots.length) return result;
	for (const [field, groups] of [
		['axis', plots.map((p) => p.axes)], ['grid', plots.map((p) => p.grid)]
	] as const) {
		const colors: string[] = [], widths: number[] = [];
		for (const group of groups) {
			const color = mode(group.map((s) => s.color));
			const width = mode(group.map((s) => s.thickness));
			if (color !== undefined && width !== undefined) {
				colors.push(color);
				widths.push(width);
			}
		}
		if (colors.length) result[field] = { color: Reading.choice(colors), width: Reading.number(widths) };
	}
	for (const field of ['bars', 'lines'] as const) {
		// 각 자리의 최빈색을 따로 고르면 같은 색이 두 자리를 차지할 수 있다.
		// 실제로 그려진 한 묶음을 고른 뒤 쪽마다 그 자리의 색이 다른 비율을 잰다.
		const orders = plots.map((plot) => plot[field]).filter((order) => order.length);
		const common = mode(orders.map((order) => order.join(',')));
		if (common) result[field] = common.split(',').map((color, i) =>
			Reading.choice(orders.map((order) => order[i] ?? ''), color));
	}
	const fonts = plots.flatMap((p) => p.tickFont ?? []);
	const fixed = plots.flatMap((p) => p.tabular ?? []);
	if (fonts.length) result.tickFont = Reading.choice(fonts);
	if (fixed.length) result.tabular = Reading.choice(fixed);
	return result;
}

import { MeasuredPage, type ColorSample } from './measure.model.ts';
import { Bounds, Coverage, InkRole, Inks, Reading, type Picture, type PrintedPage } from './measure.values.ts';

/** 둘레에서 가장 흔한 색을 바탕으로 삼고, JPEG 잡음이나 미세한 계조 차는 허용한다. */
export function measurePicture(picture: Picture): MeasuredPage {
	const { width, height, rgb } = picture;
	const colorAt = (i: number) => (rgb[i] ?? 0) * 65536 + (rgb[i + 1] ?? 0) * 256 + (rgb[i + 2] ?? 0);
	const hex = (rgb: number) => '#' + rgb.toString(16).padStart(6, '0');
	const edges = new Map<number, number>();
	const sample = (pixel: number) => {
		const color = colorAt(pixel * 3);
		edges.set(color, (edges.get(color) ?? 0) + 1);
	};
	for (let x = 0; x < width; x++) {
		sample(x);
		sample(width * (height - 1) + x);
	}
	for (let y = 1; y < height - 1; y++) {
		sample(y * width);
		sample((y + 1) * width - 1);
	}
	const paper = [...edges].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0xffffff;
	const red = paper >> 16, green = (paper >> 8) & 255, blue = paper & 255;
	let left = width, top = height, right = 0, bottom = 0, area = 0;
	// 사진의 수많은 색을 채널마다 5비트로 묶고, 단색이면 원래 색을 그대로 돌려준다.
	const bins = new Map<number, { r: number; g: number; b: number; count: number }>();
	for (let y = 0, i = 0; y < height; y++) {
		for (let x = 0; x < width; x++, i += 3) {
			const r = rgb[i] ?? 0, g = rgb[i + 1] ?? 0, b = rgb[i + 2] ?? 0;
			if (Math.max(Math.abs(r - red), Math.abs(g - green), Math.abs(b - blue)) <= 8) continue;
			left = Math.min(left, x);
			top = Math.min(top, y);
			right = Math.max(right, x + 1);
			bottom = Math.max(bottom, y + 1);
			area++;
			const key = (r >> 3) * 1024 + (g >> 3) * 32 + (b >> 3);
			const bin = bins.get(key);
			if (!bin) bins.set(key, { r, g, b, count: 1 });
			else {
				bin.r += r;
				bin.g += g;
				bin.b += b;
				bin.count++;
			}
		}
	}
	const fills = new Map<string, number>();
	for (const { r, g, b, count } of bins.values()) {
		fills.set(hex(Math.round(r / count) * 65536 + Math.round(g / count) * 256 + Math.round(b / count)), count);
	}
	const content = Bounds.of([{ x: left, y: top, width: right - left, height: bottom - top }]);
	const coverage = Coverage.of(width, height, area);
	const inks = Inks.of(hex(paper), coverage.area - area, new Map(), fills);
	return new MeasuredPage(coverage, inks, content, null);
}

/** 쪽을 덮는 바탕 레이어와 글 상자, 채움·선의 칠 면적은 서로 겹칠 수 있다. */
export function printedInks(page: PrintedPage): Inks {
	const { background, texts, fills, lines, width, height } = page.sheet;
	const text = new Map<string, number>(), fill = new Map<string, number>();
	for (const { box, color } of texts) {
		const clipped = Bounds.of([box])?.clip(width, height);
		if (clipped) text.set(color, (text.get(color) ?? 0) + clipped.width * clipped.height);
	}
	for (const { box, color, area } of [...fills, ...lines]) {
		if (box.width >= width && box.height >= height && box.x <= 0 && box.y <= 0) continue;
		if (area > 0) fill.set(color, (fill.get(color) ?? 0) + area);
	}
	return Inks.of(background ?? '#ffffff', width * height, text, fill);
}

/** 색이 나타나지 않은 쪽은 면적 0이다. 작은 강조색을 면적순 상위 색과 별도로 고른다. */
export function palette(pages: readonly MeasuredPage[]): ColorSample[] {
	const result: ColorSample[] = [];
	if (!pages.length) return result;
	const collect = (role: InkRole, layers: ReadonlyMap<string, number>[]) => {
		const totals = new Map<string, number>();
		layers.forEach((layer, i) => {
			const page = pages[i];
			if (!page) return;
			for (const [color, area] of layer) {
				totals.set(color, (totals.get(color) ?? 0) + Math.min(1, area / page.coverage.area));
			}
		});
		const top = [...totals].sort((a, b) => b[1] - a[1]).slice(0, role === InkRole.accent ? 4 : 12);
		for (const [color, sum] of top) {
			const shares = pages.map((p, i) => Math.min(1, (layers[i]?.get(color) ?? 0) / p.coverage.area));
			const present = shares.map((n) => n ? color : '');
			result.push({ role, color: Reading.choice(present, color), share: Reading.number(shares, sum / pages.length) });
		}
	};
	collect(InkRole.background, pages.map(({ inks }) => new Map([[inks.background, inks.backgroundArea]])));
	collect(InkRole.text, pages.map(({ inks }) => inks.text));
	collect(InkRole.fill, pages.map(({ inks }) => inks.fill));
	collect(InkRole.accent, pages.map(({ inks, coverage }) => {
		const accents = new Map<string, number>();
		for (const [color, area] of [...inks.text, ...inks.fill]) {
			const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
			const chroma = Math.max(...rgb) - Math.min(...rgb);
			if (chroma >= 64 && chroma >= Math.max(...rgb) * 0.55) accents.set(color, area + (accents.get(color) ?? 0));
		}
		for (const [color, area] of accents) if (area > coverage.area * 0.05) accents.delete(color);
		return accents;
	}));
	return result;
}

import { chartStyle, findPlot } from './measure-chart.decide.ts';
import { palette, measurePicture, printedInks } from './measure-ink.decide.ts';
import { textLayout, typeLadder } from './measure-text.decide.ts';
import { DeckMeasurements, MeasuredPage, type Layout, type PageEvidence, type PrintedLayout } from './measure.model.ts';
import { Bounds, Coverage, Picture, PrintedPage, Reading, coversPage, mode } from './measure.values.ts';

/** 쪽의 바탕과 가장자리 밖을 빼고 글, 그림, 채움, 선을 둘러싸는 최소 상자를 구한다. */
export function measurePage(input: PageEvidence): MeasuredPage {
	if (input instanceof Picture) return measurePicture(input);
	if (input instanceof PrintedPage) {
		const { width, height, images, texts, fills, lines } = input.sheet;
		const figures = images.filter((image) => !coversPage(input.sheet, image.area));
		const boxes = [...texts, ...figures, ...fills, ...lines].map((r) => r.box)
			.filter((b) => b.x < width && b.y < height && b.x + b.width >= 0 && b.y + b.height >= 0);
		const content = Bounds.of(boxes)?.clip(width, height) ?? null;
		const coverage = Coverage.of(width, height, images.reduce((n, image) => n + image.area, 0));
		return new MeasuredPage(coverage, printedInks(input), content, textLayout(input, findPlot(input)));
	}
	const exhaustive: never = input;
	return exhaustive;
}

function layoutOf(pages: readonly MeasuredPage[], printed: readonly PrintedLayout[]): Layout {
	const result: Layout = {};
	const visible = pages.flatMap(({ content, coverage, printed: text }) =>
		content && !!text === !!printed.length ? [{ content, coverage }] : []);
	if (visible.length) result.margins = {
		left: Reading.number(visible.map(({ content }) => content.x)),
		top: Reading.number(visible.map(({ content }) => content.y)),
		right: Reading.number(visible.map(({ content, coverage }) => coverage.width - content.right)),
		bottom: Reading.number(visible.map(({ content, coverage }) => coverage.height - content.bottom))
	};
	for (const field of ['pageNumber', 'sourceLine', 'title'] as const) {
		const boxes = printed.flatMap((sheet) => sheet[field] ?? []);
		if (!boxes.length) continue;
		const point = { x: Reading.number(boxes.map((b) => b.x)), y: Reading.number(boxes.map((b) => b.y)) };
		if (field === 'title') {
			const widths = boxes.map((b) => b.width);
			result.title = { ...point, maxWidth: Reading.number(widths, Math.max(...widths)) };
		} else result[field] = point;
	}
	const groups = printed.map((p) => p.columns).filter((columns) => columns.length);
	if (groups.length) {
		const counts = groups.map((columns) => columns.length);
		const gap = groups.map((columns) => {
			if (columns.length === 1) return 0;
			return Reading.number(columns.slice(1).map((box, i) => Math.max(0, box.x - (columns[i]?.right ?? 0)))).value;
		});
		const count = mode(counts);
		result.columns = { count: Reading.number(counts, count), gap: Reading.number(gap, count === 1 ? 0 : undefined) };
	}
	return result;
}

export function summarizePages(pages: readonly MeasuredPage[]): DeckMeasurements {
	const printed = pages.flatMap((page) => page.printed ?? []);
	const lengths = printed.map((p) => p.text.characters);
	const vectors = pages.filter((page) => page.printed), pictures = pages.filter((page) => !page.printed);
	const areas = (group: readonly MeasuredPage[]) => group.map((p) => p.coverage.imageArea);
	const vectorAreas = areas(vectors), pictureAreas = areas(pictures);
	const density = pages.map(({ printed, coverage }) => ({
		...(printed ? { characters: Reading.number(lengths, printed.text.characters) } : {}),
		imageArea: Reading.number(printed ? vectorAreas : pictureAreas, coverage.imageArea)
	}));
	return new DeckMeasurements(palette(vectors), palette(pictures), typeLadder(printed.map((p) => p.text)),
		layoutOf(pages, printed), chartStyle(printed.flatMap((p) => p.chart ?? [])), density);
}

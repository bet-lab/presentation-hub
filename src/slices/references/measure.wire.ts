import type { Chart, ColorSample, DeckMeasurements, Layout } from './measure.model.ts';
import type { Reading } from './measure.values.ts';

type Source = 'pdf' | 'image';

function measured<T>({ value, spread }: Reading<T>, source: Source = 'pdf') {
	return { value, spread, source };
}

function colors(samples: ColorSample[], source: Source) {
	return samples.map(({ role, color, share }) => ({
		role: role.value, color: measured(color, source), share: measured(share, source)
	}));
}

function layoutJson({ margins, title, columns, pageNumber, sourceLine }: Layout, source: Source) {
	const point = (p: NonNullable<Layout['title' | 'pageNumber']>) => ({ x: measured(p.x), y: measured(p.y) });
	return {
		...(margins && { margins: {
			top: measured(margins.top, source), right: measured(margins.right, source),
			bottom: measured(margins.bottom, source), left: measured(margins.left, source)
		} }),
		...(title && { title: { ...point(title), maxWidth: measured(title.maxWidth) } }),
		...(columns && { columns: { count: measured(columns.count), gap: measured(columns.gap) } }),
		...(pageNumber && { pageNumber: point(pageNumber) }),
		...(sourceLine && { sourceLine: point(sourceLine) })
	};
}

function chartJson({ axis, grid, bars, lines, tickFont, tabular }: Chart) {
	const stroke = (s: NonNullable<Chart['axis']>) => ({ color: measured(s.color), width: measured(s.width) });
	return {
		...(axis && { axis: stroke(axis) }),
		...(grid && { grid: stroke(grid) }),
		...(bars && { bars: bars.map((b) => measured(b)) }),
		...(lines && { lines: lines.map((l) => measured(l)) }),
		...(tickFont && { tickFont: measured(tickFont) }),
		...(tabular && { tabular: measured(tabular) })
	};
}

/** 항목에는 조각별 요약과 쪽별 밀도만 보낸다. 실제 쪽에 없던 값은 쓰지 않는다. */
export function measurementJson(deck: DeckMeasurements) {
	const { printedColors, pictureColors, steps, layout, chart } = deck;
	return {
		measurements: {
			palette: [...colors(printedColors, 'pdf'), ...colors(pictureColors, 'image')],
			type: steps.map(({ role, size, font, weight }) => ({
				role: role.value, size: measured(size), font: measured(font), weight: measured(weight)
			})),
			...(Object.keys(layout).length && { layout: layoutJson(layout, printedColors.length ? 'pdf' : 'image') }),
			...(Object.keys(chart).length && { chart: chartJson(chart) })
		},
		pages: deck.pages.map(({ characters, imageArea }) => ({
			...(characters && { characters: measured(characters) }),
			imageArea: measured(imageArea, characters ? 'pdf' : 'image')
		}))
	};
}

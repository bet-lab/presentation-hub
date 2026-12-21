import type { Bounds, Coverage, Inks, InkRole, Lettering, Picture, Plot, PrintedPage, Reading } from './measure.values.ts';

export type PageEvidence = PrintedPage | Picture;

export class PrintedLayout {
	declare private readonly nominal: void;
	constructor(
		readonly text: Lettering, readonly title: Bounds | null, readonly columns: readonly Bounds[],
		readonly pageNumber: Bounds | null, readonly sourceLine: Bounds | null, readonly chart: Plot | null
	) {}
}

/** 그림만 있는 쪽에는 글·격자·차트가 생기지 않는다. */
export class MeasuredPage {
	declare private readonly nominal: void;
	constructor(
		readonly coverage: Coverage, readonly inks: Inks,
		readonly content: Bounds | null, readonly printed: PrintedLayout | null
	) {}
}

export type ColorSample = { role: InkRole; color: Reading<string>; share: Reading<number> };
export type TypeStep = {
	role: Reading<string>; size: Reading<number>; font: Reading<string>; weight: Reading<number>
};
type Point = { x: Reading<number>; y: Reading<number> };
type Stroke = { color: Reading<string>; width: Reading<number> };
export type Layout = {
	margins?: { top: Reading<number>; right: Reading<number>; bottom: Reading<number>; left: Reading<number> };
	title?: Point & { maxWidth: Reading<number> };
	columns?: { count: Reading<number>; gap: Reading<number> };
	pageNumber?: Point;
	sourceLine?: Point;
};
export type Chart = {
	axis?: Stroke; grid?: Stroke;
	bars?: Reading<string>[]; lines?: Reading<string>[];
	tickFont?: Reading<string>; tabular?: Reading<boolean>
};
export type Density = { characters?: Reading<number>; imageArea: Reading<number> };

export class DeckMeasurements {
	declare private readonly nominal: void;
	constructor(
		readonly printedColors: ColorSample[], readonly pictureColors: ColorSample[],
		readonly steps: TypeStep[], readonly layout: Layout, readonly chart: Chart,
		readonly pages: Density[]
	) {}
}

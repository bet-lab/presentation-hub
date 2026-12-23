import * as v from 'valibot';

const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const receipt = v.strictObject({
	type: v.literal('free-layout-drawn'), generation: v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/)),
	document: v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/)), segment: v.pipe(v.string(), v.nonEmpty()),
	load: positive, seq: positive, batch: positive, serial: positive
});
type Stamp = Omit<v.InferOutput<typeof receipt>, 'type'>;
type Target = Omit<Stamp, 'serial' | 'batch'> & { layout: { batch: number } };
export type Rect = { x: number; y: number; width: number; height: number };
export type LayoutCommandJson = Stamp & { type: 'free-layout-tool'; pick: number | null; rect: Rect | null; grid: boolean };

export function layoutMessage(
	{ generation, document, segment, seq, load, layout }: Target,
	serial: number, pick: number | null, rect: Rect | null, grid: boolean
): LayoutCommandJson {
	return { type: 'free-layout-tool', generation, document, segment, seq, load, batch: layout.batch, serial, pick, rect, grid };
}

export function readLayoutReceipt(data: unknown) {
	const read = v.safeParse(receipt, data);
	return read.success && read.output.load <= read.output.seq ? read.output : null;
}

export function sameLayout(a: Stamp, b: Stamp): boolean {
	return a.document === b.document && a.generation === b.generation && a.segment === b.segment &&
		a.seq === b.seq && a.load === b.load && a.batch === b.batch && a.serial === b.serial;
}

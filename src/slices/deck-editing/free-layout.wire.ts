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
/**
 * 무대가 그림 위에 함께 그릴 것. rects는 끄는 동안의 자리이고 picks와 차례가 같다. handles는 크기를 바꾸는 손잡이를 보일지, area는 둘러 고르는
 * 네모다
 */
export type LayoutMarks = { picks: number[]; rects: Rect[] | null; grid: boolean; handles: boolean; area: Rect | null };
export type LayoutCommandJson = Stamp & LayoutMarks & { type: 'free-layout-tool' };
export const noMarks: LayoutMarks = { picks: [], rects: null, grid: false, handles: false, area: null };

export function layoutMessage({ generation, document, segment, seq, load, layout }: Target, serial: number, marks: LayoutMarks): LayoutCommandJson {
	return { type: 'free-layout-tool', generation, document, segment, seq, load, batch: layout.batch, serial, ...marks };
}

export function readLayoutReceipt(data: unknown) {
	const read = v.safeParse(receipt, data);
	return read.success && read.output.load <= read.output.seq ? read.output : null;
}

export function sameLayout(a: Stamp, b: Stamp): boolean {
	return a.document === b.document && a.generation === b.generation && a.segment === b.segment &&
		a.seq === b.seq && a.load === b.load && a.batch === b.batch && a.serial === b.serial;
}

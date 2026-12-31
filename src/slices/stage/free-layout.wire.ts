// 별도 도구 명령은 현재 편집기 그림에만 속한다. 장면 내용·스타일·번호·각도는 받을 수 없다.
import * as v from 'valibot';
const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const coordinate = v.pipe(v.number(), v.finite());
const length = v.pipe(coordinate, v.gtValue(0));
const side = v.pipe(coordinate, v.minValue(0));
const command = v.strictObject({
	type: v.literal('free-layout-tool'),
	generation: v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/)),
	document: v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/)),
	segment: v.pipe(v.string(), v.nonEmpty()), seq: positive, load: positive, batch: positive, serial: positive,
	picks: v.array(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
	rects: v.nullable(v.array(v.strictObject({ x: coordinate, y: coordinate, width: length, height: length }))),
	grid: v.boolean(), handles: v.boolean(),
	area: v.nullable(v.strictObject({ x: coordinate, y: coordinate, width: side, height: side })),
	guides: v.array(v.strictObject({ kind: v.picklist(['line', 'gap']), axis: v.picklist(['x', 'y']), at: coordinate, low: coordinate, high: coordinate }))
});
export type LayoutCommandJson = v.InferOutput<typeof command>;
export type LayoutReceiptJson = Omit<LayoutCommandJson, 'type' | 'picks' | 'rects' | 'grid' | 'handles' | 'area' | 'guides'> & { type: 'free-layout-drawn' };

export function readLayoutCommand(data: unknown): LayoutCommandJson | null {
	if (!data || typeof data !== 'object' || !('type' in data) || data.type !== 'free-layout-tool') return null;
	const read = v.safeParse(command, data);
	if (!read.success) return null;
	const { load, seq, picks, rects } = read.output;
	return load > seq || new Set(picks).size !== picks.length || (rects && rects.length !== picks.length) ? null : read.output;
}

export function layoutReceipt({ generation, document, segment, seq, load, batch, serial }: LayoutCommandJson): LayoutReceiptJson {
	return { type: 'free-layout-drawn', generation, document, segment, seq, load, batch, serial };
}

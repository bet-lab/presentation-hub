/** 크게 본 그림의 여백과 글자를 무대에 묻는 말과 그 답. 자리와 길이는 덱 캔버스의 논리 px 다. */
import * as v from 'valibot';

const number = v.pipe(v.number(), v.finite());
const index = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const box = v.object({ x: number, y: number, w: number, h: number });
const guide = v.object({ drawn: number, token: v.string(), theme: v.nullable(number) });
const source = v.variant('kind', [
	v.object({ kind: v.picklist(['theme', 'deck']), tokens: v.array(v.string()), exact: v.boolean() }),
	v.object({ kind: v.picklist(['element', 'scene', 'browser', 'unknown']) })
]);
const traced = <const T extends v.GenericSchema>(value: T) => v.object({ value, source });
const element = v.object({ name: v.string(), text: v.string(), box });
const reply = v.object({
	type: v.literal('picture-inspected'), serial: v.pipe(v.number(), v.safeInteger(), v.minValue(1)), stop: index,
	guides: v.object({
		margins: v.nullable(v.object({ top: guide, right: guide, bottom: guide, left: guide })),
		title: v.nullable(v.object({ box, baselines: v.array(number) })),
		columns: v.nullable(v.object({ box, tracks: v.array(v.object({ x: number, w: number })), gap: guide }))
	}),
	elements: v.array(element),
	picked: v.nullable(v.union([
		v.object({
			...element.entries, at: index, place: source, width: source,
			letters: v.nullable(v.object({
				size: traced(number), written: number, weight: traced(number), leading: traced(v.nullable(number)), tracking: traced(v.nullable(number)),
				families: traced(v.array(v.object({ name: v.string(), own: v.boolean() })))
			}))
		}),
		v.object({ missed: v.picklist(['empty', 'page-frame']) })
	]))
});

export type Inspection = v.InferOutput<typeof reply>;
export type Guide = v.InferOutput<typeof guide>;
export type ValueSource = v.InferOutput<typeof source>;
export type InspectedElement = Extract<NonNullable<Inspection['picked']>, { at: number }>;
/** 누른 점이나 앞 답의 목록에서의 차례 */
export type Pick = { x: number; y: number } | { at: number };

export const inspectQuery = (serial: number, stop: number, { w, h }: { w: number; h: number }, pick: Pick | null) =>
	({ type: 'picture-inspect', serial, stop, w, h, pick });

export function readInspection(data: unknown): Inspection | null {
	const read = v.safeParse(reply, data);
	return read.success ? read.output : null;
}

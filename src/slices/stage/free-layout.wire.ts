// 별도 도구 명령은 현재 편집기 그림에만 속한다. 장면 내용·스타일·번호·각도는 받을 수 없다.
import * as v from 'valibot';
const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const coordinate = v.pipe(v.number(), v.finite());
const length = v.pipe(coordinate, v.gtValue(0));
const side = v.pipe(coordinate, v.minValue(0));
const index = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const rect = v.strictObject({ x: coordinate, y: coordinate, width: length, height: length });
const common = {
	type: v.literal('free-layout-tool'),
	generation: v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/)),
	document: v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/)),
	segment: v.pipe(v.string(), v.nonEmpty()), seq: positive, load: positive, batch: positive, serial: positive,
	grid: v.boolean()
};
const command = v.strictObject({
	...common, picks: v.array(index), rects: v.nullable(v.array(rect)), handles: v.boolean(),
	area: v.nullable(v.strictObject({ x: coordinate, y: coordinate, width: side, height: side })),
	guides: v.array(v.strictObject({ kind: v.picklist(['line', 'gap']), axis: v.picklist(['x', 'y']), at: coordinate, low: coordinate, high: coordinate }))
});
/**
 * 여럿을 고르기 전의 명령. 편집 탭은 허브가 업데이트돼도 새로고침하지 않고 새 세대의 플레이어를 받으므로, 그 전에 연 탭은 이 꼴로 보낸다.
 * 하나를 고른 새 명령으로 읽는다
 */
const former = v.pipe(
	v.strictObject({ ...common, pick: v.nullable(index), rect: v.nullable(rect) }),
	v.transform(({ pick, rect, ...rest }): v.InferOutput<typeof command> => ({
		...rest, picks: pick === null ? [] : [pick], rects: rect && [rect], handles: pick !== null, area: null, guides: []
	}))
);
export type LayoutCommandJson = v.InferOutput<typeof command>;
export type LayoutReceiptJson = Omit<LayoutCommandJson, 'type' | 'picks' | 'rects' | 'grid' | 'handles' | 'area' | 'guides'> & { type: 'free-layout-drawn' };

export function readLayoutCommand(data: unknown): LayoutCommandJson | null {
	if (!data || typeof data !== 'object' || !('type' in data) || data.type !== 'free-layout-tool') return null;
	const read = v.safeParse('pick' in data ? former : command, data);
	if (!read.success) return null;
	const { load, seq, picks, rects } = read.output;
	return load > seq || new Set(picks).size !== picks.length || (rects && rects.length !== picks.length) ? null : read.output;
}

export function layoutReceipt({ generation, document, segment, seq, load, batch, serial }: LayoutCommandJson): LayoutReceiptJson {
	return { type: 'free-layout-drawn', generation, document, segment, seq, load, batch, serial };
}

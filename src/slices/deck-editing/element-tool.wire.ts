// stage/element-tool.wire.ts의 편집기 계약. 두 슬라이스의 꼴은 tests/contract/element-tool.test.ts에서 대조한다.
// 좌표와 길이는 모두 구간의 장면이 받는 캔버스의 px다.
import * as v from 'valibot';

const text = v.pipe(v.string(), v.nonEmpty());
const counter = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const index = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const finite = v.pipe(v.number(), v.finite());
const pair = v.strictTuple([finite, finite]);
const box = v.object({ x: finite, y: finite, w: finite, h: finite });
const place = v.object({ at: text, text: v.optional(text), tag: v.optional(text), of: v.optional(counter) });
const letters = v.object({
	family: v.nullable(text), role: v.optional(v.picklist(['heading', 'sans', 'mono'])), size: finite, weight: finite, align: v.picklist(['left', 'center', 'right'])
});
const picked = v.object({
	place, link: v.optional(index), list: v.nullable(v.object({ at: text, shown: index })), own: v.nullable(index), all: v.nullable(index), letterItems: v.optional(v.array(index)),
	name: text, text: v.string(), top: v.boolean(), box, unit: finite, shift: v.nullable(v.object({ x: pair, y: pair })),
	lines: v.object({ x: v.array(finite), y: v.array(finite) }),
	letters: v.nullable(v.object({ now: letters, without: letters, scene: letters })),
	width: v.nullable(v.object({ now: finite, without: finite })),
	aligns: v.boolean(), warn: v.array(v.picklist(['outside', 'overlap', 'pushes']))
});
const columns = v.object({
	place, own: v.nullable(index), box, split: finite, widths: pair, base: pair, pair: v.boolean(), swapped: v.boolean()
});
const stamp = {
	type: v.literal('element-state'),
	generation: v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/)), document: v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/)),
	segment: text, load: counter, seq: counter, batch: counter, serial: counter
};
const state = v.variant('act', [
	v.object({ ...stamp, act: v.picklist(['look', 'pick', 'up', 'next-text']), picked: v.nullable(picked), columns: v.nullable(columns) }),
	v.object({ ...stamp, act: v.literal('hover'), over: v.nullable(box) }),
	v.object({ ...stamp, act: v.literal('try'), box: v.nullable(box) })
]);

export type BoxJson = v.InferOutput<typeof box>;
export type PlaceJson = v.InferOutput<typeof place>;
export type LettersJson = v.InferOutput<typeof letters>;
export type PickedJson = v.InferOutput<typeof picked>;
export type ColumnsJson = v.InferOutput<typeof columns>;
export type ElementStateJson = v.InferOutput<typeof state>;
export type ElementActJson =
	| { act: 'look'; place: PlaceJson | null }
	| { act: 'pick'; x: number; y: number }
	| { act: 'up' }
	| { act: 'next-text' }
	| { act: 'hover'; x: number; y: number }
	| { act: 'try'; adjust: object[] | null };
type Picture = { generation: string; document: string; segment: string; load: number; seq: number; layout: { batch: number } };
type Stamp = Omit<Picture, 'layout'> & { batch: number };
export type ElementCommandJson = { type: 'element-tool'; serial: number } & Stamp & ElementActJson;

/** 지금 그림의 표식을 붙인 명령 */
export function elementMessage({ generation, document, segment, load, seq, layout }: Picture, serial: number, act: ElementActJson): ElementCommandJson {
	return { type: 'element-tool', generation, document, segment, load, seq, batch: layout.batch, serial, ...act };
}

export function readElementState(data: unknown): ElementStateJson | null {
	const read = v.safeParse(state, data);
	return read.success && read.output.load <= read.output.seq ? read.output : null;
}

/** 이 그림에 붙은 답인지. 다른 구간이나 멈춤점으로 간 뒤에 온 답은 아니다 */
export const isAbout = (reply: Stamp, picture: Picture): boolean =>
	reply.generation === picture.generation && reply.document === picture.document && reply.segment === picture.segment &&
	reply.load === picture.load && reply.seq === picture.seq && reply.batch === picture.layout.batch;

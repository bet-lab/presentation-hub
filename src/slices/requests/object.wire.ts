// 핀이 무대에 「이 점에 무엇이 있는가」를 묻는 메시지. 무대 쪽 짝은 stage 슬라이스의 object.wire.ts 다.
import * as v from 'valibot';

const codeLine = v.object({ file: v.string(), line: v.number() });
const reply = v.object({
	type: v.literal('object-found'), document: v.string(), seq: v.number(), serial: v.number(),
	object: v.nullable(v.object({
		name: v.pipe(v.string(), v.nonEmpty()), id: v.nullable(v.string()), data: v.record(v.string(), v.string()), from: v.nullable(v.string()),
		code: v.nullable(v.object({ ...codeLine.entries, nth: v.nullable(v.number()), of: v.nullable(v.number()), by: v.array(codeLine) })),
		rect: v.object({ x: v.number(), y: v.number(), w: v.number(), h: v.number() })
	}))
});
export type FoundObjectJson = NonNullable<v.InferOutput<typeof reply>['object']>;

export function objectQuery(
	{ generation, document, segment, seq }: { generation: string; document: string; segment: string; seq: number },
	serial: number, { x, y }: { x: number; y: number }
) {
	return { type: 'object-find', generation, document, segment, seq, serial, x, y };
}

export function readObjectReply(data: unknown) {
	const read = v.safeParse(reply, data);
	return read.success ? read.output : null;
}

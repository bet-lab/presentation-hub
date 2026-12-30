/** 선택한 표시에서 요청 파일에 담을 칸만 뽑는다. 회차와 전환 전의 자리, 경과 시간은 보내지 않는다. */
import * as v from 'valibot';

export type RequestMemo = {
	id: string;
	workspace: string | null;
	deck: string;
	baked: boolean;
	revision: string;
	target: { at: number; segment: number; beat: number; segmentId: string; progress: number };
	memo: string;
};

const number = v.pipe(v.number(), v.finite(), v.minValue(0));
const length = v.pipe(number, v.gtValue(0));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const line = v.strictObject({ file: v.pipe(v.string(), v.nonEmpty()), line: count });
const object = v.strictObject({
	name: v.pipe(v.string(), v.check((name) => !!name.trim() && name.isWellFormed())),
	id: v.exactOptional(v.pipe(v.string(), v.nonEmpty())),
	data: v.exactOptional(v.record(v.string(), v.string())),
	from: v.exactOptional(v.string()),
	code: v.exactOptional(v.pipe(v.strictObject({
		...line.entries, nth: v.exactOptional(count), of: v.exactOptional(count), by: v.exactOptional(v.array(line))
	}), v.check(({ nth, of }) => nth === undefined ? of === undefined : of !== undefined && nth <= of)))
});
const pin = v.strictObject({
	n: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(20)),
	region: v.strictObject({ x: number, y: number, w: length, h: length }),
	object: v.exactOptional(object)
});
export type RequestPin = v.InferOutput<typeof pin>;
const pins = v.pipe(v.array(pin), v.minLength(1), v.maxLength(20),
	v.check((rows) => rows.every(({ n }, i) => i === 0 || n > rows[i - 1].n)));
const text = v.pipe(v.string(), v.check((s) => s.isWellFormed() && !!s.trim()));
const target = v.strictObject({
	segment: v.pipe(v.string(), v.nonEmpty()),
	beat: v.exactOptional(v.pipe(length, v.maxValue(1))),
	marks: v.exactOptional(pins)
});
export type RequestBody = { deck: string; target: v.InferOutput<typeof target>; text: string };

export function selectedBody(
	{ deck, target: spot, memo }: RequestMemo, marks: readonly RequestPin[], canvas: { w: number; h: number }
): RequestBody | null {
	const read = v.safeParse(target, {
		segment: spot.segmentId, ...(spot.beat > 0 && { beat: spot.progress }), ...(marks.length && { marks })
	});
	if (!read.success || !v.is(text, memo)) return null;
	const fits = (start: number, size: number, end: number) => size === end ? start === 0 : size <= end - start;
	if (read.output.marks?.some(({ region: r }) => !fits(r.x, r.w, canvas.w) || !fits(r.y, r.h, canvas.h))) return null;
	return { deck, target: read.output, text: memo };
}

const row = v.object({
	id: v.string(), beats: v.array(v.object({ at: number })), range: v.optional(v.tuple([number, number]))
});

/** 덱의 현재 구간과 실제 멈춤점이 모두 같아야 한다. 나눈 구간의 도착은 진행도가 0이 아닐 수도 있다. */
export function matchesSegment(raw: unknown, spot: RequestMemo['target']): boolean {
	const read = v.safeParse(row, raw);
	if (!read.success || read.output.id !== spot.segmentId) return false;
	const { beats, range } = read.output;
	const progress = spot.beat === 0 ? range?.[0] ?? 0 : beats[spot.beat - 1]?.at;
	return progress !== undefined && progress === spot.progress;
}

export function matchesStops(raw: unknown, revision: string, count: number): boolean {
	const read = v.safeParse(v.object({ input: v.string(), generation: v.string(), stops: v.number() }), raw);
	return read.success && read.output.stops === count && read.output.input + '/' + read.output.generation === revision;
}

export const requestId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const fileTag = /^"[0-9a-f]{64}"$/;
const fields = { id: v.pipe(v.string(), v.regex(requestId)), at: v.pipe(v.string(), v.isoTimestamp()), text, target };
const request = v.variant('status', [
	v.strictObject({ ...fields, status: v.literal('open') }),
	v.strictObject({ ...fields, status: v.literal('doing') }),
	v.strictObject({ ...fields, status: v.literal('done'), reply: text })
]);

/** 새 파일은 보낸 글과 번호까지 대조한다. 다시 열린 파일은 이전 답과 더 필요한 점이 글에 덧붙는다. */
export function readAnswer(raw: unknown, spot: RequestMemo['target'], expected: RequestBody | string) {
	const read = v.safeParse(request, raw);
	if (!read.success) return null;
	const value = read.output;
	if (value.target.segment !== spot.segmentId || value.target.beat !== (spot.beat ? spot.progress : undefined)) return null;
	if (typeof expected === 'string') {
		if (value.id !== expected) return null;
	} else if (value.status !== 'open' || value.text !== expected.text || JSON.stringify(value.target) !== JSON.stringify(expected.target)) return null;
	return { id: value.id, status: value.status, reply: value.status === 'done' ? value.reply : null };
}

/** 201의 본문만 잃은 경우 파일 태그로 한 건을 찾는다. 같은 글이 달린 다른 요청으로 대신하지 않는다. */
export function findReceipt(raw: unknown, memo: RequestMemo, tag: string): string | null {
	const entry = v.object({ file: v.string(), deck: v.nullable(v.string()), id: v.nullable(v.string()), etag: v.string() });
	const read = v.safeParse(v.object({ workspace: v.nullable(v.string()), requests: v.array(entry) }), raw);
	if (!read.success || read.output.workspace !== memo.workspace) return null;
	const rows = read.output.requests.filter((one) => one.deck === memo.deck && one.etag === tag);
	const id = rows[0]?.id;
	return rows.length === 1 && id && requestId.test(id) && rows[0].file === `decks/${memo.deck}/requests/${id}.json` ? id : null;
}

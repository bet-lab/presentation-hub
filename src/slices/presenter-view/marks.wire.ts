// 브라우저 보관과 내보내기에 쓰는 한 건. 주소·세션 토큰·노트 원문은 이 형식에 넣지 않는다.
import * as v from 'valibot';

const index = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const name = v.pipe(v.string(), v.nonEmpty());
const point = v.strictObject({
	page: v.exactOptional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
	at: index, segment: index, beat: index, segmentId: name,
	progress: v.pipe(v.number(), v.minValue(0), v.maxValue(1))
});

const record = v.strictObject({
	id: v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/)),
	deck: name, workspace: v.nullable(name), baked: v.boolean(), revision: name,
	run: name, createdAt: index, elapsedMs: index, clockWaiting: v.boolean(),
	target: point, from: v.nullable(point), memo: v.string()
});

export type MarkPoint = v.InferOutput<typeof point>;
export type Mark = v.InferOutput<typeof record>;
export type MarkScope = Pick<Mark, 'deck' | 'workspace' | 'baked' | 'revision'>;

/** 손상되었거나 다른 형식인 개별 항목은 그대로 두고 건너뛴다. */
export function readMark(text: string | null): Mark | null {
	if (!text) return null;
	try {
		const raw: unknown = JSON.parse(text);
		return v.is(record, raw) && raw.createdAt <= 8.64e15 ? raw : null;
	} catch {
		return null;
	}
}

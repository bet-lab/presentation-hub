/** CLI가 준비한 파일 목록과 워크트리별 중단 기록. 사용자가 고른 원본의 경로는 받지 않는다. */
import * as v from 'valibot';

const name = v.pipe(v.string(), v.nonEmpty(), v.check((s) =>
	s !== '.' && s !== '..' && s.isWellFormed() && !/[/\\\p{Cc}]/u.test(s)
));
const file = v.strictObject({
	path: v.pipe(v.string(), v.regex(/^media\/(?:meta\/[0-9a-f]{2}\/[0-9a-f]{64}|derived\/[0-9a-f]{64}\/(?:play|poster|webp|avif)\.v[1-9][0-9]{0,8}\.[0-9a-f]{64})\.json$/)),
	text: v.pipe(v.string(), v.nonEmpty(), v.maxLength(512))
});
const prepared = v.strictObject({
	added: v.pipe(v.array(v.strictObject({
		name, ref: v.pipe(v.string(), v.regex(/^media:[0-9a-f]{64}$/)), type: v.string(),
		size: v.pipe(v.number(), v.safeInteger(), v.minValue(1))
	})), v.nonEmpty()),
	files: v.pipe(v.array(file), v.nonEmpty(), v.check((items) => new Set(items.map((f) => f.path)).size === items.length))
});
export type PreparedMedia = v.InferOutput<typeof prepared>;

const token = v.pipe(v.string(), v.regex(/^[0-9a-f]{32}$/));
const oid = v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/));
const record = v.strictObject({
	identity: v.string(), ref: v.string(), token, base: oid, plan: v.nullable(prepared), next: v.nullable(oid)
});
export type MediaRecord = v.InferOutput<typeof record>;

/** JSON의 중복 키·다른 판과 CLI가 만들지 않은 표기는 허용하지 않는다. */
function decode<T>(raw: string, schema: v.GenericSchema<unknown, T>): T | null {
	try {
		const value: unknown = JSON.parse(raw);
		const parsed = v.safeParse(schema, value);
		return parsed.success && JSON.stringify(parsed.output) === raw ? parsed.output : null;
	} catch {
		return null;
	}
}

export function readMediaPlan(raw: string): PreparedMedia | null {
	return new TextEncoder().encode(raw).length <= 1024 * 1024 ? decode(raw, prepared) : null;
}

export function readMediaRecord(raw: string): MediaRecord | null {
	const value = decode(raw, record);
	return value && (!value.next || value.plan) ? value : null;
}

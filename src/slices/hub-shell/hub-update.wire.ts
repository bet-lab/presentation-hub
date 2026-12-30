import * as v from 'valibot';

/** toISOString() 이 내는 그대로만 받는다. Date.parse 는 뒤에 붙은 괄호 속 글을 눈감아 주어, 그 글이 답에 실려 나간다 */
const instant = v.pipe(v.string(), v.check((at) => Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at));
const moments = {
	/** 업데이트 명령이 마지막으로 확인한 때 */
	checkedAt: instant,
	/** 받을 커밋. 올라가 있으면 그 커밋이고, 원격에 닿지 못했으면 null 이다 */
	target: v.nullable(v.pipe(v.string(), v.regex(/^[0-9a-f]{40,64}$/)))
};

/**
 * 이 기기의 업데이트 명령이 데이터 폴더에 남긴 마지막 결과. 쓰는 쪽은 `ops/shared/update-status.mjs` 다. 까닭은 정한 낱말뿐이라 기기 경로나
 * 오류 원문이 화면에 나오지 않는다.
 */
const schema = v.variant('result', [
	v.object({ ...moments, result: v.picklist(['current', 'updated']) }),
	v.object({
		...moments, result: v.literal('waiting'), since: instant,
		reason: v.picklist([
			'in-use', 'no-answer', 'editing', 'checks', 'checks-failed', 'checks-unread', 'offline', 'packages', 'stopped', 'busy', 'retry'
		])
	}),
	v.object({
		...moments, result: v.literal('failed'), since: instant,
		reason: v.picklist(['build', 'rolled-back', 'node', 'checkout', 'install', 'unknown'])
	})
]);

export type HubUpdateJson = v.InferOutput<typeof schema>;

export function readHubUpdate(raw: unknown): HubUpdateJson | null {
	const parsed = v.safeParse(schema, raw);
	return parsed.success ? parsed.output : null;
}

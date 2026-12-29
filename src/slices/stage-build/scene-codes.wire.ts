import * as v from 'valibot';

// 두 커밋의 장면 코드를 견주는 자식과 주고받는 JSON 이다.
const Commit = v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/));
const Pair = v.strictObject({ scene: v.pipe(v.string(), v.minLength(1), v.excludes('/'), v.excludes('\0')), a: Commit, b: Commit });
const Request = v.strictObject({
	repository: v.pipe(v.string(), v.minLength(1), v.excludes('\0')), pairs: v.array(Pair),
	/** 답을 낼 기한이다. 넘기면 그때까지 견준 것만 답한다 */
	withinMs: v.pipe(v.number(), v.safeInteger(), v.minValue(1))
});
// drawable 은 코드가 다르지만 그려 보면 같은 그림인지 알 수 있는 짝이다. null 은 기한 안에 견주지 못한 짝이다
const Answer = v.picklist(['same', 'drawable', 'different']);
const Reply = v.strictObject({ answers: v.array(v.nullable(Answer)) });

/** 한 장면을 견줄 두 커밋 */
export type SceneCodePairJson = v.InferOutput<typeof Pair>;
export type SceneCodeAnswerJson = v.InferOutput<typeof Answer>;
export type SceneCodesRequestJson = v.InferOutput<typeof Request>;
export type SceneCodesReplyJson = v.InferOutput<typeof Reply>;

export function readSceneCodesRequest(value: unknown): SceneCodesRequestJson | null {
	const parsed = v.safeParse(Request, value);
	return parsed.success ? parsed.output : null;
}

/** 물은 수만큼 답했을 때만 읽는다 */
export function readSceneCodesReply(value: unknown, count: number): SceneCodesReplyJson['answers'] | null {
	const parsed = v.safeParse(Reply, value);
	return parsed.success && parsed.output.answers.length === count ? parsed.output.answers : null;
}

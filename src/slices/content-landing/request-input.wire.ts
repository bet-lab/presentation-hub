/** 경로·출처·판의 대조와 대상 형식 검사를 하기 전에 요청한 동작과 칸만 고른다. */
import * as v from 'valibot';

const deck = v.nullable(v.string());
const create = v.strictObject({
	deck, target: v.unknown(), text: v.string(),
	/** 새 발표가 가리킨 그림이다. 요청 파일에 쓰지 않는다. */
	picture: v.exactOptional(v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)))
});
const status = { status: v.picklist(['open', 'doing', 'done']), reply: v.exactOptional(v.string()) };
const change = v.union([
	v.strictObject({ ...status, more: v.exactOptional(v.string()) }),
	/** 아직 아무도 받지 않은 요청의 글을 고친다. */
	v.strictObject({ text: v.string() })
]);
const source = {
	branch: v.pipe(v.string(), v.maxLength(64), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)),
	root: v.pipe(v.string(), v.startsWith('/')),
	repository: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
	deck, id: v.string()
};
const command = v.variant('action', [
	v.strictObject({ action: v.literal('read'), ...source }),
	v.strictObject({ action: v.literal('reply'), ...source, ...status, replace: v.exactOptional(v.literal(true)) })
]);

export type RequestCommandJson = v.InferOutput<typeof command>;

export function requestCommand(raw: unknown): RequestCommandJson | null {
	const parsed = v.safeParse(command, raw);
	return parsed.success ? parsed.output : null;
}

export function requestInput(raw: unknown, creating: boolean): v.InferOutput<typeof create> | v.InferOutput<typeof change> | null {
	const result = creating ? v.safeParse(create, raw) : v.safeParse(change, raw);
	return result.success ? result.output : null;
}

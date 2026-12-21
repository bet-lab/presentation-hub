/** 경로·출처·판의 대조와 대상 형식 검사를 하기 전에 요청한 동작과 칸만 고른다. */
import * as v from 'valibot';

const deck = v.nullable(v.string());
const create = v.strictObject({ deck, target: v.unknown(), text: v.string() });
const status = { status: v.picklist(['open', 'doing', 'done']), reply: v.exactOptional(v.string()) };
const change = v.strictObject(status);
const source = {
	branch: v.pipe(v.string(), v.maxLength(64), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)),
	root: v.pipe(v.string(), v.startsWith('/')),
	checkout: v.strictObject({
		repository: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
		commit: v.pipe(v.string(), v.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/))
	}),
	deck, id: v.string()
};
const command = v.variant('action', [
	v.strictObject({ action: v.literal('read'), ...source }),
	v.strictObject({ action: v.literal('reply'), ...source, ...status })
]);

export type RequestCommandJson = v.InferOutput<typeof command>;
export type RequestPatch = v.InferOutput<typeof change> | { target: unknown; text: string };

export function requestCommand(raw: unknown): RequestCommandJson | null {
	const parsed = v.safeParse(command, raw);
	return parsed.success ? parsed.output : null;
}

export function requestInput(raw: unknown, creating: boolean) {
	const result = v.safeParse(creating ? create : change, raw);
	return result.success ? result.output : null;
}

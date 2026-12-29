/** 화면에서는 실험 이름과 확인한 항목만 고른다. 저장소·경로·ref·명령 옵션은 받지 않는다. */
import * as v from 'valibot';

const name = v.pipe(v.string(), v.maxLength(64), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), v.check((s) => s !== 'main'));
const hash = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));
const operation = v.union([
	v.strictObject({ action: v.literal('create'), name, base: hash }),
	v.strictObject({ action: v.literal('restore'), archive: hash }),
	v.strictObject({ action: v.literal('land'), name, confirmMissing: v.exactOptional(hash) }),
	v.strictObject({ action: v.picklist(['take', 'give', 'catchup', 'finish', 'abort', 'preview']), name }),
	v.strictObject({ action: v.literal('resolve'), name, item: hash, choice: v.union([v.picklist(['ours', 'theirs', 'current']), v.array(v.picklist(['ours', 'theirs']))]) }),
	v.strictObject({
		action: v.literal('drop'), name, token: hash,
		remote: v.nullable(v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)))
	})
]);

export type BrowserExperimentCommand = v.InferOutput<typeof operation>;

export function browserCommand(text: string): BrowserExperimentCommand | null {
	try {
		const result = v.safeParse(operation, JSON.parse(text));
		return result.success ? result.output : null;
	} catch {
		return null;
	}
}

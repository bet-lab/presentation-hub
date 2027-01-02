/** 실험 관리에는 비교의 위치와 경로만 필요하다. 슬라이드 원문은 읽지 않는다. */
import * as v from 'valibot';

const text = v.string();
const position = v.nullable(v.object({ number: v.pipe(v.number(), v.safeInteger(), v.minValue(1)) }));
const scope = v.object({
	tag: text, live: text, head: text, owner: v.picklist(['hub', 'files']),
	files: v.array(text), setup: v.array(v.picklist(['.gitignore', 'tsconfig.json'])),
	blocks: v.array(v.object({ code: text, message: text, waiting: v.optional(v.literal(true)) })),
	decks: v.array(v.object({
		id: text, title: text, kind: v.picklist(['changed', 'added', 'removed']), settings: v.array(text),
		segments: v.array(v.object({ now: position, next: position }))
	}))
});
export type ExperimentScope = v.InferOutput<typeof scope>;

export function readScope(raw: unknown) {
	const result = v.safeParse(scope, raw);
	return result.success ? result.output : null;
}

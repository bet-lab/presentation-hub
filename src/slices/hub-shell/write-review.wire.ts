import * as v from 'valibot';

const Change = v.object({
	path: v.pipe(v.string(), v.nonEmpty()),
	kind: v.picklist(['added', 'modified', 'deleted', 'mode']),
	before: v.nullable(v.string()),
	after: v.nullable(v.string())
});
const Review = v.object({
	state: v.picklist(['clean', 'disabled', 'blocked', 'changed']),
	message: v.string(),
	changes: v.array(Change)
});
const Message = v.object({ message: v.pipe(v.string(), v.nonEmpty()) });

export type WriteChangeJson = v.InferOutput<typeof Change>;
export type WriteAction = 'accept' | 'discard';
export type WriteReviewJson =
	| { state: 'clean' | 'disabled' | 'blocked'; message: string }
	| { state: 'changed'; message: string; changes: WriteChangeJson[]; tag: string };

export function readWriteReview(raw: unknown, tag: string | null): WriteReviewJson | null {
	const parsed = v.safeParse(Review, raw);
	if (!parsed.success) return null;
	const { state, message, changes } = parsed.output;
	if (state !== 'changed') return { state, message };

	// RFC 9110: a single quoted opaque tag, never a weak tag, list or wildcard.
	if (tag === null || !/^"[!#-~\x80-\xff]*"$/.test(tag) || changes.length === 0) return null;
	if (new Set(changes.map(({ path }) => path)).size !== changes.length) return null;
	return { state, message, changes, tag };
}

export function readWriteMessage(raw: unknown): string | null {
	const parsed = v.safeParse(Message, raw);
	return parsed.success ? parsed.output.message : null;
}

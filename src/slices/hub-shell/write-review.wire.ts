import * as v from 'valibot';

const Mode = v.nullable(v.picklist(['100644', '100755']));
const Change = v.pipe(
	v.object({
		path: v.pipe(v.string(), v.nonEmpty()),
		kind: v.picklist(['added', 'modified', 'deleted', 'mode']),
		before: v.nullable(v.string()),
		after: v.nullable(v.string()),
		modes: v.optional(v.object({ before: Mode, after: Mode }))
	}),
	v.check(({ kind, modes }) => {
		// Keep accepting the earlier response shape. When modes are present, null means an absent file.
		if (!modes) return true;
		return (modes.before === null) === (kind === 'added') &&
			(modes.after === null) === (kind === 'deleted') &&
			(kind !== 'mode' || modes.before !== modes.after);
	})
);
/** 한꺼번에 검토하지 못하는 바깥 변경의 전체 개수와 앞의 이름. 이름을 내보내지 않는 종류가 있어 이름은 모자랄 수 있다. */
const Files = v.pipe(
	v.object({ count: v.pipe(v.number(), v.integer(), v.minValue(1)), names: v.array(v.pipe(v.string(), v.nonEmpty())) }),
	v.check(({ count, names }) => names.length <= count && new Set(names).size === names.length)
);
const Review = v.object({
	state: v.picklist(['clean', 'disabled', 'blocked', 'changed']),
	message: v.string(),
	changes: v.array(Change),
	files: v.optional(Files),
	example: v.optional(v.literal(true))
});
const Message = v.object({ message: v.pipe(v.string(), v.nonEmpty()) });

export type WriteChangeJson = v.InferOutput<typeof Change>;
export type WriteAction = 'accept' | 'discard';
export type WriteReviewJson =
	| { state: 'clean'; message: string }
	| { state: 'disabled'; message: string; example?: true }
	| { state: 'blocked'; message: string; files?: v.InferOutput<typeof Files> }
	| { state: 'changed'; message: string; changes: WriteChangeJson[]; tag: string };

export function readWriteReview(raw: unknown, tag: string | null): WriteReviewJson | null {
	const parsed = v.safeParse(Review, raw);
	if (!parsed.success) return null;
	const { state, message, changes, files, example } = parsed.output;
	if (example && state !== 'disabled') return null;
	if (state === 'disabled') return example ? { state, message, example } : { state, message };
	if (state === 'blocked') return files ? { state, message, files } : { state, message };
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
